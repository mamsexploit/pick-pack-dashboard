import http from 'node:http';
import {accessOptions, createAccessGuard} from './server-access.mjs';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const WMS_URL = 'https://alproindodashboard.qragoracloud.com/dc/monitor/picker-daily';
const normalize = value => String(value ?? '').trim().toUpperCase().replace(/\s+/g, ' ');

export function jakartaToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function reportDates(month, through, today) {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new Error('Format bulan harus YYYY-MM, mulai tahun 2000.');
  }
  const first = `${month}-01`;
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const last = `${month}-${lastDay}`;
  const end = through || (last < today ? last : today);
  if (first > today || !/^\d{4}-\d{2}-\d{2}$/.test(end) || end < first || end > last || end > today) {
    throw new Error('Tanggal akhir harus berada dalam bulan terpilih dan paling lambat hari ini.');
  }
  return Array.from({length: Number(end.slice(-2))}, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`);
}

export function validatePickingDate(date, today = jakartaToday()) {
  if (typeof date !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])-\d{2}$/.test(date)) {
    throw new Error('Format tanggal harus YYYY-MM-DD, mulai tahun 2000.');
  }
  reportDates(date.slice(0, 7), date, today);
  return date;
}

function count(value, field) {
  if (value === null || value === undefined || String(value).trim() === '') {
    throw new Error(`Nilai ${field} tidak tersedia pada respons WMS.`);
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) {
    throw new Error(`Nilai ${field} pada respons WMS harus bilangan bulat nonnegatif.`);
  }
  return number;
}

export function decodePicking(payload) {
  if (payload?.success !== true || !Array.isArray(payload.entity?.packersList)) {
    throw new Error('Respons WMS belum berisi entity.packersList yang valid.');
  }
  const names = new Set();
  const rows = payload.entity.packersList.map(picker => {
    const name = normalize(picker.name);
    if (!name || names.has(name)) throw new Error('Nama akun kosong atau duplikat pada respons harian WMS.');
    names.add(name);
    return {
      name,
      sku: count(picker.sku, 'sku'),
      containers: count(picker.po, 'po'),
      quantity: count(picker.qty, 'qty'),
    };
  });
  if (payload.entity.totalSku !== undefined) {
    const sum = rows.reduce((total, row) => total + row.sku, 0);
    if (sum !== count(payload.entity.totalSku, 'totalSku')) {
      throw new Error('Total SKU respons WMS berbeda dari jumlah SKU seluruh akun.');
    }
  }
  return rows;
}

export function createPickingService({fetchImpl = fetch, cookie = '', now = () => new Date(), delayMs = 150} = {}) {
  const cache = new Map();
  const inFlight = new Map();
  let pausedReason = '';

  function pauseSource(message) {
    pausedReason = message;
    const error = new Error(message);
    error.fatal = true;
    return error;
  }

  async function daily(date, force, today) {
    if (pausedReason) throw pauseSource(pausedReason);
    const cached = cache.get(date);
    const ttl = date === today || cached?.rows.length === 0 ? 60_000 : 24 * 60 * 60_000;
    if (!force && cached && now().getTime() - cached.timestamp < ttl) return cached;
    if (inFlight.has(date)) return inFlight.get(date);

    const task = (async () => {
      if (!cookie || /[\r\n]/.test(cookie) || cookie.includes('ISI_COOKIE')) {
        const error = new Error('Isi WMS_COOKIE pada file .env lokal, lalu jalankan ulang backend.');
        error.fatal = true;
        throw error;
      }
      const response = await fetchImpl(WMS_URL, {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000),
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          'Accept': 'application/json', 'X-Channel': 'HHT', 'Cookie': cookie,
        },
        body: JSON.stringify({entity: [{company: 'ALP', dcCode: '1001', transDate: date}]}),
      });
      if (response.status === 509) {
        throw pauseSource('WMS menolak akses karena batas sesi (HTTP 509). Sinkronisasi ke WMS dijeda. Hubungi admin untuk pengelolaan sesi atau lisensi, lalu jalankan ulang backend setelah akses dipulihkan.');
      }
      if ([301, 302, 303, 307, 308, 401, 403, 429].includes(response.status)) {
        throw pauseSource(`WMS merespons HTTP ${response.status}. Sinkronisasi ke WMS dijeda. Periksa akses, sesi, atau batas permintaan melalui admin sistem, lalu jalankan ulang backend setelah akses dipulihkan.`);
      }
      if (!response.ok) throw new Error(`Laporan WMS gagal dibaca, HTTP ${response.status}.`);
      if (!response.headers.get('content-type')?.includes('json')) {
        throw pauseSource('WMS mengembalikan halaman non-JSON. Sinkronisasi ke WMS dijeda. Periksa sesi atau autentikasi bersama admin sistem, lalu jalankan ulang backend setelah akses dipulihkan.');
      }
      const payload = await response.json();
      if (/maximum.*session.*exceed|session.*limit.*(?:exceed|reach)|licen[cs]e.*exceed/i.test(String(payload?.message || ''))) {
        throw pauseSource('WMS menyatakan batas sesi atau lisensi terlampaui. Sinkronisasi ke WMS dijeda. Hubungi admin, lalu jalankan ulang backend setelah akses dipulihkan.');
      }
      const rows = decodePicking(payload);
      const value = {rows, timestamp: now().getTime(), fetchedAt: now().toISOString()};
      cache.set(date, value);
      if (cache.size > 400) cache.delete(cache.keys().next().value);
      return value;
    })();
    inFlight.set(date, task);
    try {return await task;} finally {inFlight.delete(date);}
  }

  async function reportDay(date, force = false) {
    const today = jakartaToday(now());
    validatePickingDate(date, today);
    const base = {date, source: 'WMS API', company: 'ALP', dcCode: '1001'};
    try {
      const result = await daily(date, force, today);
      return {...base, status: result.rows.length ? 'ok' : 'empty', fetchedAt: result.fetchedAt,
        syncPaused: false, pickers: result.rows};
    } catch (error) {
      return {...base, status: 'error', syncPaused: Boolean(pausedReason),
        error: error.message, pickers: []};
    }
  }

  async function report(month, through, force = false) {
    const today = jakartaToday(now());
    const dates = reportDates(month, through, today);
    const days = [];
    const totals = new Map();
    let stopped = '';
    const startedAt = Date.now();
    for (const date of dates) {
      if (Date.now() - startedAt > 120_000) stopped = 'Batas waktu sinkronisasi tercapai.';
      if (stopped) {
        days.push({date, status: 'error', message: 'Belum diambil karena permintaan sebelumnya dihentikan.'});
        continue;
      }
      try {
        const result = await daily(date, force, today);
        days.push({date, status: result.rows.length ? 'ok' : 'empty', fetchedAt: result.fetchedAt});
        for (const row of result.rows) {
          const total = totals.get(row.name) || {name: row.name, sku: 0, containers: 0, quantity: 0};
          total.sku += row.sku;
          total.containers += row.containers;
          total.quantity += row.quantity;
          totals.set(row.name, total);
        }
      } catch (error) {
        days.push({date, status: 'error', message: error.message});
        if (error.fatal) stopped = error.message;
      }
      if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));
    }
    return {
      month, from: dates[0], through: dates.at(-1), fetchedAt: now().toISOString(),
      source: 'WMS API', company: 'ALP', dcCode: '1001', days,
      syncPaused: Boolean(pausedReason),
      pickers: [...totals.values()].sort((a, b) => a.name.localeCompare(b.name)),
    };
  }
  report.daily = reportDay;
  return report;
}

function sendJSON(response, status, value) {
  response.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  response.end(JSON.stringify(value));
}

export function createServer({service = createPickingService({cookie: process.env.WMS_COOKIE || ''}), root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist'), access = accessOptions()} = {}) {
  const pending = new Map();
  const guard = createAccessGuard(access);
  return http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (guard(request, response, url.pathname)) return;
    if (url.pathname === '/api/health') {
      if (request.method !== 'GET') return sendJSON(response, 405, {error: 'Gunakan GET.'});
      return sendJSON(response, 200, {ok: true, authenticationRequired: Boolean(access.key), publicMode: Boolean(access.publicMode)});
    }
    if (access.publicMode && !url.pathname.startsWith('/api/')) return sendJSON(response, 404, {error: 'Backend publik hanya melayani API.'});
    if (url.pathname === '/api/picking-daily') {
      if (request.method !== 'GET') return sendJSON(response, 405, {error: 'Gunakan GET.'});
      const date = url.searchParams.get('date') || '';
      try {validatePickingDate(date);} catch (error) {
        return sendJSON(response, 400, {error: error.message});
      }
      if (typeof service.daily !== 'function') return sendJSON(response, 503, {error: 'Layanan report harian belum tersedia. Perbarui server.mjs dan jalankan ulang backend.'});
      const force = url.searchParams.get('refresh') === '1';
      const key = `daily:${date}:${force}`;
      if (pending.size >= 3 && !pending.has(key)) return sendJSON(response, 429, {error: 'Sinkronisasi sedang berjalan. Coba kembali setelah selesai.'});
      let task = pending.get(key);
      if (!task) {
        task = service.daily(date, force);
        pending.set(key, task);
        task.finally(() => pending.delete(key)).catch(() => {});
      }
      try {
        const result = await task;
        sendJSON(response, result.status === 'error' ? 502 : 200, result);
      } catch {
        sendJSON(response, 502, {error: 'Report harian gagal diambil. Periksa koneksi backend dan akses WMS.'});
      }
      return;
    }
    if (url.pathname === '/api/picking') {
      if (request.method !== 'GET') return sendJSON(response, 405, {error: 'Gunakan GET.'});
      const month = url.searchParams.get('month') || '';
      const through = url.searchParams.get('through') || '';
      try {reportDates(month, through, jakartaToday());} catch (error) {
        return sendJSON(response, 400, {error: error.message});
      }
      const force = url.searchParams.get('refresh') === '1';
      const key = `${month}:${through}:${force}`;
      if (pending.size >= 3 && !pending.has(key)) return sendJSON(response, 429, {error: 'Sinkronisasi sedang berjalan. Coba kembali setelah selesai.'});
      let task = pending.get(key);
      if (!task) {
        task = service(month, through, force);
        pending.set(key, task);
        task.finally(() => pending.delete(key)).catch(() => {});
      }
      try {sendJSON(response, 200, await task);} catch {
        sendJSON(response, 502, {error: 'Sinkronisasi gagal. Periksa koneksi backend dan akses WMS.'});
      }
      return;
    }
    if (url.pathname.startsWith('/api/')) return sendJSON(response, 404, {error: 'API tidak ditemukan.'});
    if (request.method !== 'GET' && request.method !== 'HEAD') return sendJSON(response, 405, {error: 'Metode tidak didukung.'});
    try {
      const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
      const filename = path.resolve(root, `.${relative}`);
      if (!filename.startsWith(path.resolve(root) + path.sep)) return sendJSON(response, 404, {error: 'File tidak ditemukan.'});
      const contents = await readFile(filename);
      const mime = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.json': 'application/json'};
      response.writeHead(200, {'Content-Type': mime[path.extname(filename)] || 'application/octet-stream', 'Cache-Control': 'no-store'});
      response.end(request.method === 'HEAD' ? undefined : contents);
    } catch {sendJSON(response, 404, {error: 'Halaman belum dibangun. Jalankan npm run dev atau npm run build.'});}
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3001);
  let access;
  try {access = accessOptions(process.env, process.argv.includes('--public') || process.env.WMS_PUBLIC_MODE === '1');}
  catch (error) {console.error(error.message); process.exit(1);}
  if (!Number.isInteger(port) || port < 1 || port > 65535) {console.error('PORT harus 1 sampai 65535.');process.exit(1);}
  createServer({access}).listen(port, '127.0.0.1', () => {
    console.log(`Backend picking aktif di http://127.0.0.1:${port}`);
    console.log('Perusahaan ALP, DC 1001. Kredensial dibaca dari .env lokal.');
    console.log(access.publicMode ? 'Mode publik: kode akses dan origin dashboard diperiksa.' : 'Mode lokal. Gunakan npm run backend:public sebelum membuka tunnel.');
  });
}

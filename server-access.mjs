import {createHash, timingSafeEqual} from 'node:crypto';

const LOCAL_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:3001', 'http://127.0.0.1:3001'];

export function accessOptions(env = process.env, publicMode = env.WMS_PUBLIC_MODE === '1') {
  const key = String(env.DASHBOARD_ACCESS_KEY || '').trim();
  const origins = String(env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
  if (publicMode && (key.length < 32 || key.length > 256 || /ISI_|CONTOH|GANTI_|YOUR_/i.test(key))) {
    throw new Error('Mode publik memerlukan DASHBOARD_ACCESS_KEY acak minimal 32 karakter. Jalankan npm run setup:public.');
  }
  if (publicMode && !origins.length) throw new Error('Isi ALLOWED_ORIGINS dengan origin GitHub Pages melalui npm run setup:public.');
  for (const origin of origins) {
    const value = new URL(origin);
    const local = ['localhost', '127.0.0.1'].includes(value.hostname);
    if (origin !== value.origin || (value.protocol !== 'https:' && !(local && value.protocol === 'http:'))) {
      throw new Error('ALLOWED_ORIGINS harus origin HTTPS tanpa path atau wildcard, misalnya https://imam.github.io.');
    }
  }
  return {key, origins: publicMode ? origins : [...new Set([...LOCAL_ORIGINS, ...origins])], publicMode};
}

// Kode akses hanya dibandingkan di server; nilai asli tidak dikirim kembali.
export function createAccessGuard({key = '', origins = [], publicMode = false} = {}, now = () => Date.now()) {
  const allowed = new Set(origins);
  const expected = createHash('sha256').update(key).digest();
  let failures = [];
  return function guard(request, response, pathname) {
    if (!pathname.startsWith('/api/')) return false;
    const reply = (status, error) => {
      response.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
      response.end(JSON.stringify({error}));
      return true;
    };
    response.setHeader('Vary', 'Origin');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    const origin = request.headers.origin;
    const sameOrigin = origin === `http://${request.headers.host}` || origin === `https://${request.headers.host}`;
    if (origin && !allowed.has(origin) && !(!publicMode && sameOrigin)) {
      return reply(403, 'Origin dashboard belum diizinkan. Periksa ALLOWED_ORIGINS di .env backend.');
    }
    if (origin) response.setHeader('Access-Control-Allow-Origin', origin);
    if (request.method === 'OPTIONS') {
      const headers = String(request.headers['access-control-request-headers'] || '').toLowerCase().split(',').map(value => value.trim()).filter(Boolean);
      if (request.headers['access-control-request-method'] !== 'GET' || headers.some(header => !['x-dashboard-key', 'content-type'].includes(header))) {
        return reply(403, 'Metode atau header CORS tidak diizinkan.');
      }
      response.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'X-Dashboard-Key, Content-Type',
        'Access-Control-Max-Age': '600',
        'Cache-Control': 'no-store',
      });
      response.end();
      return true;
    }
    if (!key) return false;
    const received = String(request.headers['x-dashboard-key'] || '');
    const valid = received.length <= 256 && timingSafeEqual(createHash('sha256').update(received).digest(), expected);
    if (valid) return false;
    failures = failures.filter(time => now() - time < 60_000);
    if (failures.length >= 20) {
      response.setHeader('Retry-After', '60');
      return reply(429, 'Terlalu banyak percobaan kode akses. Tunggu satu menit.');
    }
    failures.push(now());
    return reply(401, 'Kode akses dashboard belum diisi atau tidak sesuai.');
  };
}

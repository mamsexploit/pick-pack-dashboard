import {apiFetch} from '../api/client.js';
import {useBackend} from '../api/BackendConnection.jsx';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {todayJakarta} from '../accuracy/integration.js';
import {dailySummary, displayName, draftKey, emptyDraft, readDraft, reportDate, validateDailyReport, whatsappMessage} from './report.js';
import './daily.css';

const fmt = value => Number(value).toLocaleString('id-ID');
const checkedAt = value => value ? new Date(value).toLocaleString('id-ID', {timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short'}) + ' WIB' : '—';
function validDate(date, today) {
  if (!/^20\d{2}-(0[1-9]|1[0-2])-\d{2}$/.test(date) || date > today) return false;
  const instant = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0, 10) === date;
}

function Ranking({rows, metric, labels, title, subtitle, color}) {
  const sorted = [...rows].sort((a, b) => b[metric] - a[metric] || b.sku - a.sku || a.name.localeCompare(b.name));
  const max = Math.max(1, ...sorted.map(row => row[metric]));
  return <article className="panel daily-ranking" aria-label={title}>
    <div className="panel-heading"><div><h2>{title}</h2><p>{subtitle}</p></div><span className="daily-unit">{metric === 'sku' ? 'SKU' : 'QTY'}</span></div>
    <ol>{sorted.map((row, index) => <li key={row.name}>
      <div className="daily-rank-label"><span className="daily-rank-number">{String(index + 1).padStart(2, '0')}</span><span title={row.name}>{displayName(row.name, labels)}</span><b>{fmt(row[metric])}</b></div>
      <div className="daily-bar-track" aria-hidden="true"><div style={{width: `${row[metric] / max * 100}%`, background: color}} /></div>
    </li>)}</ol>
  </article>;
}

export default function DailyPicking({active = true}) {
  const backend = useBackend();
  const today = todayJakarta();
  const [date, setDate] = useState(today);
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [automatic, setAutomatic] = useState(true);
  const [paused, setPaused] = useState(false);
  const [drafts, setDrafts] = useState({});
  const [storageWarning, setStorageWarning] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const requestId = useRef(0);
  const controller = useRef(null);
  const busy = useRef(false);
  const preview = useRef(null);
  const selectedValid = validDate(date, today);

  useEffect(() => {
    setCopyStatus('');
    setDrafts(current => {
      if (Object.hasOwn(current, date)) return current;
      let draft;
      try {draft = readDraft(date, localStorage);} catch {draft = emptyDraft(); setStorageWarning('Penyimpanan browser tidak tersedia atau draf rusak. Isian manual hanya bertahan selama tab ini terbuka.');}
      return {...current, [date]: draft};
    });
  }, [date]);
  const draft = drafts[date] || emptyDraft();
  function updateDraft(patch) {
    const next = {...draft, ...patch};
    setDrafts(current => ({...current, [date]: next}));
    setCopyStatus('');
    try {localStorage.setItem(draftKey(date), JSON.stringify(next)); setStorageWarning('');}
    catch {setStorageWarning('Draf belum tersimpan di browser. Salin laporan sebelum menutup tab.');}
  }

  const load = useCallback(async (force = false) => {
    if (!validDate(date, todayJakarta())) return;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const id = ++requestId.current;
    busy.current = true;
    setLoading(true); setError(''); setCopyStatus('');
    try {
      const params = new URLSearchParams({date});
      if (force) params.set('refresh', '1');
      const response = await apiFetch(`/api/picking-daily?${params}`, {signal: abort.signal});
      if (!(response.headers.get('content-type') || '').includes('application/json')) {
        throw new Error('Backend report harian belum terhubung. Gunakan server.mjs terbaru dan jalankan ulang backend.');
      }
      const result = await response.json();
      if (id !== requestId.current) return;
      setPaused(Boolean(result.syncPaused));
      if (!response.ok || result.status === 'error') {
        throw new Error(result.error || (response.status === 404 ? 'Endpoint report harian belum tersedia. Ganti server.mjs dan jalankan ulang backend.' : `Backend merespons HTTP ${response.status}.`));
      }
      const value = validateDailyReport(result, date);
      dailySummary(value.pickers);
      setSnapshot(value);
    } catch (err) {
      if (err.name !== 'AbortError' && id === requestId.current) setError(err.message || 'Report harian tidak dapat diambil.');
    } finally {
      if (id === requestId.current) {busy.current = false; setLoading(false);}
    }
  }, [date, backend.revision]);

  useEffect(() => {setSnapshot(null);}, [backend.revision]);
  useEffect(() => {
    if (!active) return;
    load();
    return () => {requestId.current++; controller.current?.abort(); busy.current = false;};
  }, [active, load]);
  useEffect(() => {
    if (!backend.ready || !active || !automatic || paused || date !== today || !selectedValid) return;
    const timer = setInterval(() => {if (!busy.current && document.visibilityState === 'visible') load();}, 60000);
    return () => clearInterval(timer);
  }, [backend.ready, active, automatic, paused, date, today, selectedValid, load]);

  const current = selectedValid && snapshot?.date === date ? snapshot : null;
  const summary = useMemo(() => dailySummary(current?.pickers || []), [current]);
  const message = current ? whatsappMessage(date, summary, draft) : '';
  const canCopy = Boolean(current) && !loading && !error;
  async function copy() {
    setCopyStatus('');
    if (!canCopy) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard tidak tersedia.');
      await navigator.clipboard.writeText(message);
      setCopyStatus('Pesan berhasil disalin. Buka WhatsApp lalu tempelkan.');
    } catch {
      preview.current?.focus(); preview.current?.select();
      setCopyStatus('Salin otomatis dibatasi browser. Teks sudah dipilih; tekan Ctrl+C atau gunakan menu Salin.');
    }
  }

  return <main className="daily-page" hidden={!active} id="daily-report">
    <div className="topline"><span>Operations <b>/</b> Report harian</span><span className="pill">WMS · ALP / DC 1001</span></div>
    <header><div><p className="eyebrow">DAILY PICKING PERFORMANCE</p><h1>Report Harian <span>Picking</span></h1><p className="muted">Aktivitas akun picker, peringkat hasil kerja, dan laporan siap salin.</p></div><a className="button" href="#daily-message">↗ Pesan WhatsApp</a></header>
    <section className="daily-controls" aria-label="Filter report harian">
      <label>Tanggal laporan<input type="date" aria-label="Tanggal laporan" min="2000-01-01" max={today} value={date} onChange={event => {setDate(event.target.value); setError(''); setCopyStatus('');}} /></label>
      <button className="primary" disabled={loading || !selectedValid} onClick={() => load(true)}>{loading ? 'Mengambil data…' : '↻ Sinkron ulang WMS'}</button>
      <label className="daily-check"><input type="checkbox" checked={automatic} onChange={event => setAutomatic(event.target.checked)} />Refresh 60 detik untuk hari ini</label>
    </section>
    {!selectedValid && <div className="alert error" role="alert">Pilih tanggal yang valid, paling lambat hari ini (WIB).</div>}
    {error && <div className="alert error" role="alert">{error}{current && <div>Angka yang terlihat berasal dari sinkronisasi sebelumnya. Penyalinan pesan dinonaktifkan sampai sinkronisasi berhasil.</div>}</div>}
    <div className="daily-source" role="status"><span className={`daily-status-dot ${error ? 'is-error' : current ? '' : 'is-waiting'}`} /><div><b>{loading ? 'Sedang menyinkronkan report harian…' : current ? `Report ${reportDate(date)} · ${summary.pickerCount} akun aktif` : 'Menunggu report WMS'}</b><p>{current ? `Data diperiksa ${checkedAt(current.fetchedAt)}` : 'Data diambil untuk satu tanggal yang dipilih.'}{paused ? ' · Sinkronisasi WMS dijeda; periksa sesi bersama admin lalu jalankan ulang backend.' : ''}</p></div><span className="pill">{date === today ? 'Hari ini · WIB' : 'Tanggal terpilih'}</span></div>
    <section className="daily-kpis" aria-label="Ringkasan picking">
      {[['TOTAL PICKER', summary.pickerCount, 'akun aktif', '◉'], ['TOTAL FCODE', summary.fcode, 'PO / container', '▦'], ['TOTAL SKU', summary.sku, 'SKU dipicking', '↗'], ['TOTAL QUANTITY', summary.quantity, 'unit barang', '▤']].map(([title, value, unit, icon]) => <article key={title}><div className="daily-kpi-title">{title}<span>{icon}</span></div><strong>{current ? fmt(value) : '—'}</strong><p>{unit}</p></article>)}
    </section>
    {current && summary.active.length > 0 ? <>
      <section className="daily-charts" aria-label="Diagram hasil picking">
        <Ranking rows={summary.active} metric="sku" labels={draft.labels} title="Peringkat SKU picking" subtitle="Urutan SKU terbanyak per akun" color="#247b63" />
        <Ranking rows={summary.active} metric="quantity" labels={draft.labels} title="Peringkat quantity picking" subtitle="Urutan quantity terbanyak per akun" color="#cc9154" />
      </section>
      <section className="panel daily-accounts"><div className="panel-heading"><div><h2>Progres akun picker</h2><p>Urutan SKU terbanyak · Nama tampilan dapat diubah untuk tanggal ini.</p></div><span className="pill">{summary.pickerCount} akun aktif</span></div>
        <div className="table-wrap"><table><thead><tr><th>#</th><th>Akun WMS</th><th>Nama pada laporan</th><th>Fcode</th><th>SKU</th><th>QTY</th></tr></thead><tbody>{summary.active.map((row, index) => <tr key={row.name}><td>{index + 1}</td><td><b>{row.name}</b></td><td><input className="daily-alias" aria-label={`Nama laporan ${row.name}`} placeholder={row.name === 'WAREHOUSE 1' ? 'Warehouse 1 - Adit' : row.name} value={draft.labels[row.name] || ''} maxLength={120} onChange={event => updateDraft({labels: {...draft.labels, [row.name]: event.target.value}})} /></td><td>{fmt(row.containers)}</td><td><b>{fmt(row.sku)}</b></td><td>{fmt(row.quantity)}</td></tr>)}</tbody><tfoot><tr><th colSpan="3">TOTAL</th><th>{fmt(summary.fcode)}</th><th>{fmt(summary.sku)}</th><th>{fmt(summary.quantity)}</th></tr></tfoot></table></div>
        <p className="daily-footnote">Fcode memakai nilai PO/container dari WMS. Akun aktif memiliki Fcode, SKU, atau QTY lebih dari 0.</p>
      </section>
    </> : <section className="panel daily-empty"><span>▦</span><h2>{loading ? 'Mengambil aktivitas picking' : current ? 'Belum ada akun aktif picking' : 'Report harian belum tersedia'}</h2><p>{current ? 'Tidak ada aktivitas tercatat pada tanggal ini. Ringkasan tetap dapat disalin dengan nilai 0.' : 'Pilih tanggal dan pastikan backend WMS berjalan.'}</p></section>}
    <section className="daily-compose" id="daily-message">
      <article className="panel daily-manual"><div className="panel-heading"><div><p className="eyebrow">CATATAN PER TANGGAL</p><h2>Lengkapi laporan harian</h2><p>Isi satu nama atau catatan per baris.</p></div><span className="pill">Manual</span></div><div className="daily-manual-fields">
        <label>Filling / Packing<textarea aria-label="Filling / Packing" placeholder={'Tamam\nRoy\nAwal'} value={draft.packing} maxLength={12000} onChange={event => updateDraft({packing: event.target.value})} rows={6} /></label>
        <label>Pending Picking<textarea aria-label="Pending Picking" placeholder="Contoh: Fcode menunggu stok" value={draft.pending} maxLength={12000} onChange={event => updateDraft({pending: event.target.value})} rows={3} /></label>
        <label>Kendala Operasional<textarea aria-label="Kendala Operasional" placeholder="Contoh: Scanner bermasalah" value={draft.obstacles} maxLength={12000} onChange={event => updateDraft({obstacles: event.target.value})} rows={3} /></label>
        <p className="daily-footnote">Nama tampilan dan catatan tersimpan per tanggal di browser ini. Isian kosong ditampilkan sebagai “-”.</p>{storageWarning && <p role="alert" className="alert">{storageWarning}</p>}
      </div></article>
      <article className="panel daily-preview"><div className="panel-heading"><div><p className="eyebrow">SIAP DIBAGIKAN</p><h2>Pesan WhatsApp</h2><p>Ringkasan dan progres terisi dari WMS.</p></div><span className="daily-wa-icon">↗</span></div>
        <textarea ref={preview} className="daily-message-text" aria-label="Pratinjau pesan WhatsApp" readOnly value={message} placeholder="Pesan akan muncul setelah report WMS berhasil diambil." spellCheck={false} />
        <div className="daily-copy-actions"><button className="primary" disabled={!canCopy} onClick={copy}>⧉ Salin pesan WhatsApp</button><span>Salin, lalu tempel ke chat atau grup.</span></div><p className="daily-copy-status" role="status">{copyStatus}</p>
      </article>
    </section>
  </main>;
}

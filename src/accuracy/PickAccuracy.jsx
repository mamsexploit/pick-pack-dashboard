import {apiFetch} from '../api/client.js';
import {useBackend} from '../api/BackendConnection.jsx';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import * as XLSX from 'xlsx';
import {normalizeName} from './model.js';
import {
  DEFAULT_TYPES, EXCLUDED_ATTRIBUTIONS, IGNORE_MAPPING, downloadCSV,
  parseDiscrepancy, periodEnd, suggestedSheet, summarizeAccuracy, todayJakarta,
} from './integration.js';
import './accuracy.css';
import './integration.css';

const MAPPING_KEY = 'pick-accuracy-account-mapping-v2';
const formatNumber = value => value === null ? '—' : Number(value).toLocaleString('id-ID');
const formatPercent = value => value === null ? '—' : value.toLocaleString('id-ID', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
}) + '%';

function savedMappings() {
  try {
    const value = JSON.parse(localStorage.getItem(MAPPING_KEY));
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(Object.entries(value).filter(([, account]) => typeof account === 'string'));
    }
  } catch { /* Pengaturan nama dapat diisi kembali ketika penyimpanan browser tidak tersedia. */ }
  return {};
}

function Gauge({value}) {
  const circumference = 2 * Math.PI * 78;
  return (
    <div className="accuracy-gauge">
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <circle cx="100" cy="100" r="78" className="gauge-track" />
        <circle cx="100" cy="100" r="78" className="gauge-fill"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - (value ?? 0) / 100)} />
      </svg>
      <div><strong>{formatPercent(value)}</strong><span>Pick accuracy</span></div>
    </div>
  );
}

export default function PickAccuracy({active = true}) {
  const backend = useBackend();
  const today = todayJakarta();
  const [month, setMonth] = useState('2026-10');
  const [through, setThrough] = useState(() => periodEnd('2026-10', today));
  const [api, setApi] = useState(null);
  const [apiError, setApiError] = useState('');
  const [loading, setLoading] = useState(false);
  const [automatic, setAutomatic] = useState(true);
  const [upload, setUpload] = useState(null);
  const [sheet, setSheet] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [types, setTypes] = useState(DEFAULT_TYPES);
  const [excluded, setExcluded] = useState([]);
  const [mappings, setMappings] = useState(savedMappings);
  const [fileConfirmed, setFileConfirmed] = useState(false);
  const [emptyConfirmed, setEmptyConfirmed] = useState(false);
  const [duplicatesReviewed, setDuplicatesReviewed] = useState(false);
  const [person, setPerson] = useState('Semua');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('name');
  const [page, setPage] = useState(1);
  const fileInput = useRef(null);
  const latestRequest = useRef(0);
  const requestController = useRef(null);
  const syncBusy = useRef(false);

  const loadPicking = useCallback(async (force = false) => {
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || !through.startsWith(month)) return;
    requestController.current?.abort();
    const controller = new AbortController();
    requestController.current = controller;
    const requestId = ++latestRequest.current;
    syncBusy.current = true;
    setLoading(true);
    setApiError('');
    try {
      const params = new URLSearchParams({month, through});
      if (force) params.set('refresh', '1');
      const response = await apiFetch(`/api/picking?${params}`, {signal: controller.signal});
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('Backend belum terhubung. Jalankan server.mjs dan gunakan vite.config.js integrasi.');
      }
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Backend merespons HTTP ${response.status}.`);
      if (!Array.isArray(result.pickers) || !Array.isArray(result.days) || result.month !== month || result.through !== through) {
        throw new Error('Periode atau struktur respons backend belum sesuai.');
      }
      if (requestId === latestRequest.current) setApi(result);
    } catch (error) {
      if (error.name !== 'AbortError' && requestId === latestRequest.current) {
        setApiError(error.message || 'Backend tidak dapat dihubungi. Periksa kedua CMD.');
      }
    } finally {
      if (requestId === latestRequest.current) {
        syncBusy.current = false;
        setLoading(false);
      }
    }
  }, [month, through, backend.revision]);

  useEffect(() => {setApi(null);}, [backend.revision]);
  useEffect(() => {
    if (!active) return;
    loadPicking();
    return () => {
      latestRequest.current++;
      requestController.current?.abort();
      syncBusy.current = false;
    };
  }, [active, loadPicking]);

  useEffect(() => {
    if (!backend.ready || !active || !automatic || month !== today.slice(0, 7) || through !== today) return;
    const timer = setInterval(() => {
      if (!syncBusy.current) loadPicking();
    }, 60_000);
    return () => clearInterval(timer);
  }, [backend.ready, active, automatic, month, through, today, loadPicking]);

  useEffect(() => {
    setSheet(upload ? suggestedSheet(upload.sheets.map(item => item.name), month) : '');
  }, [upload, month]);

  useEffect(() => {
    setFileConfirmed(false);
    setEmptyConfirmed(false);
    setDuplicatesReviewed(false);
    setExcluded([]);
    setPage(1);
    setPerson('Semua');
  }, [month, through, sheet, upload]);

  const currentApi = api?.month === month && api?.through === through ? api : null;
  const apiPickers = currentApi?.pickers || [];
  const days = currentApi?.days || [];
  const failures = days.filter(day => day.status === 'error');
  const emptyDays = days.filter(day => day.status === 'empty');
  const successfulDays = days.filter(day => day.status === 'ok').length;
  const parsed = useMemo(() => {
    const selectedSheet = upload?.sheets.find(item => item.name === sheet);
    return selectedSheet ? parseDiscrepancy(selectedSheet.grid, month, through, upload.date1904) : {rows: [], issues: [], duplicates: []};
  }, [upload, sheet, month, through]);
  const activeDuplicates = parsed.duplicates.filter(id => !excluded.includes(id));
  const duplicateKey = activeDuplicates.join(',');
  useEffect(() => setDuplicatesReviewed(false), [duplicateKey]);
  const pickingComplete = Boolean(currentApi) && failures.length === 0 && (emptyDays.length === 0 || emptyConfirmed);
  const canCalculate = pickingComplete && !loading && !apiError && Boolean(upload && sheet) && fileConfirmed
    && parsed.issues.length === 0 && (activeDuplicates.length === 0 || duplicatesReviewed);
  const summary = useMemo(() => summarizeAccuracy({
    pickers: apiPickers, complaints: parsed.rows, mappings, types, excluded, canCalculate,
  }), [apiPickers, parsed.rows, mappings, types, excluded, canCalculate]);
  const complaintNames = [...new Set(parsed.rows.map(row => row.person))].filter(name => !EXCLUDED_ATTRIBUTIONS.has(name)).sort();
  const selectedIds = new Set(summary.selected.map(row => row.id));
  const hasUnresolved = summary.unresolved.length > 0;
  const errorsVisible = Boolean(upload && sheet) && parsed.issues.length === 0 && !hasUnresolved;
  const activePicker = summary.stats.find(row => row.name === person);
  const headline = activePicker || summary.overall;
  const cards = summary.stats.filter(row => (person === 'Semua' || row.name === person) && row.name.includes(normalizeName(search)))
    .sort((a, b) => {
      if (sort === 'sku') return b.sku - a.sku;
      if (sort === 'accuracy') return (b.accuracy ?? -1) - (a.accuracy ?? -1);
      return a.name.localeCompare(b.name);
    });
  const availableTypes = [...new Set([...DEFAULT_TYPES, ...parsed.rows.map(row => row.type)])];
  const detail = parsed.rows.filter(row => {
    const mapped = Object.hasOwn(mappings, row.person) ? mappings[row.person] : row.person;
    return (person === 'Semua' || mapped === person) && (!search || `${row.person} ${mapped}`.includes(normalizeName(search)));
  });
  const pages = Math.max(1, Math.ceil(detail.length / 15));
  const currentPage = Math.min(page, pages);

  async function uploadDiscrepancy(event) {
    const file = event.target.files[0];
    if (!file) return;
    setUploading(true);
    setUploadError('');
    try {
      if (!/\.(xlsx|csv)$/i.test(file.name) || file.size > 20 * 1024 * 1024) {
        throw new Error('Gunakan file .xlsx atau .csv berukuran maksimum 20 MB.');
      }
      const csv = /\.csv$/i.test(file.name);
      const workbook = XLSX.read(csv ? await file.text() : await file.arrayBuffer(), {
        type: csv ? 'string' : 'array', raw: true, cellDates: false,
      });
      const sheets = workbook.SheetNames.map(name => {
        const grid = XLSX.utils.sheet_to_json(workbook.Sheets[name], {
          header: 1, defval: null, raw: true, blankrows: true,
        });
        if (grid.length > 100_000) throw new Error('Maksimum 100.000 baris per sheet.');
        return {name, grid};
      });
      setUpload({name: file.name, sheets, date1904: Boolean(workbook.Workbook?.WBProps?.date1904), loadedAt: new Date().toLocaleString('id-ID')});
      setTypes(DEFAULT_TYPES);
    } catch (error) {setUploadError(error.message);} finally {
      setUploading(false);
      event.target.value = '';
    }
  }

  function mapName(name, account) {
    const next = {...mappings, [name]: account};
    setMappings(next);
    try {localStorage.setItem(MAPPING_KEY, JSON.stringify(next));} catch {
      setUploadError('Pemetaan berlaku pada tab ini, tetapi penyimpanan browser tidak tersedia.');
    }
  }

  function exportReport() {
    downloadCSV(`pick-accuracy-${month}.csv`, [
      ['FROM', 'THROUGH', 'API_ACCOUNT', 'TOTAL_SKU', 'DISCREPANCY', 'ERROR_RATE_PERCENT', 'ACCURACY_PERCENT', 'STATE', 'DISCREPANCY_FILE', 'DISCREPANCY_SHEET', 'API_FETCHED_AT', 'SELECTED_TYPES', 'EXCLUDED_EXCEL_ROWS'],
      ...summary.stats.map(row => [
        `${month}-01`, through, row.name, row.sku, errorsVisible ? row.errors : '', row.errorRate, row.accuracy,
        row.state, upload?.name, sheet, currentApi?.fetchedAt, types.join(' / '), excluded.join(' / '),
      ]),
    ]);
  }

  return (
    <main className="accuracy-page integrated-accuracy" id="accuracy" hidden={!active}>
      <div className="topline"><span>Operations <b>/</b> Picking quality</span><span className="pill">WMS API + file discrepancy</span></div>
      <header>
        <div><p className="eyebrow">PICKING QUALITY</p><h1>Pick <span>Accuracy</span></h1><p className="muted">Volume picking otomatis, ketepatan setiap individu terukur.</p></div>
        <button disabled={!currentApi || loading} onClick={exportReport}>↓ Ekspor laporan</button>
      </header>

      <section className="integration-controls" aria-label="Periode laporan">
        <label>Bulan<input type="month" min="2000-01" max={today.slice(0, 7)} value={month} onChange={event => {
          if (!event.target.value) return;
          setMonth(event.target.value);
          setThrough(periodEnd(event.target.value, today));
        }} /></label>
        <label>Sampai tanggal<input type="date" min={`${month}-01`} max={periodEnd(month, today)} value={through} onChange={event => {
          if (event.target.value) setThrough(event.target.value);
        }} /></label>
        <button className="primary" disabled={loading} onClick={() => loadPicking(true)}>{loading ? 'Menyinkronkan…' : '↻ Sinkron ulang WMS'}</button>
        <label className="integration-auto"><input type="checkbox" checked={automatic} onChange={event => setAutomatic(event.target.checked)} /> Refresh 60 detik untuk hari ini</label>
      </section>
      {apiError && <div className="alert error" role="alert">{apiError}</div>}
      {loading && <div className="integration-info" role="status">Mengambil laporan harian untuk periode terpilih. Sinkronisasi pertama dapat memerlukan hingga beberapa menit.</div>}
      <section className="accuracy-source">
        <span className="dot" /><div><b>Total SKU dari WMS · ALP / DC 1001</b>
          <p>{`${month}-01`} s.d. {through} · {successfulDays}/{days.length || Number(through.slice(-2))} tanggal berisi data · {apiPickers.length} akun</p>
          <p>{currentApi ? `Pemeriksaan terakhir ${new Date(currentApi.fetchedAt).toLocaleString('id-ID')}` : 'Menunggu koneksi backend lokal'}</p>
        </div><span className="pill">{pickingComplete ? 'Tanggal terverifikasi' : 'Cakupan belum lengkap'}</span>
      </section>
      {(failures.length > 0 || emptyDays.length > 0) && (
        <details className="panel integration-coverage" open>
          <summary>Cakupan tanggal · {failures.length} gagal · {emptyDays.length} kosong</summary>
          {failures.length > 0 && <div className="integration-failures">{failures.slice(0, 5).map(day => <p key={day.date}><b>{day.date}</b> — {day.message}</p>)}{failures.length > 5 && <p>Dan {failures.length - 5} tanggal lainnya.</p>}</div>}
          {emptyDays.length > 0 && <>
            <p>Tanggal dengan daftar picker kosong: {emptyDays.map(day => day.date.slice(-2)).join(', ')}.</p>
            <label className="integration-check"><input type="checkbox" checked={emptyConfirmed} onChange={event => setEmptyConfirmed(event.target.checked)} />Saya sudah memverifikasi bahwa tanggal kosong tersebut memang tidak memiliki aktivitas picking.</label>
          </>}
        </details>
      )}

      <section className="panel discrepancy-upload">
        <div><h2>Upload discrepancy</h2><p>{upload ? `${upload.name} · diunggah ${upload.loadedAt}` : 'Pilih workbook komplain atau CSV dengan tanggal, DISCREPANCY, dan Error By.'}</p></div>
        <button className="primary" disabled={uploading} onClick={() => fileInput.current.click()}>{uploading ? 'Membaca…' : '↥ Upload discrepancy'}</button>
        <input ref={fileInput} type="file" accept=".xlsx,.csv" onChange={uploadDiscrepancy} className="file-input" aria-label="Upload discrepancy" />
        {upload && <label className="integration-sheet">Sheet komplain<select value={sheet} onChange={event => setSheet(event.target.value)}><option value="">Pilih sheet</option>{upload.sheets.map(item => <option key={item.name}>{item.name}</option>)}</select></label>}
        {upload && sheet && <label className="integration-check"><input type="checkbox" checked={fileConfirmed} onChange={event => setFileConfirmed(event.target.checked)} />File ini mencakup seluruh komplain periode {`${month}-01`} s.d. {through}, termasuk individu tanpa komplain.</label>}
      </section>
      {uploadError && <div className="alert error" role="alert">{uploadError}</div>}
      {parsed.issues.length > 0 && <div className="alert error" role="alert">Perbaiki data sebelum menghitung akurasi. {parsed.issues.slice(0, 3).join(' ')} {parsed.issues.length > 3 ? `Ada ${parsed.issues.length} temuan.` : ''}</div>}
      {activeDuplicates.length > 0 && <section className="integration-info"><p>Ada {activeDuplicates.length} potensi baris duplikat. Tinjau detail komplain dan keluarkan duplikasi melalui kolom Hitung.</p><label className="integration-check"><input type="checkbox" checked={duplicatesReviewed} onChange={event => setDuplicatesReviewed(event.target.checked)} />Saya sudah meninjau potensi duplikasi pada baris yang masih dihitung.</label></section>}

      {complaintNames.length > 0 && <details className="panel integration-mapping" open={hasUnresolved}>
        <summary>Pencocokan nama · {summary.unresolved.length} nama pada kriteria aktif belum dipetakan</summary>
        <p>Cocokkan nama pada file dengan akun WMS milik individu yang sama. Pilihan tersimpan di browser ini. Periksa kembali ketika pemilik akun berganti.</p>
        <div className="mapping-grid">{complaintNames.map(name => {
          const exactMatch = apiPickers.some(picker => picker.name === name) ? name : '';
          const value = Object.hasOwn(mappings, name) ? mappings[name] : exactMatch;
          const missingAccount = value && value !== IGNORE_MAPPING && !apiPickers.some(picker => picker.name === value);
          return <label key={name}><span>{name}</span><select aria-label={`Akun WMS untuk ${name}`} value={value} onChange={event => mapName(name, event.target.value)}>
            <option value="">Pilih akun WMS</option>
            {missingAccount && <option value={value}>{value} · belum ada pada periode ini</option>}
            {apiPickers.map(picker => <option key={picker.name} value={picker.name}>{picker.name}</option>)}
            <option value={IGNORE_MAPPING}>Dikonfirmasi bukan kesalahan picker</option>
          </select></label>;
        })}</div>
      </details>}

      <section className="accuracy-overview">
        <article className="accuracy-hero"><div><p className="eyebrow">{activePicker?.name || 'SELURUH AKUN PICKER'}</p><h2>Akurasi picking</h2>
          <p className="hero-caption">{`${month}-01`} s.d. {through}</p><div className="hero-equation">100% − (discrepancy ÷ total SKU × 100%)</div>
          <span className="hero-coverage">{headline.accuracy === null ? 'Lengkapi cakupan tanggal, file, dan pencocokan nama untuk menghitung.' : 'Berdasarkan periode dan akun yang sudah dicocokkan.'}</span>
        </div><Gauge value={headline.accuracy} /></article>
        <div className="accuracy-side"><article><span>TOTAL SKU TERCATAT</span><strong>{currentApi ? formatNumber(headline.sku) : '—'}</strong><p>{pickingComplete ? 'Dari API pada periode terpilih' : 'Menunggu cakupan data lengkap'}</p></article>
          <article><span>DISCREPANCY TERPILIH</span><strong>{errorsVisible ? formatNumber(headline.errors) : '—'}</strong><p>Error rate {formatPercent(headline.errorRate)}</p></article></div>
      </section>
      <details className="panel integration-rules"><summary>Kriteria perhitungan</summary>
        <p>Satu baris komplain dihitung sebagai satu kejadian SKU bermasalah. Total SKU berasal dari penjumlahan hasil harian API. Periode memakai tanggal komplain, sehingga ketepatan atribusi ke transaksi picking perlu dikonfirmasi.</p>
        <div className="type-options">{availableTypes.map(type => <label key={type}><input type="checkbox" checked={types.includes(type)} onChange={() => setTypes(types.includes(type) ? types.filter(value => value !== type) : [...types, type])} />{type}</label>)}</div>
      </details>
      <div className="integration-controls picker-filters">
        <label>Individu<select value={person} onChange={event => {setPerson(event.target.value); setPage(1);}}><option>Semua</option>{apiPickers.map(picker => <option key={picker.name}>{picker.name}</option>)}</select></label>
        <label>Cari picker<input placeholder="Ketik nama…" value={search} onChange={event => {setSearch(event.target.value); setPage(1);}} /></label>
        <label>Urutkan<select value={sort} onChange={event => setSort(event.target.value)}><option value="name">Nama A–Z</option><option value="sku">Total SKU terbesar</option><option value="accuracy">Akurasi tertinggi</option></select></label>
      </div>
      <section className="accuracy-individuals"><div className="accuracy-section-title"><h2>Akurasi setiap picker</h2><span>{cards.length} akun</span></div>
        <div className="picker-grid">{cards.map(picker => <article className="picker-card" key={picker.name}>
          <div className="picker-heading"><span className="picker-avatar">{picker.name.slice(0, 2)}</span><div><h3>{picker.name}</h3><span>{month}</span></div></div>
          <strong className="picker-percent">{formatPercent(picker.accuracy)}</strong><span className="picker-percent-label">PICK ACCURACY</span>
          <div className="picker-progress"><div style={{width: `${picker.accuracy ?? 0}%`}} /></div>
          <div className="picker-metrics"><div><span>Total SKU</span><b>{formatNumber(picker.sku)}</b></div><div><span>Discrepancy</span><b>{errorsVisible ? formatNumber(picker.errors) : '—'}</b></div><div><span>Error rate</span><b>{formatPercent(picker.errorRate)}</b></div></div>
          <p className="picker-source">{picker.errors > picker.sku ? 'Periksa pemetaan: discrepancy melebihi total SKU.' : picker.sku === 0 ? 'Belum ada SKU pada periode ini.' : picker.accuracy === null ? 'Menunggu kelengkapan data.' : 'Total SKU dari WMS API'}</p>
        </article>)}</div>
        {!cards.length && <div className="empty-table">{currentApi ? 'Tidak ada akun sesuai filter. Periksa cakupan tanggal jika laporan kosong.' : 'Jalankan backend dan sinkronkan data picking.'}</div>}
      </section>
      <section className="panel accuracy-details"><div className="panel-heading"><div><h2>Detail discrepancy</h2><p>{sheet || 'Belum ada file'} · {detail.length} baris pada periode terpilih</p></div></div>
        <div className="table-wrap"><table><thead><tr>{['Hitung', 'Baris Excel', 'Tanggal', 'Nama pada file', 'Discrepancy', 'SKU', 'Status awal'].map(title => <th key={title}>{title}</th>)}</tr></thead>
          <tbody>{detail.slice((currentPage - 1) * 15, currentPage * 15).map(row => <tr key={row.id}>
            <td><input type="checkbox" checked={!excluded.includes(row.id)} aria-label={`Hitung baris ${row.id}`} onChange={event => setExcluded(event.target.checked ? excluded.filter(id => id !== row.id) : [...excluded, row.id])} /><small>{selectedIds.has(row.id) ? 'Masuk kriteria' : 'Dikecualikan'}</small></td>
            <td>{row.id}{parsed.duplicates.includes(row.id) && <small className="orange">Potensi duplikat</small>}</td><td>{row.date}</td><td>{row.person || 'Belum diatribusi'}</td><td>{row.type}</td><td>{row.sku || '—'}</td><td>{row.status}</td>
          </tr>)}</tbody></table></div>
        {!detail.length && <div className="empty-table">Upload file dan pilih sheet untuk melihat discrepancy periode ini.</div>}
        <div className="pagination"><span>Halaman {currentPage} dari {pages}</span><div><button disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>← Sebelumnya</button><button disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>Berikutnya →</button></div></div>
      </section>
    </main>
  );
}

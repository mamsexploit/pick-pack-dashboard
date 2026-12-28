import React, {useEffect, useRef, useState} from 'react';
import * as XLSX from 'xlsx';
import PickAccuracy from './accuracy/PickAccuracy.jsx';
import DailyPicking from './daily/DailyPicking.jsx';
import BackendConnection from './api/BackendConnection.jsx';
import {parseSheets,summarize,clock,decimal,demoSheets,normalize} from './data.js';

const shortDate=d=>new Date(d+'T00:00:00').toLocaleDateString('id-ID',{day:'numeric',month:'short'});
function download(name,text) {
  const url=URL.createObjectURL(new Blob(['\ufeff'+text],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function Trend({rows}) {
  const dates=[...new Set(rows.map(r=>r.date))].sort();
  const points=dates.map(date=>({date,...summarize(rows.filter(r=>r.date===date))}));
  if(!points.some(p=>p.pick!==null||p.pack!==null)) return <div className="empty-chart">Belum ada durasi untuk ditampilkan.</div>;
  const max=Math.max(8,...points.flatMap(p=>[p.pick??0,p.pack??0]));
  const x=i=>50+i*(690/Math.max(1,points.length-1)),y=h=>198-h/max*163;
  return <svg viewBox="0 0 780 240" role="img" aria-label="Tren rata-rata durasi picking dan packing per tanggal dalam jam">
    {[0,1,2,3,4].map(n=><g key={n}><line x1="50" x2="750" y1={y(n*max/4)} y2={y(n*max/4)} stroke="#e6ebe8"/><text x="38" y={y(n*max/4)+4} textAnchor="end">{decimal(n*max/4)}</text></g>)}
    {['pick','pack'].map(k=><g key={k}>
      {points.slice(1).map((p,i)=>p[k]!==null&&points[i][k]!==null?<line key={i} x1={x(i)} y1={y(points[i][k])} x2={x(i+1)} y2={y(p[k])} stroke={k==='pick'?'#16816b':'#d68a52'} strokeWidth="2.5"/>:null)}
      {points.map((p,i)=>p[k]!==null?<circle key={i} cx={x(i)} cy={y(p[k])} r="3.5" fill={k==='pick'?'#16816b':'#d68a52'}><title>{shortDate(p.date)} · {k}: {clock(p[k])}</title></circle>:null)}
    </g>)}
    {points.map((p,i)=>i%Math.max(1,Math.ceil(points.length/7))===0?<text key={i} x={x(i)} y="225" textAnchor="middle">{shortDate(p.date)}</text>:null)}
  </svg>;
}
export default function App() {
  const [route,setRoute]=useState(window.location.hash);
  const accuracyPage=route==='#accuracy',dailyPage=route==='#tracking'||route==='#daily-message';
  useEffect(()=>{const navigate=()=>setRoute(window.location.hash);window.addEventListener('hashchange',navigate);return ()=>window.removeEventListener('hashchange',navigate);},[]);
  useEffect(()=>{
    if(route==='#daily-message'||route==='#import')requestAnimationFrame(()=>document.getElementById(route.slice(1))?.scrollIntoView());
    else window.scrollTo(0,0);
  },[route]);
  const [data,setData]=useState({rows:[],issues:[],skipped:[]}),[file,setFile]=useState(''),[demo,setDemo]=useState(false);
  const [sheet,setSheet]=useState('Semua'),[from,setFrom]=useState(''),[to,setTo]=useState(''),[status,setStatus]=useState('Semua');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[page,setPage]=useState(1),[loaded,setLoaded]=useState('');
  const input=useRef();
  function adopt(parsed,name,isDemo=false) {
    setData(parsed);setFile(name);setDemo(isDemo);setSheet('Semua');setFrom('');setTo('');setStatus('Semua');setPage(1);setError('');setLoaded(new Date().toLocaleString('id-ID'));
  }
  async function upload(e) {
    const f=e.target.files[0];if(!f)return;
    setBusy(true);setError('');
    try {
      if(!/\.(xlsx|csv)$/i.test(f.name)) throw new Error('Gunakan file .xlsx atau .csv.');
      if(f.size>20*1024*1024) throw new Error('Batas file 20 MB. Pecah data menjadi file yang lebih kecil.');
      const csv=/\.csv$/i.test(f.name);
      const wb=XLSX.read(csv?await f.text():await f.arrayBuffer(),{type:csv?'string':'array',raw:true,cellDates:false});
      const sheets=wb.SheetNames.map(name=>{
        const grid=XLSX.utils.sheet_to_json(wb.Sheets[name],{header:1,defval:null,raw:true,blankrows:true});
        if(grid.length>100000) throw new Error('Maksimum 100.000 baris per sheet.');
        if(wb.Workbook?.WBProps?.date1904) {
          const hi=grid.findIndex(r=>r.some(v=>['DATE','TANGGAL'].includes(normalize(v))));
          if(hi>=0) {const di=grid[hi].findIndex(v=>['DATE','TANGGAL'].includes(normalize(v)));for(const r of grid.slice(hi+1)) if(typeof r[di]==='number')r[di]+=1462;}
        }
        return {name,grid};
      });
      const parsed=parseSheets(sheets);
      if(!parsed.rows.length) throw new Error('Tidak ada tabel harian yang bisa dibaca. Gunakan template dengan kolom DATE dan START PICK / PICK HOUR atau START PACK / PACK HOUR. Tanggal teks: YYYY-MM-DD atau DD/MM/YYYY.');
      adopt(parsed,f.name);
    } catch(err) {setError(err.message||'File gagal dibaca. Periksa apakah file rusak atau dilindungi kata sandi.');}
    finally {setBusy(false);e.target.value='';}
  }
  const filtered=data.rows.filter(r=>(sheet==='Semua'||r.sheet===sheet)&&(!from||r.date>=from)&&(!to||r.date<=to)&&(status==='Semua'||r.status===status));
  const s=summarize(filtered),totalPages=Math.max(1,Math.ceil(filtered.length/15));
  const shownPage=Math.min(page,totalPages), visible=filtered.slice((shownPage-1)*15,shownPage*15);
  const sheets=[...new Set(data.rows.map(r=>r.sheet))];
  const change=setter=>e=>{setter(e.target.value);setPage(1);};
  function exportCSV() {
    const headers=['DATE','START PICK','END PICK','PICK HOUR','START PACK','END PACK','PACK HOUR','MANPOWER PICKER','MANPOWER PACKER'];
    const value=x=>x===null?'':x;
    const t=h=>h===null?'':clock(h);
    const lines=filtered.map(r=>[r.date,t(r.sp),t(r.ep),t(r.pick),t(r.sa),t(r.ea),t(r.pack),value(r.mp),value(r.ma)].join(','));
    download('pick-pack-filtered.csv',[headers.join(','),...lines].join('\r\n'));
  }
  return <div className="layout">
    <aside><div className="brand"><span className="brand-icon">▦</span> WAREHOUSE<span className="brand-sub">OPERATIONS MONITOR</span></div>
      <div className="nav-label">WORKSPACE</div><a href="#overview" className={`nav ${!accuracyPage&&!dailyPage?'active':''}`}>◫ <span>Pick & Pack</span></a><a href="#accuracy" className={`nav ${accuracyPage?'active':''}`} aria-current={accuracyPage?'page':undefined}>◎ <span>Pick Accuracy</span></a><a href="#tracking" className={`nav ${dailyPage?'active':''}`} aria-current={dailyPage?'page':undefined}>≡ <span>Report Harian Picking</span></a><a href="#import" className="nav">↥ <span>Impor data</span></a>
      <BackendConnection />
      <div className="aside-note"><span className="dot"/> Mode lokal<p>{dailyPage?'Report picking dibaca melalui backend WMS. Lengkapi catatan, lalu salin pesan WhatsApp.':accuracyPage?'Total SKU dibaca melalui backend WMS. Upload file discrepancy untuk menghitung akurasi.':'Data file diproses di browser. Unggah ulang setelah halaman ditutup atau dimuat ulang.'}</p></div>
      <div className="profile"><span>IA</span><div>Imam<div className="muted">Warehouse analyst</div></div></div>
    </aside>
    <PickAccuracy active={accuracyPage} />
    <DailyPicking active={dailyPage} />
    {!accuracyPage && !dailyPage && <main id="overview"><div className="topline"><span>Operations <b>/</b> Warehouse performance</span><span className="pill">Excel & CSV</span></div>
      <header><div><p className="eyebrow">PICKING · PACKING · MANPOWER</p><h1>Pick & Pack <span>Monitor</span></h1><p className="muted">Pantau durasi proses dan kebutuhan tim dari satu tempat.</p></div><button className="primary" disabled={busy} onClick={()=>input.current.click()}>↥ {busy?'Membaca file…':'Upload Excel / CSV'}</button></header>
      {error&&<div role="alert" className="alert error">{error} {file&&'Data sebelumnya tetap ditampilkan.'}</div>}
      <section className="import-card" id="import"><div className="upload-symbol">↥</div><div className="import-copy"><h2>{file||'Mulai dengan data warehouse kamu'}</h2><p>{file?`${demo?'DATA DEMO SINTETIS · ':''}${data.rows.length} baris · ${sheets.length} sheet terbaca · Diimpor ${loaded}`:'Pilih workbook bulanan atau CSV. Dashboard diperbarui setelah impor berhasil.'}</p></div><div className="import-actions"><a className="button" href={`${import.meta.env.BASE_URL}template-pick-pack.csv`} download>↓ Template CSV</a><button disabled={busy} onClick={()=>adopt(parseSheets(demoSheets()),'Contoh dashboard',true)}>Coba demo</button></div><input ref={input} type="file" accept=".xlsx,.csv" onChange={upload} disabled={busy} aria-label="Pilih Excel atau CSV" className="file-input"/></section>
      {demo&&<div className="alert">Angka di bawah adalah data contoh sintetis. Upload file kamu untuk menggantinya.</div>}
      <section className="filters" aria-label="Filter dashboard"><label>Sheet<select value={sheet} onChange={change(setSheet)}><option>Semua</option>{sheets.map(n=><option key={n}>{n}</option>)}</select></label><label>Dari tanggal<input type="date" value={from} onInput={change(setFrom)} onChange={change(setFrom)}/></label><label>Sampai tanggal<input type="date" value={to} onInput={change(setTo)} onChange={change(setTo)}/></label><label>Kelengkapan<select value={status} onChange={change(setStatus)}>{['Semua','Lengkap','Belum lengkap','Belum ada data'].map(n=><option key={n}>{n}</option>)}</select></label><button onClick={()=>{setSheet('Semua');setFrom('');setTo('');setStatus('Semua');setPage(1);}}>Reset filter</button></section>
      {from&&to&&from>to&&<div className="alert error">Tanggal awal harus sebelum atau sama dengan tanggal akhir.</div>}
      <section className="kpis"><article><div className="kpi-label">HARI TERCATAT <span>◷</span></div><strong>{s.days}<small> hari</small></strong><p>{filtered.length} baris dalam filter</p></article><article><div className="kpi-label">RATA-RATA PICKING <span className="green">↗</span></div><strong>{decimal(s.pick)}<small> jam</small></strong><p>{s.pickCount} durasi valid · {clock(s.pick)}</p></article><article><div className="kpi-label">RATA-RATA PACKING <span className="orange">▣</span></div><strong>{decimal(s.pack)}<small> jam</small></strong><p>{s.packCount} durasi valid · {clock(s.pack)}</p></article><article><div className="kpi-label">RATA-RATA MANPOWER <span>♙</span></div><strong>{s.mp===null||s.ma===null?'—':decimal(s.mp+s.ma)}<small> orang*</small></strong><p>Picker {decimal(s.mp)} · Packer {decimal(s.ma)}</p></article></section>
      <section className="charts"><article className="panel"><div className="panel-heading"><div><h2>Tren durasi operasional</h2><p>Rata-rata per tanggal · jam</p></div><div className="legend"><span className="green">● Picking</span><span className="orange">● Packing</span></div></div><Trend rows={filtered}/></article><article className="panel quality"><div className="panel-heading"><div><h2>Kelengkapan data</h2><p>Catatan dalam periode terpilih</p></div></div><strong>{s.complete}<small> / {filtered.length}</small></strong><p>baris dengan durasi pick dan pack</p><div className="progress"><div style={{width:`${filtered.length?s.complete/filtered.length*100:0}%`}}/></div>{['Lengkap','Belum lengkap','Belum ada data'].map(st=><div className="quality-row" key={st}><span>{st}</span><b>{filtered.filter(r=>r.status===st).length}</b></div>)}<p className="footnote">Kelengkapan adalah status data, bukan status order di WMS.</p></article></section>
      <section className="panel tracking" id="duration-tracking"><div className="panel-heading"><div><h2>Detail durasi harian</h2><p>Detail waktu proses dan jumlah tim</p></div><button disabled={!filtered.length} onClick={exportCSV}>↓ Ekspor hasil filter</button></div><div className="table-wrap"><table><thead><tr>{['Tanggal / Sheet','Picking','Packing','Durasi pick','Durasi pack','Picker','Packer','Kelengkapan'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{visible.map((r,i)=><tr key={`${r.sheet}-${r.line}-${i}`}><td><b>{shortDate(r.date)} {r.date.slice(0,4)}</b><small>{r.sheet}</small></td><td>{clock(r.sp)}<small>s/d {clock(r.ep)}</small></td><td>{clock(r.sa)}<small>s/d {clock(r.ea)}</small></td><td>{clock(r.pick)}</td><td>{clock(r.pack)}</td><td>{decimal(r.mp)}</td><td>{decimal(r.ma)}</td><td><span className={`status ${r.status==='Lengkap'?'complete':r.status==='Belum lengkap'?'partial':''}`}>{r.status}</span>{r.flags.length>0&&<small className="orange" title={r.flags.join('; ')}>Periksa data</small>}</td></tr>)}</tbody></table>{!visible.length&&<div className="empty-table">{file?'Tidak ada data sesuai filter.':'Upload Excel/CSV atau pilih Coba demo untuk menampilkan dashboard.'}</div>}</div><div className="pagination"><span>{filtered.length} baris · Halaman {shownPage} dari {totalPages}</span><div><button disabled={shownPage<=1} onClick={()=>setPage(shownPage-1)}>← Sebelumnya</button><button disabled={shownPage>=totalPages} onClick={()=>setPage(shownPage+1)}>Berikutnya →</button></div></div></section>
      <footer><b>Dasar perhitungan</b><p>Durasi = selesai − mulai; jika waktu tidak lengkap, gunakan PICK HOUR / PACK HOUR yang tersedia. Nilai kosong tidak dianggap nol. Shift melewati tengah malam harus memiliki durasi eksplisit. Durasi belum dikurangi istirahat.</p><p>* Manpower total dihitung sebagai rata-rata picker + rata-rata packer pada nilai yang tersedia; keduanya dapat memiliki jumlah observasi berbeda. Belum ada metrik SKU/jam atau efisiensi (%) karena volume kerja dan standar target belum ditetapkan. Impor baru menggantikan data sebelumnya; data tidak tersimpan setelah refresh.</p></footer>
    </main>}
  </div>;
}

// Pure data functions: independent of React and Excel reader, so they can be tested.
export const normalize = v => String(v ?? '').trim().toUpperCase().replace(/[_\s]+/g, ' ');
const blank = v => v === null || v === undefined || String(v).trim() === '';
export function number(v) {
  if (blank(v)) return null;
  const n = Number(String(v).trim().replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
}
export function dateKey(v) {
  if (typeof v === 'number' && v > 0 && v < 100000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
  }
  if (v instanceof Date && !isNaN(v)) return `${v.getFullYear()}-${String(v.getMonth()+1).padStart(2,'0')}-${String(v.getDate()).padStart(2,'0')}`;
  const s = String(v ?? '').trim();
  let y,m,d, hit;
  if ((hit = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/))) [,y,m,d]=hit;
  else if ((hit = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/))) [,d,m,y]=hit;
  else return null;
  const dt = new Date(Date.UTC(+y,+m-1,+d));
  return dt.getUTCFullYear() === +y && dt.getUTCMonth() === +m-1 && dt.getUTCDate() === +d ? dt.toISOString().slice(0,10) : null;
}
// Numeric Excel times/durations are fractions of a day. Text uses HH:mm[:ss].
export function hours(v, duration = false) {
  if (blank(v)) return null;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? (duration ? v*24 : (v%1)*24) : null;
  const hit=String(v).trim().match(/^(\d{1,3}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/);
  if (!hit || +hit[2]>59 || +(hit[3]||0)>59 || (!duration && +hit[1]>23)) return null;
  return +hit[1]+(+hit[2])/60+(+(hit[3]||0))/3600;
}
export function elapsed(start,end) {
  if(start===null || end===null) return null;
  return end>=start ? end-start : null; // Overnight cannot be inferred from time-only records.
}
const aliases = {
  date:['DATE','TANGGAL'], sp:['START PICK','MULAI PICK'], ep:['END PICK','SELESAI PICK'],
  ph:['PICK HOUR','PICK HOURS'], sa:['START PACK','MULAI PACK'], ea:['END PACK','SELESAI PACK'],
  ah:['PACK HOUR','PACK HOURS'], mp:['MANPOWER PICKER','MANPOWER PICK'], ma:['MANPOWER PACKER','MANPOWER PACK']
};
export function parseSheets(sheets) {
  const rows=[], issues=[], skipped=[];
  for (const {name,grid} of sheets) {
    const hi=grid.findIndex(r => {
      const h=r.map(normalize);
      return aliases.date.some(a=>h.includes(a)) && [...aliases.sp,...aliases.ph,...aliases.sa,...aliases.ah].some(a=>h.includes(a));
    });
    if(hi<0) { skipped.push(name); continue; }
    const header=grid[hi].map(normalize), idx={};
    for(const [key, names] of Object.entries(aliases)) idx[key]=header.findIndex(h=>names.includes(h));
    // Monthly workbooks can contain employee-volume tables below the time table.
    // Stop at their header rather than reading volumes as hours/manpower.
    const rest=grid.slice(hi+1);
    const boundary=rest.findIndex(r=>/^(TARIKH\s*\/\s*NAMA|AVERAGE|TOTAL|DATE|TANGGAL)$/.test(normalize(r[idx.date])));
    if(boundary>=0) issues.push(`${name}: tabel lain setelah tabel waktu tidak digabungkan (misalnya volume per karyawan).`);
    (boundary>=0?rest.slice(0,boundary):rest).forEach((r,ri)=>{
      const line=hi+ri+2, get=k=>idx[k]<0?null:r[idx[k]], date=dateKey(get('date'));
      if(r.every(blank)) return;
      if(!date) { if(!blank(get('date'))) issues.push(`${name}, baris ${line}: tanggal tidak valid; baris dilewati.`); return; }
      const sp=hours(get('sp')), ep=hours(get('ep')), sa=hours(get('sa')), ea=hours(get('ea'));
      const pc=hours(get('ph'),true), ac=hours(get('ah'),true);
      const pcalc=elapsed(sp,ep), acalc=elapsed(sa,ea);
      const pick=pcalc ?? pc, pack=acalc ?? ac;
      const mp=number(get('mp')), ma=number(get('ma'));
      const flags=[];
      for(const k of ['sp','ep','sa','ea','ph','ah']) if(!blank(get(k)) && hours(get(k),['ph','ah'].includes(k))===null) flags.push(`format ${k} tidak valid`);
      for(const k of ['mp','ma']) if(!blank(get(k)) && number(get(k))===null) flags.push(`manpower ${k} tidak valid`);
      if(ep!==null && sp!==null && ep<sp || ea!==null && sa!==null && ea<sa) flags.push('jam selesai sebelum mulai: periksa tanggal/shift');
      if(pcalc!==null && pc!==null && Math.abs(pcalc-pc)>1/60) flags.push('PICK HOUR berbeda dari selisih waktu; gunakan selisih waktu');
      if(acalc!==null && ac!==null && Math.abs(acalc-ac)>1/60) flags.push('PACK HOUR berbeda dari selisih waktu; gunakan selisih waktu');
      if((pick!==null && pick>24)||(pack!==null && pack>24)) flags.push('durasi lebih dari 24 jam');
      const active=[sp,ep,sa,ea,pick,pack].some(x=>x!==null);
      const status=!active?'Belum ada data':pick!==null && pack!==null?'Lengkap':'Belum lengkap';
      if(flags.length) issues.push(`${name}, baris ${line}: ${flags.join('; ')}.`);
      rows.push({date,sp,ep,sa,ea,pick,pack,mp,ma,sheet:name,line,status,flags});
    });
  }
  rows.sort((a,b)=>a.date.localeCompare(b.date));
  const seen=new Set();
  for(const r of rows) { if(seen.has(r.date)) issues.push(`Tanggal ${r.date} muncul lebih dari sekali. Semua baris dipertahankan; periksa duplikasi sebelum memakai total.`); seen.add(r.date); }
  return {rows,issues,skipped};
}
export function summarize(rows) {
  const vals=k=>rows.map(r=>r[k]).filter(x=>x!==null);
  const avg=k=>{const a=vals(k);return a.length?a.reduce((s,x)=>s+x,0)/a.length:null;};
  return {days:new Set(rows.filter(r=>r.pick!==null||r.pack!==null).map(r=>r.date)).size,
    pick:avg('pick'),pack:avg('pack'),mp:avg('mp'),ma:avg('ma'),complete:rows.filter(r=>r.status==='Lengkap').length,
    pickCount:vals('pick').length,packCount:vals('pack').length};
}
export function clock(h) {
  if(h===null || h===undefined) return '—';
  const s=Math.round(h*3600);return `${String(Math.floor(s/3600)).padStart(2,'0')}:${String(Math.floor(s/60)%60).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
}
export const decimal=v=>v===null?'—':v.toLocaleString('id-ID',{maximumFractionDigits:2});
export function demoSheets() {
  const grid=[['DATE','START PICK','END PICK','PICK HOUR','START PACK','END PACK','PACK HOUR','MANPOWER PICKER','MANPOWER PACKER']];
  for(let d=1;d<=22;d++) if(d%7!==4) grid.push([`2026-10-${String(d).padStart(2,'0')}`,'08:30:00',`${13+d%4}:30:00`,null,'08:45:00',`${14+d%3}:45:00`,null,6+d%4,2]);
  return [{name:'DEMO SINTETIS',grid}];
}

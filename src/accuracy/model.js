export const normalizeName = value => String(value ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
export const NON_INDIVIDUAL = new Set(['', 'FILING', 'OUTBOUND', 'WLD1']);
export const DEFAULT_TYPES = ['Short Delivery', 'Extra Delivery', 'Tidak Ada di DO', 'Tertukar Fisik', 'Salah kirim barang'];
export function measure(errors, total) {
  if (total === '' || total === null || total === undefined) return {accuracy:null, errorRate:null, state:'missing'};
  const n = Number(total);
  if (!Number.isSafeInteger(n) || n <= 0 || errors > n) return {accuracy:null, errorRate:null, state:'invalid'};
  return {accuracy:100 * (1-errors/n), errorRate:100*errors/n, state:'ready'};
}
export function eligibleRows(rows, types, includeStock, excluded=[]) {
  const omitted = new Set(excluded);
  return rows.filter(r=>types.includes(r.type) && (includeStock || !/STOCK DI GUDANG HABIS/i.test(r.status)) && !omitted.has(r.id));
}
export function individualStats(rows, totals, roster=[]) {
  const names=[...new Set([...roster, ...rows.map(r=>r.person), ...Object.keys(totals)].map(normalizeName))].filter(n=>!NON_INDIVIDUAL.has(n)).sort();
  return names.map(name=>{
    const errors=rows.filter(r=>r.person===name).length;
    const total=totals[name]??'';
    return {name,errors,total,...measure(errors,total)};
  });
}
export function aggregate(stats) {
  if (!stats.length || stats.some(s=>s.state!=='ready')) return {accuracy:null,errorRate:null,total:null,errors:stats.reduce((n,s)=>n+s.errors,0)};
  const errors=stats.reduce((n,s)=>n+s.errors,0), total=stats.reduce((n,s)=>n+Number(s.total),0);
  return {errors,total,...measure(errors,total)};
}

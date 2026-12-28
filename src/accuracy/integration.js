import {dateKey} from '../data.js';
import {DEFAULT_TYPES, measure, normalizeName} from './model.js';

export {DEFAULT_TYPES};
export const EXCLUDED_ATTRIBUTIONS = new Set(['', 'FILING', 'OUTBOUND']);
export const IGNORE_MAPPING = '__NON_PICKER__';

function header(value) {
  return normalizeName(value).replace(/[_\r\n]+/g, ' ').replace(/\s+/g, ' ');
}

export function parseDiscrepancy(grid, month, through, date1904 = false) {
  const aliases = {
    date: ['DATE OF COMPLAIN', 'DATE OF COMPLAINT', 'TANGGAL', 'DATE', 'TANGGAL KOMPLAIN'],
    type: ['DISCREPANCY', 'JENIS DISCREPANCY'],
    person: ['ERROR BY', 'PICKER', 'NAMA PICKER'],
    sku: ['ITEM CODE', 'SKU', 'KODE ITEM'],
    code: ['CODE COMPLAIN', 'CODE COMPLAINT'],
    outlet: ['OUTLET CODE', 'KODE OUTLET'],
    order: ['NO DO', 'NO. DO', 'DO'],
    status: ['STATUS AWAL', 'STATUS'],
  };
  const index = grid.findIndex(row => {
    const cells = row.map(header);
    return ['date', 'type', 'person'].every(key => aliases[key].some(name => cells.includes(name)));
  });
  if (index < 0) return {rows: [], issues: ['Header tanggal, DISCREPANCY, dan Error By belum ditemukan pada sheet ini.'], duplicates: []};
  const titles = grid[index].map(header);
  const columns = Object.fromEntries(Object.entries(aliases).map(([key, values]) => [key, titles.findIndex(title => values.includes(title))]));
  const rows = [];
  const issues = [];
  const duplicates = [];
  const seen = new Set();
  grid.slice(index + 1).forEach((row, offset) => {
    const read = key => columns[key] < 0 ? '' : row[columns[key]];
    if ([read('date'), read('type'), read('person')].every(value => value === null || value === undefined || String(value).trim() === '')) return;
    const line = index + offset + 2;
    let rawDate = read('date');
    if (date1904 && typeof rawDate === 'number') rawDate += 1462;
    const date = dateKey(rawDate);
    if (!date) {
      issues.push(`Baris ${line}: tanggal komplain tidak valid.`);
      return;
    }
    if (!date.startsWith(month) || date > through) return;
    const type = String(read('type') ?? '').trim();
    if (!type) {
      issues.push(`Baris ${line}: jenis discrepancy kosong.`);
      return;
    }
    const record = {
      id: line, date, type, person: normalizeName(read('person')),
      sku: String(read('sku') ?? '').trim(), code: String(read('code') ?? '').trim(),
      order: String(read('order') ?? '').trim(), outlet: String(read('outlet') ?? '').trim(),
      status: String(read('status') ?? '').trim(),
    };
    const signature = JSON.stringify([record.date, record.code, record.order, record.outlet, record.sku, record.type, record.person]);
    if (record.sku && (record.code || record.order)) {
      if (seen.has(signature)) duplicates.push(record.id);
      seen.add(signature);
    }
    rows.push(record);
  });
  return {rows, issues, duplicates};
}

export function suggestedSheet(names, month) {
  const months = [
    ['JANUARI', 'JANUARY'], ['FEBRUARI', 'FEBRUARY'], ['MARET', 'MARCH'], ['APRIL'],
    ['MEI', 'MAY'], ['JUNI', 'JUNE'], ['JULI', 'JULY'], ['AGUSTUS', 'AUGUST'],
    ['SEPTEMBER'], ['OKTOBER', 'OCTOBER'], ['NOVEMBER'], ['DESEMBER', 'DECEMBER'],
  ];
  const [year, number] = month.split('-');
  const matches = names.filter(name => {
    const text = normalizeName(name);
    const years = text.match(/20\d{2}/g);
    return months[Number(number) - 1]?.some(word => text.includes(word)) && (!years || years.includes(year));
  });
  return matches.length === 1 ? matches[0] : names.length === 1 ? names[0] : '';
}

export function summarizeAccuracy({pickers, complaints, mappings, types, excluded, canCalculate}) {
  const selected = complaints.filter(row => types.includes(row.type) && !/STOCK DI GUDANG HABIS/i.test(row.status) && !excluded.includes(row.id));
  const names = new Set(pickers.map(picker => picker.name));
  const errors = new Map();
  const unresolved = new Map();
  let ignored = 0;
  for (const row of selected) {
    if (EXCLUDED_ATTRIBUTIONS.has(row.person)) {
      ignored++;
      continue;
    }
    const mapped = Object.hasOwn(mappings, row.person) ? mappings[row.person] : names.has(row.person) ? row.person : '';
    if (mapped === IGNORE_MAPPING) {
      ignored++;
      continue;
    }
    if (!mapped || !names.has(mapped)) {
      unresolved.set(row.person, (unresolved.get(row.person) || 0) + 1);
      continue;
    }
    errors.set(mapped, (errors.get(mapped) || 0) + 1);
  }
  const stats = pickers.map(picker => {
    const discrepancy = errors.get(picker.name) || 0;
    const rates = canCalculate && unresolved.size === 0 ? measure(discrepancy, picker.sku) : {accuracy: null, errorRate: null, state: 'missing'};
    return {...picker, errors: discrepancy, ...rates};
  });
  const totalSku = stats.reduce((sum, row) => sum + row.sku, 0);
  const totalErrors = stats.reduce((sum, row) => sum + row.errors, 0);
  const valid = canCalculate && unresolved.size === 0 && stats.every(row => row.errors <= row.sku);
  const overall = {
    errors: totalErrors, sku: totalSku,
    ...(valid ? measure(totalErrors, totalSku) : {accuracy: null, errorRate: null, state: 'missing'}),
  };
  return {stats, overall, unresolved: [...unresolved].map(([name, count]) => ({name, count})), ignored, selected};
}

export function downloadCSV(filename, rows) {
  const quote = value => {
    let text = String(value ?? '');
    if (/^[=+@\-\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const content = '\ufeff' + rows.map(row => row.map(quote).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([content], {type: 'text/csv;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function periodEnd(month, today) {
  const [year, number] = month.split('-').map(Number);
  const last = `${month}-${new Date(Date.UTC(year, number, 0)).getUTCDate()}`;
  return last < today ? last : today;
}

export function todayJakarta() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const date = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${date.year}-${date.month}-${date.day}`;
}

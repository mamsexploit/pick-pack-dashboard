const cleanName = value => String(value ?? '').trim().replace(/\s+/g, ' ');
const number = value => {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Angka report harian WMS tidak valid.');
  return value;
};

export const draftKey = date => `warehouse-daily-report-v1:${date}`;
export const emptyDraft = () => ({labels: {}, packing: '', pending: '', obstacles: ''});

export function readDraft(date, storage) {
  const draft = emptyDraft();
  const raw = storage.getItem(draftKey(date));
  if (!raw) return draft;
  const parsed = JSON.parse(raw);
  for (const key of ['packing', 'pending', 'obstacles']) {
    if (typeof parsed?.[key] === 'string') draft[key] = parsed[key].slice(0, 12000);
  }
  if (parsed?.labels && typeof parsed.labels === 'object' && !Array.isArray(parsed.labels)) {
    draft.labels = Object.fromEntries(Object.entries(parsed.labels)
      .filter(([, label]) => typeof label === 'string')
      .map(([name, label]) => [name, cleanName(label).slice(0, 120)]));
  }
  return draft;
}

export function validateDailyReport(result, date) {
  if (result?.date !== date || !['ok', 'empty'].includes(result.status) || !Array.isArray(result.pickers)) {
    throw new Error('Tanggal atau struktur report harian dari backend belum sesuai.');
  }
  const names = new Set();
  const pickers = result.pickers.map(row => {
    const name = cleanName(row.name);
    const key = name.toUpperCase();
    if (!name || names.has(key)) throw new Error('Akun WMS kosong atau duplikat pada report harian.');
    names.add(key);
    return {name, containers: number(row.containers), sku: number(row.sku), quantity: number(row.quantity)};
  });
  if ((result.status === 'empty') !== (pickers.length === 0)) {
    throw new Error('Status report harian tidak sesuai dengan daftar akun.');
  }
  return {...result, pickers};
}

// PO/container pada respons WMS digunakan sebagai Fcode sesuai format laporan.
export function dailySummary(pickers) {
  const active = pickers.filter(row => row.containers > 0 || row.sku > 0 || row.quantity > 0)
    .sort((a, b) => b.sku - a.sku || b.quantity - a.quantity || a.name.localeCompare(b.name));
  const totals = active.reduce((sum, row) => ({
    fcode: sum.fcode + row.containers, sku: sum.sku + row.sku, quantity: sum.quantity + row.quantity,
  }), {fcode: 0, sku: 0, quantity: 0});
  if (!Object.values(totals).every(Number.isSafeInteger)) throw new Error('Total report melewati batas angka yang didukung.');
  return {active, ...totals, pickerCount: active.length};
}

export const displayName = (name, labels) => cleanName(Object.hasOwn(labels, name) ? labels[name] : '') || name;
export const reportDate = date => date.split('-').reverse().join('/');

function bulletLines(text) {
  const lines = String(text || '').split(/\r?\n/).map(line => line.trim().replace(/^[-•]\s*/, '')).filter(Boolean);
  return lines.length ? lines.map(line => `- ${line}`).join('\n') : '-';
}

export function whatsappMessage(date, summary, draft) {
  const progress = summary.active.map(row => `${displayName(row.name, draft.labels)}\n- Fcode : ${row.containers}\n- SKU : ${row.sku}\n- QTY : ${row.quantity}`).join('\n\n');
  return `📌Report Dashboard Picking\nTanggal ${reportDate(date)}\n\n📊 Summary Picking Hari ini\nTotal Picker : ${summary.pickerCount} Picker\nTotal Fcode : ${summary.fcode}\nTotal SKU : ${summary.sku}\nTotal Quantity : ${summary.quantity}\n\n📦 Progres Picking\n${progress || '- Tidak ada akun aktif picking.'}\n\nFilling / Packing\n${bulletLines(draft.packing)}\n\n⚠️ Pending Picking\n${bulletLines(draft.pending)}\n⚠️ Kendala Operasional\n${bulletLines(draft.obstacles)}`;
}

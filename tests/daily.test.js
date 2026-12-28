import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPickingService, createServer, validatePickingDate} from '../server.mjs';
import {dailySummary, draftKey, emptyDraft, readDraft, validateDailyReport, whatsappMessage} from '../src/daily/report.js';

const now = () => new Date('2026-12-28T04:00:00Z');
const date = '2026-12-26';
const payload = sku => ({success: true, entity: {totalSku: String(sku), packersList: [{name: 'WAREHOUSE 1', po: '3', sku: String(sku), qty: '50'}]}});
const response = value => new Response(JSON.stringify(value), {headers: {'content-type': 'application/json'}});

test('daily request fetches only the selected date and shares its cache with monthly accuracy', async () => {
  const dates = [];
  let sku = 30;
  const service = createPickingService({cookie: 'TEST_ONLY', now, delayMs: 0, fetchImpl: async (_url, options) => {
    dates.push(JSON.parse(options.body).entity[0].transDate);
    return response(payload(sku));
  }});
  assert.equal((await service.daily(date)).pickers[0].sku, 30);
  assert.deepEqual(dates, [date]);
  await service.daily(date);
  assert.deepEqual(dates, [date]);
  await service('2026-12', date);
  assert.equal(dates.length, 26);
  assert.equal(dates.filter(value => value === date).length, 1);
  sku = 35;
  assert.equal((await service.daily(date, true)).pickers[0].sku, 35);
  assert.equal((await service.daily(date)).pickers[0].sku, 35);
  assert.equal(dates.length, 27);
});

test('daily and monthly service share the session-limit pause', async () => {
  let calls = 0;
  const service = createPickingService({cookie: 'TEST_ONLY', now, delayMs: 0, fetchImpl: async () => {calls++; return new Response('', {status: 509});}});
  const report = await service.daily(date);
  assert.equal(report.status, 'error');
  assert.equal(report.syncPaused, true);
  await service('2026-12', '2026-12-02', true);
  await service.daily(date, true);
  assert.equal(calls, 1);
});

test('missing WMS response is an error while an empty daily list is a valid zero report', async () => {
  const unavailable = createPickingService({cookie: 'TEST_ONLY', now, delayMs: 0, fetchImpl: async () => new Response('', {status: 500})});
  assert.equal((await unavailable.daily(date)).status, 'error');
  const empty = createPickingService({cookie: 'TEST_ONLY', now, delayMs: 0, fetchImpl: async () => response({success: true, entity: {totalSku: '0', packersList: []}})});
  const report = await empty.daily(date);
  assert.equal(report.status, 'empty');
  assert.equal(dailySummary(validateDailyReport(report, date).pickers).pickerCount, 0);
});

test('daily date validation rejects nonexistent dates and future days', async () => {
  for (const invalid of ['2026-02-29', '2026-12-00', '2026-12-99', '2026-12-29', '2026-1-01', '']) {
    assert.throws(() => validatePickingDate(invalid, '2026-12-28'));
  }
  assert.equal(validatePickingDate('2024-02-29', '2026-12-28'), '2024-02-29');
});

test('summary excludes zero-activity accounts and preserves quantity activity without SKU', () => {
  const summary = dailySummary([
    {name: 'ZERO', containers: 0, sku: 0, quantity: 0},
    {name: 'ACCOUNT A', containers: 1, sku: 5, quantity: 10},
    {name: 'ACCOUNT B', containers: 2, sku: 20, quantity: 25},
    {name: 'ACCOUNT C', containers: 0, sku: 0, quantity: 3},
  ]);
  assert.deepEqual(summary.active.map(row => row.name), ['ACCOUNT B', 'ACCOUNT A', 'ACCOUNT C']);
  assert.deepEqual([summary.pickerCount, summary.fcode, summary.sku, summary.quantity], [3, 3, 25, 38]);
});

test('WhatsApp report uses computed totals, daily account labels and manual multiline notes', () => {
  const source = [
    {name: 'WAREHOUSE 1', containers: 74, sku: 1282, quantity: 2311},
    {name: 'RE VY', containers: 16, sku: 18, quantity: 18},
  ];
  const draft = {labels: {'WAREHOUSE 1': 'Warehouse 1 - Adit'}, packing: 'Tamam\n- Roy\n\n• Awal', pending: '', obstacles: 'Scanner bermasalah'};
  const message = whatsappMessage(date, dailySummary(source), draft);
  assert.match(message, /^📌Report Dashboard Picking\nTanggal 26\/12\/2026/);
  assert.match(message, /Total Picker : 2 Picker\nTotal Fcode : 90\nTotal SKU : 1300\nTotal Quantity : 2329/);
  assert.match(message, /Warehouse 1 - Adit\n- Fcode : 74\n- SKU : 1282\n- QTY : 2311/);
  assert.match(message, /Filling \/ Packing\n- Tamam\n- Roy\n- Awal/);
  assert.match(message, /⚠️ Pending Picking\n-\n⚠️ Kendala Operasional\n- Scanner bermasalah$/);
  assert.equal(source[0].name, 'WAREHOUSE 1');
});

test('per-day notes stay separate and invalid response dates or numeric values are rejected', () => {
  const storage = new Map([[draftKey(date), JSON.stringify({labels: {'WAREHOUSE 1': 'Adit'}, packing: 'Tamam'})]]);
  assert.equal(readDraft(date, {getItem: key => storage.get(key)}).packing, 'Tamam');
  assert.deepEqual(readDraft('2026-12-25', {getItem: key => storage.get(key)}), emptyDraft());
  const base = {date, status: 'ok', pickers: [{name: 'A', containers: 2, sku: 30, quantity: 50}]};
  assert.throws(() => validateDailyReport(base, '2026-12-25'));
  assert.throws(() => validateDailyReport({...base, pickers: [{...base.pickers[0], sku: null}]}, date));
  assert.throws(() => validateDailyReport({...base, pickers: [base.pickers[0], {...base.pickers[0], name: 'a'}]}, date));
  assert.throws(() => validateDailyReport({...base, status: 'empty'}, date));
});

test('HTTP daily endpoint serves one date, validates requests and keeps WMS errors explicit', async () => {
  const service = createPickingService({cookie: 'TEST_ONLY', now, delayMs: 0, fetchImpl: async () => response(payload(30))});
  const server = createServer({service});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const result = await fetch(`${base}/api/picking-daily?date=${date}`);
    assert.equal(result.status, 200);
    assert.equal((await result.json()).date, date);
    assert.equal((await fetch(`${base}/api/picking-daily?date=2026-02-30`)).status, 400);
    assert.equal((await fetch(`${base}/api/picking-daily?date=${date}`, {method: 'POST'})).status, 405);
    assert.equal((await fetch(`${base}/.env`)).status, 404);
  } finally {await new Promise(resolve => server.close(resolve));}
});

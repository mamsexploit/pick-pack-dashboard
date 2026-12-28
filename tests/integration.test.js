import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPickingService, decodePicking, reportDates} from '../server.mjs';
import {parseDiscrepancy, summarizeAccuracy, suggestedSheet, IGNORE_MAPPING} from '../src/accuracy/integration.js';

const titles = ['CODE COMPLAIN', 'DATE OF COMPLAIN', 'OUTLET CODE', 'OUTLET NAME', 'DISCREPANCY', 'ITEM CODE', 'ITEM DESCRIPTION', 'QTY', 'LANE', 'NO DO', 'STATUS AWAL', 'Error By'];
const record = (date, name = 'TAMAM', type = 'Short Delivery', status = 'SETTLED') => ['F1', date, '001', 'Outlet', type, 'SKU001', 'Item', 15, 1, 'DO1', status, name];
const payload = (sku = '100') => ({success: true, entity: {totalSku: sku, packersList: [{name: 'MUHAMMAD BADRU TAMAM', po: '2', sku, qty: '150'}]}});
const response = value => new Response(JSON.stringify(value), {headers: {'content-type': 'application/json'}});
const now = () => new Date('2026-12-28T04:00:00Z');

test('monthly range respects end date, leap year and Jakarta day boundary', () => {
  assert.equal(reportDates('2024-02', '', '2026-12-28').length, 29);
  assert.equal(reportDates('2026-12', '', '2026-12-28').length, 28);
  assert.throws(() => reportDates('2026-10', '2026-11-01', '2026-12-28'));
  assert.throws(() => reportDates('2027-01', '', '2026-12-28'));
});

test('complaint parser selects the exact period, ignores quantity and detects possible duplicates', () => {
  const result = parseDiscrepancy([titles, record('2026-10-30'), record('2026-10-31'), record('2026-10-31'), record('2026-11-01')], '2026-10', '2026-10-31');
  assert.equal(result.rows.length, 3);
  assert.equal(result.duplicates.length, 1);
  assert.equal(result.rows[0].person, 'TAMAM');
  assert.equal(parseDiscrepancy([titles, record('2026-10-31')], '2026-10', '2026-10-30').rows.length, 0);
  assert.equal(parseDiscrepancy([titles, record('2026-02-30')], '2026-10', '2026-10-31').issues.length, 1);
  assert.equal(suggestedSheet(['OKTOBER 2025', 'OKTOBER 2026', 'NOVEMBER 2026'], '2026-10'), 'OKTOBER 2026');
});

test('WMS decoder rejects absent values, duplicate accounts and unreconciled totals', () => {
  assert.equal(decodePicking(payload())[0].sku, 100);
  assert.throws(() => decodePicking(payload('')));
  const duplicate = payload();
  duplicate.entity.packersList.push(duplicate.entity.packersList[0]);
  assert.throws(() => decodePicking(duplicate));
  const mismatch = payload();
  mismatch.entity.totalSku = '99';
  assert.throws(() => decodePicking(mismatch));
});

test('monthly service caches daily values and refreshing replaces, rather than adds, a snapshot', async () => {
  let calls = 0;
  const service = createPickingService({now, cookie: 'test-session', delayMs: 0, fetchImpl: async () => {calls++; return response(payload(String(calls <= 2 ? 100 : 110)));}});
  const first = await service('2026-10', '2026-10-02');
  assert.equal(first.pickers[0].sku, 200);
  assert.equal((await service('2026-10', '2026-10-02')).pickers[0].sku, 200);
  assert.equal(calls, 2);
  assert.equal((await service('2026-10', '2026-10-02', true)).pickers[0].sku, 220);
  assert.equal(calls, 4);
});

test('concurrent requests share the same daily fetch', async () => {
  let calls = 0;
  const service = createPickingService({now, cookie: 'test-session', delayMs: 0, fetchImpl: async () => {
    calls++;
    await new Promise(resolve => setTimeout(resolve, 10));
    return response(payload());
  }});
  await Promise.all([service('2026-10', '2026-10-02'), service('2026-10', '2026-10-02')]);
  assert.equal(calls, 2);
});

test('failed reports and login failures remain explicit and never become a zero-volume day', async () => {
  let calls = 0;
  const service = createPickingService({now, cookie: 'test-session', delayMs: 0, fetchImpl: async () => {calls++; return new Response('', {status: 401});}});
  const result = await service('2026-10', '2026-10-03');
  assert.equal(calls, 1);
  assert.ok(result.days.every(day => day.status === 'error'));
  assert.deepEqual(result.pickers, []);
});

test('HTTP 509 pauses upstream calls across later reports and forced refreshes', async () => {
  let calls = 0;
  const service = createPickingService({now, cookie: 'test-session', delayMs: 0, fetchImpl: async () => {
    calls++;
    return new Response(JSON.stringify({message: 'Maximum number of session exceeded'}), {status: 509, headers: {'content-type': 'application/json'}});
  }});
  const first = await service('2026-10', '2026-10-31');
  assert.equal(first.syncPaused, true);
  assert.ok(first.days.every(day => day.status === 'error'));
  assert.match(first.days[0].message, /509/);
  await service('2026-11', '2026-11-01', true);
  await service('2026-10', '2026-10-31');
  assert.equal(calls, 1);
});

test('a quota message in HTTP 200 also pauses further WMS requests', async () => {
  let calls = 0;
  const service = createPickingService({now, cookie: 'test-session', delayMs: 0, fetchImpl: async () => {
    calls++;
    return response({message: 'Maximum number of session exceeded'});
  }});
  const result = await service('2026-10', '2026-10-02');
  assert.equal(result.syncPaused, true);
  assert.equal(result.days[0].status, 'error');
  await service('2026-10', '2026-10-02', true);
  assert.equal(calls, 1);
});

test('accuracy requires coverage and explicit mapping, while zero complaints can yield 100 percent after confirmation', () => {
  const complaints = parseDiscrepancy([titles, record('2026-10-31')], '2026-10', '2026-10-31').rows;
  const input = {pickers: [{name: 'MUHAMMAD BADRU TAMAM', sku: 1000}], complaints, mappings: {}, types: ['Short Delivery'], excluded: [], canCalculate: true};
  assert.equal(summarizeAccuracy(input).overall.accuracy, null);
  input.mappings = {TAMAM: 'MUHAMMAD BADRU TAMAM'};
  assert.equal(summarizeAccuracy(input).overall.accuracy, 99.9);
  assert.equal(summarizeAccuracy({...input, canCalculate: false}).overall.accuracy, null);
  assert.equal(summarizeAccuracy({...input, complaints: []}).overall.accuracy, 100);
  assert.equal(summarizeAccuracy({...input, mappings: {TAMAM: IGNORE_MAPPING}}).ignored, 1);
});

test('stock shortages and non-picker attributions do not enter individual discrepancy counts', () => {
  const complaints = parseDiscrepancy([titles, record('2026-10-31'), record('2026-10-31', 'TAMAM', 'Short Delivery', 'STOCK DI GUDANG HABIS'), record('2026-10-31', 'OUTBOUND')], '2026-10', '2026-10-31').rows;
  const result = summarizeAccuracy({pickers: [{name: 'MUHAMMAD BADRU TAMAM', sku: 1000}], complaints, mappings: {TAMAM: 'MUHAMMAD BADRU TAMAM'}, types: ['Short Delivery'], excluded: [], canCalculate: true});
  assert.equal(result.overall.errors, 1);
  assert.equal(result.ignored, 1);
});

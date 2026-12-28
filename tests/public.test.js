import {test} from 'node:test';
import assert from 'node:assert/strict';
import {accessOptions} from '../server-access.mjs';
import {createServer} from '../server.mjs';
import {mkdtemp, writeFile, readFile, copyFile, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const KEY = 'test-only-access-key-123456789012345678901234567890';
const ORIGIN = 'https://test-user.github.io';
const publicAccess = accessOptions({DASHBOARD_ACCESS_KEY: KEY, ALLOWED_ORIGINS: ORIGIN}, true);

async function withServer(fn) {
  let calls = 0;
  const service = async () => {calls++; return {pickers: [], days: []};};
  service.daily = async date => {calls++;return {date, status: 'empty', pickers: []};};
  const server = createServer({service, access: publicAccess});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {await fn(`http://127.0.0.1:${server.address().port}`, () => calls);}
  finally {await new Promise(resolve => server.close(resolve));}
}

test('public startup requires a strong access key and exact HTTPS origins', () => {
  for (const env of [
    {}, {DASHBOARD_ACCESS_KEY: 'short', ALLOWED_ORIGINS: ORIGIN},
    {DASHBOARD_ACCESS_KEY: KEY}, {DASHBOARD_ACCESS_KEY: KEY, ALLOWED_ORIGINS: '*'},
    {DASHBOARD_ACCESS_KEY: KEY, ALLOWED_ORIGINS: ORIGIN + '/repo/'},
    {DASHBOARD_ACCESS_KEY: KEY, ALLOWED_ORIGINS: 'http://example.com'},
  ]) assert.throws(() => accessOptions(env, true));
  assert.equal(publicAccess.key, KEY);
});

test('CORS preflight permits only the configured origin, GET, and dashboard header', async () => {
  await withServer(async (base, calls) => {
    const options = {method: 'OPTIONS', headers: {Origin: ORIGIN, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-dashboard-key'}};
    const allowed = await fetch(base + '/api/picking-daily?date=2026-12-26', options);
    assert.equal(allowed.status, 204);
    assert.equal(allowed.headers.get('access-control-allow-origin'), ORIGIN);
    assert.equal(allowed.headers.get('access-control-allow-credentials'), null);
    const denied = await fetch(base + '/api/health', {...options, headers: {...options.headers, Origin: 'https://other.github.io'}});
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
    assert.equal((await fetch(base + '/api/health', {...options, headers: {...options.headers, 'Access-Control-Request-Method': 'POST'}})).status, 403);
    assert.equal(calls(), 0);
  });
});

test('public API rejects missing and incorrect keys before it contacts WMS', async () => {
  await withServer(async (base, calls) => {
    for (const key of ['', 'incorrect']) {
      const result = await fetch(base + '/api/picking-daily?date=2026-12-26', {headers: {Origin: ORIGIN, 'X-Dashboard-Key': key}});
      assert.equal(result.status, 401);
      assert.equal((await result.text()).includes(KEY), false);
    }
    assert.equal(calls(), 0);
    const result = await fetch(base + '/api/picking-daily?date=2026-12-26', {headers: {Origin: ORIGIN, 'X-Dashboard-Key': KEY}});
    assert.equal(result.status, 200);
    assert.equal(calls(), 1);
    assert.equal(result.headers.get('access-control-allow-origin'), ORIGIN);
    assert.equal(result.headers.get('cache-control'), 'no-store');
  });
});

test('even a valid key cannot grant CORS to an unapproved origin or expose static server files', async () => {
  await withServer(async (base, calls) => {
    assert.equal((await fetch(base + '/api/health', {headers: {Origin: 'https://evil.example', 'X-Dashboard-Key': KEY}})).status, 403);
    const result = await fetch(base + '/api/health', {headers: {'X-Dashboard-Key': KEY}});
    assert.deepEqual(await result.json(), {ok: true, authenticationRequired: true, publicMode: true});
    for (const file of ['/.env', '/server.mjs', '/src/accuracy/october.json', '/']) assert.equal((await fetch(base + file)).status, 404);
    assert.equal(calls(), 0);
  });
});

test('repeated access failures are throttled without locking out a correct access key', async () => {
  await withServer(async base => {
    for (let index = 0; index < 20; index++) assert.equal((await fetch(base + '/api/health')).status, 401);
    assert.equal((await fetch(base + '/api/health')).status, 429);
    assert.equal((await fetch(base + '/api/health', {headers: {'X-Dashboard-Key': KEY}})).status, 200);
  });
});

test('setup helper keeps the WMS Cookie local and preserves the access key on repeated setup', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'dashboard-setup-'));
  try {
    await mkdir(path.join(directory, 'scripts'));
    await copyFile(new URL('../scripts/setup-public.mjs', import.meta.url), path.join(directory, 'scripts/setup-public.mjs'));
    const original = 'WMS_COOKIE="TEST_ONLY_COOKIE"\nPORT=3001\n';
    await writeFile(path.join(directory, '.env'), original);
    async function run() {
      const child = spawn(process.execPath, [path.join(directory, 'scripts/setup-public.mjs')], {stdio: ['pipe', 'pipe', 'pipe']});
      child.stdout.resume();child.stderr.resume();
      child.stdin.end(ORIGIN + '/picking/\n');
      assert.equal(await new Promise(resolve => child.on('close', resolve)), 0);
    }
    await run();
    const first = await readFile(path.join(directory, '.env'), 'utf8');
    assert.match(first, /WMS_COOKIE="TEST_ONLY_COOKIE"/);
    assert.match(first, /ALLOWED_ORIGINS="https:\/\/test-user.github.io"/);
    const key = first.match(/DASHBOARD_ACCESS_KEY="([a-f0-9]{64})"/)[1];
    assert.equal((await readFile(path.join(directory, '.env.backup'), 'utf8')), original);
    await run();
    assert.ok((await readFile(path.join(directory, '.env'), 'utf8')).includes(key));
  } finally {await rm(directory, {recursive: true, force: true});}
});

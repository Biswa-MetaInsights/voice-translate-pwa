import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createIntegrationService } from '../service.js';
import { openStore } from '../store.js';

const token = 'a'.repeat(43);
const otherToken = 'b'.repeat(43);
const job = { connector: 'mock', operation: 'send', payload: { a: 1, b: 2 } };

async function setup(t, overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'integration-'));
  const path = join(dir, 'jobs.sqlite');
  const stores = [];
  const open = () => {
    const store = openStore(path, { maxPendingPerTenant: 2 });
    stores.push(store);
    return store;
  };
  const servers = [];
  t.after(async () => {
    await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
    for (const store of stores) store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let now = 100;
  const adapter = { validate: value => value !== null && typeof value === 'object',
    deliver: async () => 'delivered', ...overrides };
  const connector = new Map([['send', adapter]]);
  const tenants = [
    { id: 'first', token, connectors: { mock: connector, 'another-vendor': new Map([
      ['send', { ...adapter, deliver: async () => 'rejected' }]
    ]) } },
    { id: 'second', token: otherToken, connectors: {} }
  ];
  const start = () => {
    const store = open();
    const service = createIntegrationService({ store, tenants, clock: () => now,
      timeoutMs: 30, retryMs: 10 });
    servers.push(service.server);
    return { ...service, store };
  };
  const service = start();
  service.server.listen(0, '127.0.0.1');
  await once(service.server, 'listening');
  const url = 'http://127.0.0.1:' + service.server.address().port;
  const request = async ({ tenant = 'first', credential = token, key = 'request-1', body = job,
    id, raw, type = 'application/json' } = {}) => {
    const response = await fetch(url + '/v1/tenants/' + tenant + '/jobs' + (id ? '/' + id : ''), {
      method: id ? 'GET' : 'POST',
      headers: { authorization: 'Bearer ' + credential, 'content-type': type, 'idempotency-key': key },
      body: id ? undefined : raw ?? JSON.stringify(body)
    });
    return [response.status, await response.json()];
  };
  return { ...service, start, request, advance: amount => { now += amount; } };
}

test('simultaneous duplicate requests and concurrent workers result in one delivery', async t => {
  const calls = [];
  const app = await setup(t, { deliver: async input => { calls.push(input); return 'delivered'; } });
  const worker = app.start();
  const responses = await Promise.all(Array.from({ length: 10 }, () => app.request()));
  const [status, { id }] = responses[0];
  assert.equal(status, 202);
  assert.ok(responses.every(([code, value]) => code === 202 && value.id === id));
  assert.deepEqual(await Promise.all([app.runNext(), worker.runNext()]), [true, false]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].idempotencyKey, id);
  assert.deepEqual(await app.request({ id }), [200, { id, status: 'delivered', attempts: 1 }]);
  assert.equal(app.store.get('first', id).payload, null);
  const duplicate = await app.request({ body: { ...job, payload: { b: 2, a: 1 } } });
  assert.equal(duplicate[1].id, id);
  assert.equal((await app.request({ body: { ...job, payload: { a: 2 } } }))[0], 409);
});

test('second adapter uses same API and terminal rejection does not retry', async t => {
  const app = await setup(t);
  const [, { id }] = await app.request({ body: { ...job, connector: 'another-vendor' } });
  await app.runNext();
  assert.equal((await app.request({ id }))[1].status, 'failed');
  assert.equal(await app.runNext(), false);
});

test('invalid input, disabled connector, and tenant boundaries fail closed', async t => {
  const app = await setup(t);
  const [, { id }] = await app.request();
  assert.equal((await app.request({ tenant: 'second', id }))[0], 401);
  assert.equal((await app.request({ tenant: 'second', credential: otherToken, id }))[0], 404);
  assert.equal((await app.request({ tenant: 'second', credential: otherToken }))[0], 404);
  assert.equal((await app.request({ key: '' }))[0], 400);
  assert.equal((await app.request({ raw: '{' }))[0], 400);
  assert.equal((await app.request({ body: { ...job, payload: null } }))[0], 422);
  assert.equal((await app.request({ body: { ...job, connector: 'constructor' } }))[0], 404);
  assert.equal((await app.request({ type: 'text/plain' }))[0], 415);
  assert.equal((await app.request({ raw: ' '.repeat(65537) }))[0], 413);
  const deeplyNested = '{"connector":"mock","operation":"send","payload":' + '['.repeat(21) + '0' + ']'.repeat(21) + '}';
  assert.equal((await app.request({ raw: deeplyNested }))[0], 422);
});

test('transient failures back off, stop after three attempts and reuse the delivery key', async t => {
  const keys = [];
  const app = await setup(t, { deliver: async ({ idempotencyKey }) => {
    keys.push(idempotencyKey);
    return 'retry';
  } });
  const [, { id }] = await app.request();
  assert.ok(await app.runNext());
  assert.equal(await app.runNext(), false);
  app.advance(10);
  assert.ok(await app.runNext());
  app.advance(19);
  assert.equal(await app.runNext(), false);
  app.advance(1);
  assert.ok(await app.runNext());
  assert.deepEqual(keys, [id, id, id]);
  assert.deepEqual(await app.request({ id }), [200, { id, status: 'failed', attempts: 3 }]);
});

test('unexpected errors and hung vendor calls require review unless replay is guaranteed', async t => {
  let calls = 0;
  const app = await setup(t, { deliver: async () => {
    calls += 1;
    if (calls === 1) return new Promise(() => {});
    throw new Error('confidential raw vendor response');
  } });
  for (const key of ['timeout-1', 'exception-1']) {
    const [, { id }] = await app.request({ key });
    assert.ok(await app.runNext());
    assert.deepEqual(await app.request({ id }), [200, { id, status: 'needs_review', attempts: 1 }]);
  }
  assert.equal(await app.runNext(), false);
});

test('a replay-safe adapter recovers from an ambiguous failure', async t => {
  let calls = 0;
  const app = await setup(t, { replaySafe: true, deliver: async () => {
    calls += 1;
    return calls === 1 ? 'uncertain' : 'delivered';
  } });
  const [, { id }] = await app.request();
  await app.runNext();
  app.advance(10);
  await app.runNext();
  assert.equal((await app.request({ id }))[1].status, 'delivered');
});

test('a later rejection does not erase possible delivery from an earlier attempt', async t => {
  let calls = 0;
  const app = await setup(t, { replaySafe: true, deliver: async () => ++calls === 1 ? 'uncertain' : 'rejected' });
  const [, { id }] = await app.request();
  await app.runNext();
  app.advance(10);
  await app.start().runNext();
  assert.deepEqual(await app.request({ id }), [200, { id, status: 'needs_review', attempts: 2 }]);
  assert.equal(app.store.get('first', id).payload, null);
});

test('a late completion enters review even before another worker sweeps its expired lease', async t => {
  let app;
  app = await setup(t, { deliver: async () => {
    app.advance(5030);
    return 'delivered';
  } });
  const [, { id }] = await app.request();
  assert.equal(await app.runNext(), true);
  assert.deepEqual(await app.request({ id }), [200, { id, status: 'needs_review', attempts: 1 }]);
  assert.equal(app.store.get('first', id).payload, null);
  assert.equal(await app.start().runNext(), false);
});

test('upgrading a SQLite file treats older queued retries conservatively', t => {
  const dir = mkdtempSync(join(tmpdir(), 'integration-upgrade-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'jobs.sqlite');
  const store = openStore(path);
  const job = store.add({ tenant: 'first', key: 'legacy-id', connector: 'mock',
    operation: 'send', fingerprint: 'synthetic', payload: '{}', now: 100 });
  store.close();
  const legacy = new DatabaseSync(path);
  legacy.exec(`
    ALTER TABLE jobs DROP COLUMN delivery_uncertain;
    UPDATE jobs SET attempts = 1;
  `);
  legacy.close();
  const upgraded = openStore(path);
  try {
    const pending = upgraded.get('first', job.id);
    assert.equal(pending.delivery_uncertain, 1);
    assert.equal(pending.request_key, 'legacy-id');
  } finally {
    upgraded.close();
  }
});

test('persisted work survives reopening and an expired worker lease is never replayed', async t => {
  const app = await setup(t);
  const [, { id: abandoned }] = await app.request();
  const [, { id: queued }] = await app.request({ key: 'request-2' });
  assert.equal(app.store.claim(100, 50).id, abandoned);
  const worker = app.start();
  app.advance(51);
  assert.ok(await worker.runNext());
  assert.equal((await app.request({ id: abandoned }))[1].status, 'needs_review');
  assert.equal((await app.request({ id: queued }))[1].status, 'delivered');
});

test('queue backpressure preserves existing requests and returns capacity after delivery', async t => {
  const app = await setup(t);
  const responses = await Promise.all(Array.from({ length: 5 }, (_, i) =>
    app.request({ key: 'capacity-' + i })));
  assert.equal(responses.filter(([code]) => code === 202).length, 2);
  assert.equal(responses.filter(([code]) => code === 429).length, 3);
  const accepted = responses.findIndex(([code]) => code === 202);
  const rejected = responses.findIndex(([code]) => code === 429);
  assert.equal((await app.request({ key: 'capacity-' + accepted }))[1].id, responses[accepted][1].id);
  await app.runNext();
  assert.equal((await app.request({ key: 'capacity-' + rejected }))[0], 202);
});

test('rejects invalid UTF-8, numeric overflow, and an oversized chunked request', async t => {
  const app = await setup(t);
  assert.equal((await app.request({ raw: Buffer.from([0xff]) }))[0], 400);
  assert.equal((await app.request({ raw: '{"connector":"mock","operation":"send","payload":{"a":1e400}}' }))[0], 422);
  const response = await fetch('http://127.0.0.1:' + app.server.address().port + '/v1/tenants/first/jobs', {
    method: 'POST', duplex: 'half',
    headers: { authorization: 'Bearer ' + token, 'idempotency-key': 'chunked-1', 'content-type': 'application/json' },
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.alloc(32768, 0x20));
        controller.enqueue(Buffer.alloc(32769, 0x20));
        controller.close();
      }
    })
  });
  assert.equal(response.status, 413);
  await response.json();
});

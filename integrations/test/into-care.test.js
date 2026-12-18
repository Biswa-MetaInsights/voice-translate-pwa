import test from 'node:test';
import assert from 'node:assert/strict';
import { createIntoCareClient, IntoCareApiError } from '../connectors/into-care/client.js';
import { buildIntoCareDraft } from '../connectors/into-care/draft.js';

const response = (status, data = {}) => Response.json(data, { status });

test('rejects insecure base URLs', () => {
  for (const baseUrl of ['http://example.test/api', 'https://x:y@example.test/api', 'javascript:alert(1)']) {
    assert.throws(() => createIntoCareClient({ baseUrl, tokenProvider: async () => 'mock-token-123' }));
  }
});

test('GET attaches bearer token only to configured origin', async () => {
  let capture;
  const client = createIntoCareClient({
    baseUrl: 'https://example.test/api/v1',
    tokenProvider: async () => 'mock-token-123',
    fetchImpl: async (url, opts) => { capture = { url, opts }; return response(200, { residents: [] }); }
  });
  assert.deepEqual((await client.request('residents', { query: { page: 1 } })).data, { residents: [] });
  assert.equal(capture.url, 'https://example.test/api/v1/residents?page=1');
  assert.equal(capture.opts.headers.Authorization, 'Bearer mock-token-123');
  assert.equal(capture.opts.cache, 'no-store');
});

test('denies clinical writes before credentials are accessed by default', async () => {
  let called = false;
  const client = createIntoCareClient({
    baseUrl: 'https://example.test/v1',
    tokenProvider: async () => { called = true; return 'mock-token-123'; },
    fetchImpl: async () => response(201)
  });
  await assert.rejects(client.request('notes', {
    method: 'POST', reviewed: true, idempotencyKey: 'example-123', json: { text: 'synthetic' }
  }));
  assert.equal(called, false);
});

test('allows an explicitly enabled reviewed synthetic write', async () => {
  let options;
  const client = createIntoCareClient({
    baseUrl: 'https://example.test/v1',
    tokenProvider: async () => 'mock-token-123',
    allowWrites: true,
    fetchImpl: async (_url, opts) => { options = opts; return response(201, { id: 'test' }); }
  });
  const result = await client.request('notes', {
    method: 'POST', reviewed: true, idempotencyKey: 'reviewed-123',
    json: { text: 'synthetic note' }
  });
  assert.equal(result.status, 201);
  assert.equal(options.headers['Idempotency-Key'], 'reviewed-123');
  assert.equal(JSON.parse(options.body).text, 'synthetic note');
});

test('blocks untrusted paths without obtaining a token', async () => {
  let called = false;
  const client = createIntoCareClient({
    baseUrl: 'https://example.test/v1',
    tokenProvider: async () => { called = true; return 'mock-token-123'; },
    fetchImpl: async () => response(200)
  });
  for (const path of ['https://evil.test', '../external', 'residents?all=true', '%2e%2e/private', '/notes', 'notes#fragment']) {
    await assert.rejects(client.request(path));
  }
  assert.equal(called, false);
});

test('vendor response error does not expose sensitive content', async () => {
  const client = createIntoCareClient({
    baseUrl: 'https://example.test/v1',
    tokenProvider: async () => 'mock-token-123',
    fetchImpl: async () => response(403, { private: 'patient-name' })
  });
  await assert.rejects(client.request('residents'), err => {
    assert.ok(err instanceof IntoCareApiError);
    assert.equal(err.status, 403);
    assert.doesNotMatch(err.message, /patient-name|mock-token/);
    return true;
  });
});

test('a late token after caller cancellation cannot initiate a vendor request', async () => {
  const controller = new AbortController();
  let releaseToken, tokenSignal, fetches = 0;
  const client = createIntoCareClient({
    baseUrl: 'https://example.test/v1',
    tokenProvider: ({ signal }) => {
      tokenSignal = signal;
      return new Promise(resolve => { releaseToken = resolve; });
    },
    fetchImpl: async () => { fetches++; return response(200); }
  });
  const request = client.request('residents', { signal: controller.signal });
  controller.abort();
  await assert.rejects(request, IntoCareApiError);
  releaseToken('mock-token-123');
  await Promise.resolve();
  assert.equal(tokenSignal.aborted, true);
  assert.equal(fetches, 0);
});

test('the client deadline includes stalled token acquisition', async () => {
  let signal;
  const client = createIntoCareClient({
    baseUrl: 'https://example.test/v1', timeoutMs: 1000,
    tokenProvider: input => { signal = input?.signal; return new Promise(() => {}); },
    fetchImpl: async () => assert.fail('Unexpected vendor request')
  });
  await assert.rejects(client.request('residents'), IntoCareApiError);
  assert.equal(signal.aborted, true);
});

test('authentication failures are sanitized and oversized vendor streams are cancelled', async () => {
  const client = createIntoCareClient({
    baseUrl: 'https://example.test/v1',
    tokenProvider: async () => { throw new Error('synthetic-secret'); }
  });
  await assert.rejects(client.request('residents'), { message: 'into.care request failed' });

  let cancelled = false;
  const large = createIntoCareClient({
    baseUrl: 'https://example.test/v1', tokenProvider: async () => 'mock-token-123',
    fetchImpl: async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(256 * 1024 + 1)); },
      cancel() { cancelled = true; }
    }))
  });
  await assert.rejects(large.request('residents'), IntoCareApiError);
  assert.equal(cancelled, true);
});

test('abort after vendor headers cancels a stalled response body', async () => {
  const controller = new AbortController();
  let cancelled = false;
  const client = createIntoCareClient({
    baseUrl: 'https://example.test/v1', tokenProvider: async () => 'mock-token-123',
    fetchImpl: async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }))
  });
  const request = client.request('residents', { signal: controller.signal });
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await assert.rejects(request, IntoCareApiError);
  assert.equal(cancelled, true);
});

test('draft preserves originals and flags uncertain translation for review', () => {
  const draft = buildIntoCareDraft([{
    speaker: 1, sourceLanguage: 'nl-NL', targetLanguage: 'ar-SA',
    original: '  Ik kom vrijdag terug. ', translation: 'سأعود يوم الجمعة.', unclear: true
  }], { createdAt: '2026-12-03T13:00:00Z' });
  assert.equal(draft.status, 'requires-staff-review');
  assert.equal(draft.entries[0].original, 'Ik kom vrijdag terug.');
  assert.equal(draft.entries[0].needsReview, true);
});

test('draft rejects invalid turns and excessive transcript length', () => {
  assert.throws(() => buildIntoCareDraft([{ speaker: 3, sourceLanguage: 'nl-NL', targetLanguage: 'fr-FR', original: 'X', translation: 'Y' }]));
  assert.throws(() => buildIntoCareDraft([{ speaker: 1, sourceLanguage: 'nl-NL', targetLanguage: 'fr-FR', original: 'A'.repeat(50001), translation: 'B' }]));
});

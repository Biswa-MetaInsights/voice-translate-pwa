import test from 'node:test';
import assert from 'node:assert/strict';
import { createIntoCareClient, IntoCareApiError } from '../connectors/into-care/client.js';
import { buildIntoCareDraft } from '../connectors/into-care/draft.js';

const response = (status, data = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => 'application/json' },
  text: async () => JSON.stringify(data)
});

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

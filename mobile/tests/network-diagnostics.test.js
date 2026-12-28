import test from 'node:test';
import assert from 'node:assert/strict';
import { createMobileFetch } from '../src/network.js';

const backend = 'https://mobile-test.vercel.app', localOrigin = 'https://localhost';
const make = (fetchImpl, onFailure) => createMobileFetch({ backend, localOrigin, fetchImpl, onFailure });

test('503 is reported without consuming response body', async () => {
  const failures = [];
  const response = new Response('unavailable', { status: 503 });
  const result = await make(async () => response, e => failures.push(e))('/api/transcription-token', { method: 'POST' });
  assert.equal(result, response);
  assert.deepEqual(failures, [{ route: 'transcription-token', status: 503 }]);
  assert.equal(await result.text(), 'unavailable');
});

test('streaming responses and original abort signal are preserved', async () => {
  const signal = new AbortController().signal;
  const response = new Response('first\nsecond');
  const result = await make(async (url, opts) => {
    assert.equal(url, backend + '/api/mobile/v1/translate');
    assert.equal(opts.signal, signal);
    assert.equal(opts.credentials, 'omit');
    return response;
  }, () => assert.fail('unexpected failure'))('/api/translate', { method: 'POST', signal });
  assert.equal(result, response);
  assert.equal(await result.text(), 'first\nsecond');
});

test('network rejection reports only route and status, preserving original error', async () => {
  const error = new TypeError('network failed'), failures = [];
  await assert.rejects(make(async () => { throw error; }, e => failures.push(e))('/api/speak'), e => e === error);
  assert.deepEqual(failures, [{ route: 'speak', status: 0 }]);
});

test('user cancellation does not trigger a misleading service alert', async () => {
  const error = new DOMException('cancelled', 'AbortError');
  await assert.rejects(make(async () => { throw error; }, () => assert.fail('unexpected alert'))('/api/translate'), e => e === error);
});

test('diagnostic callback failure cannot break the original API response', async () => {
  const response = new Response('busy', { status: 429 });
  assert.equal(await make(async () => response, () => { throw Error('UI failed'); })('/api/translate'), response);
});

test('unrelated asset fetches are not reported as mobile API failures', async () => {
  const response = new Response('not found', { status: 404 });
  assert.equal(await make(async () => response, () => assert.fail('unexpected alert'))('/missing.svg'), response);
});

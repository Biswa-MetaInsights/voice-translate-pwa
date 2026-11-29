import test from 'node:test';
import assert from 'node:assert/strict';
import { requestSpeechToken } from '../src/speech-token.js';

const response = (status, body) => ({ status, ok: status === 200, json: async () => body });

test('a brief Load failed retries with the same abort signal', async () => {
  const controller = new AbortController();
  const signals = [];
  const data = await requestSpeechToken('/api/transcription-token', {
    signal: controller.signal,
    fetchImpl: async (_, options) => {
      signals.push(options.signal);
      if (signals.length === 1) throw new TypeError('Load failed');
      return response(200, { token: 'ephemeral' });
    },
  });
  assert.equal(data.token, 'ephemeral');
  assert.deepEqual(signals, [controller.signal, controller.signal]);
});

test('temporary upstream failure retries once and succeeds', async () => {
  let calls = 0;
  const data = await requestSpeechToken('/', {
    fetchImpl: async () => ++calls === 1
      ? response(503, { upstreamStatus: 503 })
      : response(200, { token: 'ephemeral' }),
  });
  assert.equal(calls, 2);
  assert.equal(data.token, 'ephemeral');
});

test('authentication and rate limits never receive an immediate retry', async () => {
  for (const [status, upstreamStatus] of [[401], [403], [429], [503, 401], [503, 403], [503, 429]]) {
    let calls = 0;
    await assert.rejects(requestSpeechToken('/', {
      fetchImpl: async () => { calls++; return response(status, { upstreamStatus }); },
    }));
    assert.equal(calls, 1, `HTTP ${status}, upstream ${upstreamStatus}`);
  }
});

test('cancelling token retrieval stops recovery instead of retrying', async () => {
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(requestSpeechToken('/', {
    signal: controller.signal,
    fetchImpl: async () => { calls++; controller.abort(); throw new TypeError('Load failed'); },
  }), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('unreadable token JSON has a strict retry bound', async () => {
  let calls = 0;
  await assert.rejects(requestSpeechToken('/', {
    fetchImpl: async () => { calls++; return {
      ok: true, status: 200, json: async () => { throw new SyntaxError('Interrupted JSON'); },
    }; },
  }), { name: 'SyntaxError' });
  assert.equal(calls, 2);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createAndroidMicrophoneCapture } from '../src/microphone-access.js';

const audio = { audio: true };
function harness(initial, requested = initial, error) {
  let state = initial;
  const counts = { check: 0, request: 0, capture: 0 };
  const stream = {};
  const run = createAndroidMicrophoneCapture({
    capture: async () => { counts.capture++; if (error) throw error; return stream; },
    permission: {
      checkPermissions: async () => { counts.check++; return { microphone: state }; },
      requestPermissions: async () => { counts.request++; state = requested; return { microphone: state }; },
    },
  });
  return { run, counts, stream, setState: s => { state = s; } };
}
test('first install prompts exactly once before capture', async () => {
  const h = harness('prompt', 'granted');
  assert.equal(await h.run(audio), h.stream);
  assert.deepEqual(h.counts, { check: 1, request: 1, capture: 1 });
});
test('refusal never opens microphone', async () => {
  const h = harness('prompt', 'denied');
  await assert.rejects(h.run(audio), { name: 'NotAllowedError' });
  assert.equal(h.counts.capture, 0);
});
test('permanently denied permission is not repeatedly prompted', async () => {
  const h = harness('denied');
  await assert.rejects(h.run(audio), { name: 'NotAllowedError' });
  assert.deepEqual(h.counts, { check: 1, request: 0, capture: 0 });
});
test('grant via device settings recovers on retry', async () => {
  const h = harness('denied');
  await assert.rejects(h.run(audio), { name: 'NotAllowedError' });
  h.setState('granted');
  assert.equal(await h.run(audio), h.stream);
});
test('permission revoked between sessions is honored', async () => {
  const h = harness('granted');
  await h.run(audio);
  h.setState('denied');
  await assert.rejects(h.run(audio), { name: 'NotAllowedError' });
  assert.equal(h.counts.capture, 1);
});
test('granted Android permission with WebView failure is not mislabelled as OS denial', async () => {
  const h = harness('granted', 'granted', new DOMException('capture failed', 'NotAllowedError'));
  await assert.rejects(h.run(audio), { name: 'NotReadableError' });
});
test('busy audio device is not disguised as permission denial', async () => {
  const h = harness('granted', 'granted', new DOMException('busy', 'NotReadableError'));
  await assert.rejects(h.run(audio), { name: 'NotReadableError' });
});
test('non-audio requests do not request microphone access', async () => {
  const h = harness('denied');
  await h.run({ video: true });
  assert.deepEqual(h.counts, { check: 0, request: 0, capture: 1 });
});
test('concurrent callers share one native permission prompt', async () => {
  const h = harness('prompt', 'granted');
  await Promise.all([h.run(audio), h.run(audio)]);
  assert.equal(h.counts.request, 1);
});
test('rationale can be followed by permission grant', async () => {
  const h = harness('prompt-with-rationale', 'granted');
  await h.run(audio);
  assert.equal(h.counts.request, 1);
});

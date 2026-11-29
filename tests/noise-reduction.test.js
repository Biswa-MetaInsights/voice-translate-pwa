import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createNoiseReduction } from '../src/noise-reduction.js';

test('unsupported capture rates keep the normal microphone path', async () => {
  assert.equal(await createNoiseReduction({ sampleRate: 24000 }), null);
});

test('the shipped RNNoise WASM processes finite audio, reduces synthetic noise and stops', async () => {
  const workletUrl = new URL('../node_modules/@sapphi-red/web-noise-suppressor/dist/rnnoise/workletProcessor.js', import.meta.url);
  const code = readFileSync(workletUrl, 'utf8').replaceAll('import.meta.url', JSON.stringify(workletUrl.href));
  let Processor;
  const context = vm.createContext({
    WebAssembly, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer, Float32Array,
    console, setTimeout, clearTimeout,
    AudioWorkletProcessor: class { port = { addEventListener() {} }; },
    registerProcessor: (_, value) => { Processor = value; },
  });
  vm.runInContext(code, context);
  const bytes = readFileSync(new URL('../node_modules/@sapphi-red/web-noise-suppressor/dist/rnnoise.wasm', import.meta.url));
  const node = new Processor({ processorOptions: {
    maxChannels: 1,
    wasmBinary: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  } });
  for (let i = 0; i < 100 && !node.processor; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(node.processor, 'the actual bundled WASM must initialize');
  let seed = 42, inputEnergy = 0, outputEnergy = 0;
  for (let frame = 0; frame < 1500; frame++) {
    const input = new Float32Array(128), output = new Float32Array(128);
    for (let i = 0; i < input.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      input[i] = (seed / 2 ** 32 * 2 - 1) * 0.08;
    }
    assert.equal(node.process([[input]], [[output]], {}), true);
    for (let i = 0; i < output.length; i++) {
      assert.ok(Number.isFinite(output[i]));
      if (frame > 375) { inputEnergy += input[i] ** 2; outputEnergy += output[i] ** 2; }
    }
  }
  assert.ok(outputEnergy > 0, 'a silent/uninitialized processor must not pass');
  assert.ok(outputEnergy < inputEnergy * 0.8, 'the synthetic-noise fixture must be attenuated');
  node.destroy();
  assert.equal(node.process([], [], {}), false);
});

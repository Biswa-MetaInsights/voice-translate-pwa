// Loaded only for the optional noisy-room profile. Audio stays on the browser's
// normal capture path while these local assets load and the worklet warms up.
export async function createNoiseReduction(context) {
  if (context.sampleRate !== 48000 || !context.audioWorklet ||
      typeof AudioWorkletNode === 'undefined') return null;
  const [{ RnnoiseWorkletNode }, { default: workletUrl }, { default: wasmUrl }] = await Promise.all([
    import('@sapphi-red/web-noise-suppressor'),
    import('@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url'),
    import('@sapphi-red/web-noise-suppressor/rnnoise.wasm?url'),
  ]);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const [response] = await Promise.all([
      fetch(wasmUrl, { signal: controller.signal }),
      context.audioWorklet.addModule(workletUrl),
    ]);
    if (!response.ok) throw new Error('Noise filter unavailable');
    const wasmBinary = await response.arrayBuffer();
    // Reject invalid/cached HTML responses before handing bytes to the worklet.
    await WebAssembly.compile(wasmBinary);
    if (context.state === 'closed') return null;
    return new RnnoiseWorkletNode(context, { maxChannels: 1, wasmBinary });
  } finally {
    clearTimeout(timeout);
  }
}

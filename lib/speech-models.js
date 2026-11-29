export const WHISPER_MODEL = 'openai/gpt-realtime-whisper';
export const LIVE_TRANSCRIBE_MODEL = 'openai/gpt-live-transcribe';

export function speechProviderOptions(code, model = WHISPER_MODEL) {
  const base = code === 'auto' ? null : code === 'yue-HK' ? 'yue'
    : code === 'fil-PH' ? 'tl' : code.split('-')[0];
  // The SDK accepts `language` for streaming and maps it to the model's
  // `languages` API field. Its top-level `languages` option is file-only and
  // is silently ignored by the streaming adapter.
  const hint = base ? { language: base } : {};
  return { openai: { ...hint, streaming: { delay: 'low' } } };
}

# Microphone recovery and noisy-room preview

The normal microphone path already requests browser echo cancellation and noise
suppression. Settings → Microphone → **Noisy room · preview** adds RNNoise locally
in a 48 kHz AudioContext, before resampling to the speech service's 24 kHz PCM.
The model and worklet are bundled with the application and fetched from the same
origin. This processing stage does not send audio to another service.

Capture continues through the normal path during model loading. The application
switches to filtered audio only after observing nonzero worklet output. A filter
failure restores the normal path. Speech reconnects reuse the existing capture
and filter; stopping destroys the filter and closes its context. Meeting/tab audio
does not use this filter. Standard remains the default.

RNNoise reduces background sounds; it does not identify or isolate the intended
speaker from overlapping voices. First words during filter startup may use the
normal browser processing. Strong suppression can remove quiet speech, so compare
Standard and Noisy room on representative human recordings before release.

Speech-token retrieval now retries one transient transport/502/503/504 failure
inside the existing 20-second deadline, without reopening the microphone. It
does not immediately retry authentication failures or rate limits. Recoverable
speech interruptions display recovery status instead of a raw browser error;
exhausted recovery, denied permission, and audio-buffer overflow stay visible.

The SDK's streaming `language` option is used for both speech models. Its adapter
maps this to the model's wire-format field; top-level `languages` is a file-only
option in the inspected OpenAI provider and was ignored for streaming. Production
still uses Realtime Whisper. Previews retain GPT Live Transcribe with the existing
Whisper fallback. No production model switch is included.

## Validation

- `npm test`: 114 passing tests. Coverage includes token retries/cancellation,
  preserved PCM/transcript during socket failure, visible terminal failures,
  filter startup handover, crash fallback, and reconnect/cleanup ownership.
- The actual bundled RNNoise WASM initialized and processed a deterministic
  four-second white-noise fixture in a simulated AudioWorklet host. After the
  initial second, RMS amplitude was about 0.643 of input (about 3.84 dB attenuation).
  This is an algorithm smoke test, not a speech-accuracy or device result.
- Vite production build succeeds and emits the worklet and 153 kB WASM asset.
- Three production token probes returned HTTP 200 with Realtime Whisper, taking
  about 5.96–7.06 seconds from this workspace. These include network/proxy time;
  they do not establish mobile latency or locate the cause inside the provider.
  The new route exposes content-free `Server-Timing` for further diagnosis.
- No matching error/warning runtime logs were available in the recent 20-minute
  window. The user's exact transient incident was not reproduced.

Still required: browser/device microphone tests and human speech comparisons in
English/Arabic and other target languages, including names, numbers, dates,
traffic/fan noise, quiet voices, and competing speech. Measure first source text,
first translation, missing words, and transcription error rate separately.

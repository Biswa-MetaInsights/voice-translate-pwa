# VoiceTranslator: TTS blocker fixes and retest

Release update: the user subsequently authorized an AI audio review in place of waiting for a human listener. That gate passed; see [the release review](docs/tts-release-review.md). The following is the earlier pre-release test snapshot.

21 December 2026 · MetaInsights BV · Results for review before deployment

**Both original regressions no longer reproduce in the live tests. The candidate is ready for the user's listening review. Nothing has been pushed or deployed.** A fluent Arabic listener should review the recordings before the Al Noor demo; machine transcription is not pronunciation certification.

## The model decision

| Job | Decision |
|---|---|
| Recognise incoming speech | Existing recognition models unchanged |
| Translate the recognised text | Existing translation models and prompts unchanged |
| Speak the translation / generate MP3 | Candidate: `spacexai/grok-tts`, voice `ara`, replacing `openai/tts-1` |

OpenAI lists **6 January 2027** as TTS-1's retirement. Its listed replacement, `gpt-realtime-2.1-mini`, needs a different Realtime API and may not read text word for word. Grok TTS fits the application's existing speech-generation API and MP3 output, which is why it is being evaluated. It is not OpenAI's own successor model.

Claude has voice mode in its own application. Anthropic's developer-model documentation specifies text output; a documented standalone Claude text-to-MP3 API suitable for this swap was not found. Anthropic also retires models. Changing provider does not remove lifecycle risk. This work does not introduce Claude or change the app's translation provider.

The seven-day test key is a testing credential. Its expiry is separate from retirement of a production model, and production credentials have not changed.

## Fixes

Only `api/speak.js` and the new `lib/speech-output.js` affect application behavior. Other changes are tests, test tools and this review document.

- **Literal controls:** bracket and angle-bracket characters become spoken delimiter names before synthesis. `[pause]` becomes “open square bracket pause close square bracket”; `<whisper>quiet</whisper>` retains whisper, quiet and the closing syntax. Unknown future tag names also cannot reach the provider as raw speech-control syntax. This deliberately reads the literal syntax instead of silently dropping it.
- **Arabic numbers and currency:** a deterministic speech-only formatter spells numeric values into Arabic words and expands explicit currency codes. `150 AED` in an Arabic/mixed passage becomes `مئة وخمسون درهم إماراتي`; 51 remains `واحد وخمسون`. It handles Latin, Arabic-Indic and Eastern Arabic digits, grouped thousands, dot/Arabic decimals, fractional zeros, signs, percentages, leading zeros and long digit identifiers. Existing Arabic wording is retained. English numeric text stays in English.
- **Bilingual export boundaries:** original and translated passages are prepared separately at blank-line boundaries. English paragraphs keep English number and delimiter names when another paragraph is Arabic.
- **Expansion bound:** the existing 3,000-character submitted-text limit remains. Speech expanded beyond 12,000 characters is rejected before contacting the provider, with no truncation or apparently successful partial MP3.

Displayed transcripts, translation results and client-side conversation text never pass through this formatter. The API retains MP3, auto language, the existing rate cap, a ten-second provider timeout and no retry. There is no fallback to retiring TTS-1.

## Final verification

| Test | Result |
|---|---|
| Automated suite | **212 passed, 0 failed, 0 skipped** |
| Cross-digit-system check | Values 0–999 have identical spoken forms across the three digit systems: 2,000 equivalence comparisons within the suite |
| Production build, syntax and diff checks | Passed |
| Final offline Chromium integration | **12 passed**, with clearly labeled synthetic audio for failure injection |
| Final live Chromium integration | **6 passed**, with real generated speech |
| Main short live corpus | **60/60** HTTP 200, valid MP3 and full FFmpeg decode; 20 scripts × 3 repeats |
| Additional compact forms | **3/3** passed: `10:30AM`, `11:30PM`, `150AED`, `51AED` |
| Short-sample machine diagnostics | **63/63** completed; review found no discrepancy in tested critical units |
| Final live exports | Bilingual, translation-only and long two-request MP3s passed decode and diagnostic review |

The corpus includes English negation and appointment details; Gulf, Egyptian and standard Arabic; names, colors, diacritics and long instructions; mixed Arabic/English; quoted instructions; literal controls; three digit systems; decimals; leading zeros; thousands; millions; negative percentages; clock times; and compact notation. An earlier focused run supplied nine additional successful recordings; these are not added to the 63-sample headline count.

All 63 saved short-sample `spokenText` values were compared with the final formatter to confirm later paragraph handling did not invalidate them. Recognition/translation application files, front-end playback/export files and `package.json` were checked against pinned upstream main `1c08fe4c291ed66fe341d9bb20b768809a05163a` and remain unchanged.

## Arabic number results

The following summarizes all three repeats of each case. The existing `openai/gpt-transcribe` model was used strictly as a test evaluator; production recognition configuration is unchanged.

| Input contrast | Diagnostic result |
|---|---|
| Original mixed `150 AED` failure | 150 and Emirati dirhams retained |
| 150 vs 51 vs 50 | Distinct values and their negation/order retained |
| `١٥٠` / `۱۵۰` vs `٥١` / `۵۱` | Correct 150/51 distinction |
| 1,250.50 vs 125.05 | Integer magnitude and fractional zeros retained |
| 00150 vs 00151 | Both leading zeros and final digit retained |
| 1,050 vs 150 vs 51 | Thousands and hundreds distinguished |
| 1,500,000 vs 150,000 | Million versus hundred-thousand magnitude retained |
| −15.05% vs +15.50% | Negative sign and decimal ordering retained |
| 10:30 AM vs 11:30 PM; room 3 vs 2 | Tested times, period and room values retained |

For example, the fixed mixed sample re-transcribed as `مئة وخمسون درهم إماراتي`. The explicit contrast retained `مئة وخمسون ... وليست واحد وخمسون أو خمسون`. English and Arabic control tests retained pause, both whisper markers and quiet/the Arabic quoted word, along with spoken delimiters. These observations resolve the originally observed diagnostic flags in this test set; they are not a population-wide accuracy claim.

## MP3 downloads and playback

| Final real-browser action | Result |
|---|---|
| Original plus translation download | Passed, 19.296-second MP3 |
| Translation-only download | Passed, 9.696-second MP3 |
| Arabic numbers plus English literal syntax download | Passed, 19.296-second MP3; separate re-transcription retained 150/51/50, time, pause, whisper and quiet |
| Long download crossing a chunk boundary | Passed, **206.208 seconds**, two speech requests |
| English voice-note translation playback and replay | Passed; replay reused the audio |
| Arabic voice-note translation playback and replay | Passed; replay reused the audio |

The separate final export-module test produced bilingual (28.896 seconds), translation-only (15.144 seconds), and **308.952-second / 5 minute 9 second** long MP3s. The long export used two requests. Its diagnostic contains Arabic section markers 1–18 and English Section 1–18 in order, including both sides of the chunk boundary.

Every reported downloaded file passed FFprobe inspection and a complete FFmpeg decode as 24 kHz mono MP3. Browser checks use real Web Audio, the actual MP3 worker and the browser download event. The separate module harness uses FFmpeg instead of Web Audio and the actual MP3 encoder. In both browser modes, upstream voice-note recognition and translation responses are mocked to isolate speech output. These are not live microphone-to-translation tests.

Offline failure tests confirm that initial/later provider failure, corrupt audio, cancellation and excessive expansion do not yield a successful partial MP3. API tests cover credentials, fixed model/voice selection, rate caps, timeouts, disconnects, empty/incompatible audio and sanitized errors.

## Latency and limits

Across the main 60 requests, local HTTP start through receipt of the complete MP3 had an **848.5 ms median**, **1,223 ms p95** (nearest rank) and **5,954 ms maximum**. The first focused request took 6,695 ms; the compact-form run began at 4,541 ms. First-request delays remain visible. These figures exclude recognition, translation and playback startup and must not be presented as production end-to-end latency.

The final long module export took 23,409 ms for requests, decoding and encoding. Grok TTS's catalog speech-input price is $15 per million characters, the same nominal rate as TTS-1; spoken-form expansion can increase billable characters for the same displayed input.

This is a finite fictional-content test in Chromium. Native Arabic listening and the actual demo devices remain to be checked. Other languages, ambiguous locale conventions such as European decimal commas, unusual identifiers/URLs and all possible numeric formats have not been qualified. The formatter does not infer a locale for slash dates or change their order. A bilingual passage without blank-line separation is treated as one passage. Catalog retention labels and these technical tests do not establish Al Noor's contractual or data-location requirements.

## Credential and evidence

With explicit user approval, the old temporary test key was revoked and a replacement created for seven days with a **$1 non-renewing cap**, without BYOK expansion. It expires **28 December 2026 at 21:57 Europe/Berlin**. Recorded spend after retesting: **$0.523245**. Existing production keys and environment variables were untouched. The local credential file was removed after testing; no credential is included in the artifacts.

The bundle includes the full binary patch, short audio samples, final export/browser recordings, diagnostics, safe logs and source verification. Authoritative final exports are in `exports-passage-final`; final browser evidence is in `browser-live-final` and `browser-offline-final`. Earlier runs are retained as intermediate evidence. The first 14-turn fixture became shorter than one chunk after its content changed; the harness stopped on its chunk-count assertion. The corrected 18-turn fixture demonstrably crosses a chunk boundary. This harness correction is not counted as a product failure or a multi-chunk pass.

## Reproduce without deployment

Use the project's existing dependencies, FFmpeg/FFprobe, Chromium and Playwright:

```bash
npm test
npm run build
CHROMIUM_PATH=/path/to/chromium \
VOICE_NOTE_PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs \
TTS_CHECK_OUTPUT=/absolute/path/to/offline-results \
node scripts/check-speech-output-browser.mjs
```

Live tests require an approved capped test credential. Do not publish an environment file or use a production credential:

```bash
node --env-file=/private/test.env scripts/benchmark-speech-output.mjs \
  /absolute/path/to/live-results --diagnose-all
CHROMIUM_PATH=/path/to/chromium \
VOICE_NOTE_PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs \
TTS_CHECK_OUTPUT=/absolute/path/to/live-browser-results \
node --env-file=/private/test.env scripts/check-speech-output-browser.mjs --live
```

The benchmark bounds prepared TTS text to 15,000 characters per run, spaces requests to respect the route's rate cap, makes no retries, and supports `--diagnose-only --diagnose-all` to resume diagnostics without regenerating audio. Live browser checks have a 12,000-character budget. None run during `npm test`. No branch push, preview/production deployment or production configuration change is part of this review.

Primary sources checked 21 December 2026: [OpenAI deprecations](https://developers.openai.com/api/docs/deprecations), [Grok speech](https://docs.grok.com/developers/model-capabilities/audio/text-to-speech), [Gateway Grok TTS](https://vercel.com/ai-gateway/models/spacexai/grok-tts), [Claude model capabilities](https://platform.claude.com/docs/en/models/overview), [Claude voice mode](https://support.claude.com/en/articles/11101966-use-voice-mode), [Claude model deprecations](https://platform.claude.com/docs/en/about-claude/model-deprecations).

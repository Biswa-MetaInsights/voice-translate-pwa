# Grok TTS release review

21 December 2026. Decision: **PASS for the user-authorized AI audio review gate**. This is an automated audio assessment, not a human native-speaker certification. The user explicitly asked the assistant to conduct this review and deploy only if it passed.

The 44-second review compilation was assessed directly with Runway audio analysis, separately from the existing OpenAI transcription diagnostics. The first pass withheld the expected values and requested the spoken Arabic words. A second pass checked meaning, clock-time clarity and the English tail. A focused check of the original five-second contrast clip resolved a numeric-rendering inconsistency in the reviewer's second answer.

| Source requirement | Reviewed audible result |
|---|---|
| 150 AED; Thursday 10:30 AM | Correct amount, currency, day and time; English “Please do not change these details” present |
| 150 dirhams, not 51 or 50 | Correct Arabic words and negation. Focused check confirmed hundred is audible only in the first numeric phrase |
| 1,250.50 AED, not 125.05 | Correct magnitude, decimal ordering, zeros and negation |
| Minus 15.05%, not 15.50% | Minus sign, decimals and negation retained |
| 10:30 AM, not 11:30; room 3, not 2 | Times understandable as clock times; qualifiers, room numbers and negation retained |

Reviewer limitation: the second answer incorrectly rendered the Arabic phrases `واحد وخمسون` and `خمسون` as 151 and 150 in digits, while retaining the correct Arabic words in parentheses. The blind transcript and focused original-clip check both gave the correct phrases, with no hundred prefix in either negated value. This was treated as a reviewer conversion error and explicitly resolved before passing the gate. The earlier repeated transcription diagnostics also agree with 51 and 50.

The release changes only `api/speak.js` and the new `lib/speech-output.js` in application code. Speech recognition, translation, prompts, summary generation, front-end playback/export code, package dependencies and production environment settings are unchanged. Fresh pre-release validation: 212 tests passed and the production build passed. Previous live tests covered 63 short samples, 12 offline browser checks, 6 live browser checks, and bilingual/translation-only/multi-chunk MP3s.

The Runway review consumed 8 existing credits (two whole-clip assessments and one focused short-clip assessment). No personal/client recording was used. Deployment and production verification follow this review; their results are recorded separately.

# Mobile pilot recovery — 24 December 2026

## Confirmed failure
The installed APK targets a unique deployment hostname, and an Android-origin OPTIONS request returns 503: Mobile translation is not enabled yet. The pilot has no configured project environment variables. Do not remove admission, loosen CORS or switch the APK to the public PWA to hide this failure.

## Release sequence
1. Select an isolated Supabase test database. Neither existing company database is automatically authorized as a mobile test database. Do not copy production data.
2. Apply the existing mobile-only migration and verify RLS, RPC permissions and retention job. Verify invalid/expired inputs and concurrent quota enforcement. Never put database credentials in APK assets, source, logs or chat.
3. Configure the isolated Vercel pilot with its server-only database secret, random limit key, and provider credentials/workload identity; use small explicit request limits for the pilot and a separate provider budget. Enable MOBILE_API_ENABLED only after all controls are verified.
4. Prepare the separate backend package, not the web repository root. Deploy and test its versioned routes. Test an Android-origin preflight (204 and exact CORS), invalid origins, valid and denied requests, transcription token issuance, streamed translation, TTS, audio import, reports and cancellation. Do not log user audio or tokens.
5. Build against the stable pilot alias https://voicetranslator-mobile-pilot.vercel.app after verifying that it resolves to the intended deployment. Do not embed the unique deployment URL: redeployment does not update an already installed APK pointing at an older deployment.
6. Use the existing mobile validation workflow; test on a supported real Android device with current WebView. Validate permission denial, airplane mode, recovery, Malayalam and Arabic, number/negation fidelity, Conversation, imported voice notes, and MP3. Do not claim physical-device acceptance from compilation alone.

## Reproducible Windows build
From the repository root on the mobile feature branch, use Node 24, JDK 21 and Android SDK 36. Use the existing shared dependency installer and mobile npm lockfile; PowerShell can invoke npm.cmd and npx.cmd without altering execution policy. The backend must be provisioned and smoke-tested first. Never substitute an empty dist folder or a WebView wrapper.

## Opponent review
CORS is not authentication; anonymous clients can spoof Origin. Distributed request limits are not monetary budgets; provider spend/quotas and short-lived token controls remain required. An OPTIONS 204 is not a successful translation. Physical-device testing is a separate release gate. Keep the PWA deployment and its models untouched.

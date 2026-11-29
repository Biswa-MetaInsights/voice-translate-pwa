# VoiceTranslator on Hetzner

Run this as a separate Compose project and give it a dedicated HTTPS hostname
for the first rollout. VoiceTranslator needs HTTPS for browser microphone
permission. Audio recognition still uses the AI Gateway. Hetzner serves the web
app and its API, and holds the server credential.

1. Verify the target host, its available RAM, and the localhost port. The
   default port is 18780. Choose another free port if needed.
2. Put the reviewed source in a dedicated directory such as
   `/opt/voicetranslator`. In that directory, provision `.env.hetzner` with
   mode 0600 and the project's `AI_GATEWAY_API_KEY` using the server's secret
   management process. This key is required outside Vercel. If enabling email
   notifications, provision `RESEND_API_KEY` and `FEEDBACK_FROM_EMAIL` too, and
   review the feedback endpoint's origin allowlist for the new hostname.
3. Start and verify the isolated service:

   ```sh
   docker compose -p voicetranslator -f compose.hetzner.yml up -d --build
   curl --fail http://127.0.0.1:18780/healthz
   ```

4. Add a dedicated Caddy site using the selected DNS name and the loopback
   upstream. If Caddy runs in a container, arrange access to the upstream
   through its existing trusted network rather than publishing the Node port
   publicly. Validate the full existing configuration before reloading Caddy.

   ```caddyfile
   your-voice-preview.example {
       reverse_proxy 127.0.0.1:18780 {
           header_up X-VoiceTranslator-Client-IP {remote_host}
           flush_interval -1
       }
   }
   ```

   The proxy must replace the dedicated client-IP header. Configure
   `TRUST_VT_REVERSE_PROXY=0` when testing the Node server directly. If a CDN
   sits in front of Caddy, configure Caddy's trusted proxy and client-IP settings
   before using a CDN-provided IP for rate limiting.
5. From the HTTPS hostname, verify static assets, a real speech token request
   without printing its response, streamed translation, and microphone permission
   and capture. Check the existing services on the host. The local health check
   alone does not indicate upstream or microphone readiness.

For rollback of a first rollout, remove the dedicated proxy entry and bring
down only this project with `docker compose -p voicetranslator -f compose.hetzner.yml down`.

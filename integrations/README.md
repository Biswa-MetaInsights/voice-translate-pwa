# VoiceTranslator integration service

The service runs independently of the VoiceTranslator web app. Run it on Node.js 24 or newer. The included executable listens on localhost and accepts synthetic sample IDs only. It needs no external API or credentials.

```sh
export INTEGRATION_SIMULATION_TOKEN="$(openssl rand -hex 32)"
export INTEGRATION_SIMULATION_DB="$(mktemp -d)/jobs.sqlite"
npm --prefix integrations start
```

From another shell with the same token, submit a synthetic transfer.

```sh
curl -sS http://127.0.0.1:8787/v1/tenants/demo/jobs \
  -H "Authorization: Bearer $INTEGRATION_SIMULATION_TOKEN" \
  -H "Idempotency-Key: demo-job-001" \
  -H "Content-Type: application/json" \
  --data '{"connector":"simulated-vendor","operation":"send-sample","payload":{"sampleId":"hello"}}'
```

Use the returned job ID in `GET /v1/tenants/demo/jobs/{id}` with the same authorization header. A trusted VoiceTranslator server component can eventually call this API after explicit user action. The service uses a distinct credential per tenant. A matching idempotency key and payload return the original job. Reusing the key for a different payload yields HTTP 409. A full tenant queue yields HTTP 429 for new jobs.

Register each vendor's operations in the tenant configuration. An operation validates its payload and implements `deliver({ payload, idempotencyKey, signal })`. Return `delivered` for success, `rejected` for a permanent vendor rejection, or `retry` only when the adapter knows delivery did not occur. An ambiguous outcome goes to `needs_review` unless the adapter guarantees vendor-side deduplication for the supplied key. After a worker crash, an expired delivery lease always requires review. The job status API excludes payloads and vendor messages.

SQLite provides durable jobs and atomic claims for this single-host foundation. Completed jobs retain request fingerprints for deduplication and clear their queued payloads. Before a production rollout, define retention and review handling, deploy with authenticated server-to-server traffic and managed secrets, and choose a shared job store if workers need to run across hosts.

The into.care client and review-draft code came from PR #25. The Corilus authentication exchange, vendor operation, care-home authorization, and sandbox testing are still pending. Use only synthetic data with this executable.

Run `npm --prefix integrations test` from the repository root.

# into.care integration foundation

Status: **Not live. No external tenant, credentials, validated endpoints, staff authentication or clinical record writes.**

Vendor documentation supplied by user: https://developer.into.care/docs/publicapi/get-bearer-token

## Product approach

VoiceTranslator.eu translates a care worker/resident conversation, preserves source and translated text, and produces a **draft for staff review**. A verified care worker may later save an approved note in the right into.care resident record when the vendor confirms a supported write endpoint and grants explicit tenant authorization. AI must never silently update a medical record or decide care.

## Added in this branch

- `lib/into-care/client.js`: server-only HTTPS client with injected token provider; relative URL enforcement, no-store, timeouts, redacted errors, disabled-by-default writes, review and idempotency requirements.
- `lib/into-care/draft.js`: preserves original and translation text, flags uncertainty, no API access.
- `tests/into-care.test.js`: synthetic-data tests for auth transport, path safety, denied writes, errors and draft integrity.

**No concrete vendor path or auth grant type is hardcoded** because it was not possible to confirm the token request schema, API base URL or resident notes endpoint from accessible documentation. The adapter is NOT connected to into.care.

## Preconditions to launch

1. Obtain Corilus partner approval, full API/OpenAPI contract, sandbox tenant, test credentials, bearer token grant/expiry/refresh scheme, read/write scopes, approved resident search/notes endpoints.
2. Confirm that the into.care public API supports the desired **reviewed note write** operation. UI functionality does not prove that the API exposes it.
3. Build real verified staff login, role-based and tenant-scoped permissions, MFA where required, server-side resident authorization, audit trail and revocation. Current PWA's anonymous public access is NOT sufficient.
4. Sign care-home authorization, complete GDPR special-category data legal basis/DPIA, data-processing contracts and AI vendor/subprocessor review. Update privacy notice and retention practices before using resident data.
5. Require explicit human review with original text available, and confirm correct resident, names, negations, medication/dosage, dates and uncertain speech. Do not auto-modify medication or care plans.
6. Confirm vendor's actual idempotency guarantees. Never automatically retry a clinical write until they are verified.
7. Test only with **synthetic patients**: credentials and token expiry, 401/403/429, tenant isolation, wrong resident mapping, duplicate submission, interruptions, auth revocation, auditability, note correctness and failed writes.

## Integration test example (NO live call)

```js
import { createIntoCareClient } from './lib/into-care/client.js';

// Server-side use only. Implement actual tokenProvider after vendor contract review.
const client = createIntoCareClient({
  baseUrl: process.env.INTO_CARE_API_BASE_URL,
  tokenProvider: getVendorApprovedBearerToken,
  allowWrites: false
});
// Use vendor-confirmed endpoint paths ONLY after receiving OpenAPI documentation.
```

## Questions for Corilus

- Can MetaInsights BV register VoiceTranslator.eu as a third-party integrator? Is there a fee?
- Can we obtain full OpenAPI documentation, sandbox credentials and tenant?
- Can we read approved resident references and POST staff-reviewed translated care notes? Which endpoints and scopes?
- How are tokens requested, refreshed and revoked, and how are tenants separated?
- What are the audit, idempotency, rate-limit and GDPR/data-residency requirements?

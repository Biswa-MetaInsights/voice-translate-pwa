import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const idPattern = /^[a-z][a-z0-9-]{0,62}$/;
const keyPattern = /^[A-Za-z0-9._:-]{8,128}$/;
const maxBytes = 64 * 1024;
const hash = value => createHash('sha256').update(value).digest();

class RequestError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function stableJson(value, depth = 0) {
  if (depth > 20) throw new RequestError(422, 'invalid_payload');
  if (Array.isArray(value)) return '[' + value.map(item => stableJson(item, depth + 1)).join(',') + ']';
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new RequestError(422, 'invalid_payload');
  }
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  return '{' + Object.keys(value).sort().map(key =>
    JSON.stringify(key) + ':' + stableJson(value[key], depth + 1)).join(',') + '}';
}

async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, 'json_required');
  }
  if (Number(req.headers['content-length']) > maxBytes) throw new RequestError(413, 'request_too_large');
  const chunks = [];
  let size = 0;
  // Leave the socket open long enough to return 413 for a chunked request.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) throw new RequestError(413, 'request_too_large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new RequestError(400, 'invalid_json');
  }
}

function publicJob(job) {
  return { id: job.id, status: job.state, attempts: job.attempts };
}

export function createIntegrationService({ store, tenants, clock = Date.now, timeoutMs = 10000,
  retryMs = 1000, maxAttempts = 3 }) {
  const configurations = new Map(tenants.map(({ id, token, connectors }) => {
    if (!idPattern.test(id) || typeof token !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(token)) {
      throw new TypeError('Invalid integration tenant configuration');
    }
    return [id, { digest: hash(token), connectors: new Map(Object.entries(connectors)) }];
  }));
  if (configurations.size !== tenants.length ||
      new Set([...configurations.values()].map(({ digest }) => digest.toString('hex'))).size !== tenants.length) {
    throw new TypeError('Tenant IDs and credentials must be unique');
  }

  async function handle(req, res) {
    try {
      const match = /^\/v1\/tenants\/([a-z][a-z0-9-]{0,62})\/jobs(?:\/([a-f0-9-]{36}))?$/.exec(req.url);
      if (!match) return send(res, 404, { error: 'not_found' });
      const [, tenant, jobId] = match;
      const config = configurations.get(tenant);
      const token = /^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(req.headers.authorization ?? '')?.[1];
      if (!config || !token || !timingSafeEqual(hash(token), config.digest)) {
        return send(res, 401, { error: 'unauthorized' });
      }
      if (req.method === 'GET' && jobId) {
        const job = store.get(tenant, jobId);
        return job ? send(res, 200, publicJob(job)) : send(res, 404, { error: 'not_found' });
      }
      if (req.method !== 'POST' || jobId) return send(res, 405, { error: 'method_not_allowed' });

      const key = req.headers['idempotency-key'] ?? '';
      if (!keyPattern.test(key)) throw new RequestError(400, 'idempotency_key_required');
      const body = await readJson(req);
      const { connector, operation, payload } = body ?? {};
      if (!body || Object.keys(body).length !== 3 ||
          typeof connector !== 'string' || !idPattern.test(connector) ||
          typeof operation !== 'string' || !idPattern.test(operation)) {
        throw new RequestError(422, 'invalid_job');
      }
      const adapter = config.connectors.get(connector)?.get(operation);
      if (!adapter) throw new RequestError(404, 'operation_unavailable');
      if (!adapter.validate(payload)) throw new RequestError(422, 'invalid_payload');
      const serialized = stableJson(payload);
      const fingerprint = hash(JSON.stringify([connector, operation, serialized])).toString('hex');
      const job = store.add({ tenant, key, connector, operation, fingerprint,
        payload: serialized, now: clock() });
      if (!job) throw new RequestError(429, 'queue_full');
      if (job.fingerprint !== fingerprint) throw new RequestError(409, 'idempotency_conflict');
      return send(res, 202, publicJob(job));
    } catch (error) {
      if (res.destroyed || res.writableEnded) return;
      if (!req.complete) res.setHeader('connection', 'close');
      return send(res, error instanceof RequestError ? error.status : 503,
        { error: error instanceof RequestError ? error.message : 'service_unavailable' });
    }
  }

  async function runNext() {
    const job = store.claim(clock(), timeoutMs + 5000);
    if (!job) return false;
    const adapter = configurations.get(job.tenant)?.connectors.get(job.connector)?.get(job.operation);
    if (!adapter || (job.delivery_uncertain && adapter.replaySafe !== true)) {
      store.finish(job, job.delivery_uncertain ? 'needs_review' : 'failed', { now: clock() });
      return true;
    }

    const signal = AbortSignal.timeout(timeoutMs);
    const aborted = new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    let outcome;
    try {
      outcome = await Promise.race([
        Promise.resolve().then(() => adapter.deliver({
          payload: JSON.parse(job.payload), idempotencyKey: job.id, signal
        })),
        aborted
      ]);
    } catch {
      outcome = 'uncertain';
    }

    // Only adapters that guarantee vendor-side deduplication may retry ambiguous outcomes.
    const uncertain = !['delivered', 'rejected', 'retry'].includes(outcome);
    const retryable = outcome === 'retry' || (outcome === 'uncertain' && adapter.replaySafe === true);
    let status = 'needs_review';
    if (outcome === 'delivered') status = 'delivered';
    if (!job.delivery_uncertain && (outcome === 'rejected' || outcome === 'retry')) status = 'failed';
    if (retryable && job.attempts < maxAttempts) status = 'queued';
    const now = clock();
    store.finish(job, status, { now, uncertain,
      due: status === 'queued' ? now + retryMs * 2 ** (job.attempts - 1) : now });
    return true;
  }

  return { server: createServer({ headersTimeout: 5000, requestTimeout: 10000 }, handle), runNext };
}

/**
 * Server-only transport foundation for a future into.care connector.
 * No undocumented API endpoints or token exchange are assumed.
 */
export class IntoCareApiError extends Error {
  constructor(status = 0) {
    super(status ? 'into.care request failed (HTTP ' + status + ')' : 'into.care request failed');
    this.name = 'IntoCareApiError';
    this.status = status;
  }
}

export function createIntoCareClient({
  baseUrl, tokenProvider, fetchImpl = globalThis.fetch, timeoutMs = 10000, allowWrites = false
} = {}) {
  if (typeof baseUrl !== 'string' || typeof tokenProvider !== 'function'
    || typeof fetchImpl !== 'function' || !Number.isInteger(timeoutMs)
    || timeoutMs < 1000 || timeoutMs > 30000) {
    throw new TypeError('Invalid into.care server configuration');
  }
  let base;
  try { base = new URL(baseUrl); } catch { throw new TypeError('Invalid into.care API URL'); }
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) {
    throw new TypeError('Use a trusted HTTPS API URL without embedded credentials');
  }
  if (!base.pathname.endsWith('/')) base.pathname += '/';

  return Object.freeze({
    async request(relativePath, {
      method = 'GET', query, json, reviewed = false, idempotencyKey, signal
    } = {}) {
      const verb = typeof method === 'string' ? method.toUpperCase() : '';
      if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(verb)) {
        throw new TypeError('Unsupported HTTP method');
      }
      if (typeof relativePath !== 'string'
        || !/^[A-Za-z0-9][A-Za-z0-9/_-]*$/.test(relativePath)
        || relativePath.split('/').some(s => s === '..' || s === '.')) {
        throw new TypeError('API path must be relative and unescaped');
      }
      if (verb === 'GET' && json !== undefined) throw new TypeError('GET cannot have a body');

      const write = verb !== 'GET';
      if (write && (!allowWrites || reviewed !== true || typeof idempotencyKey !== 'string'
        || !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey))) {
        throw new Error('Writes require enabled policy, staff review and idempotency key');
      }

      const url = new URL(relativePath, base);
      if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) {
        throw new TypeError('API path escaped configured origin');
      }
      if (query !== undefined) {
        if (!query || typeof query !== 'object' || Array.isArray(query)) throw new TypeError('Invalid query');
        for (const [key, value] of Object.entries(query)) {
          if (!/^[A-Za-z0-9_-]+$/.test(key) || !['string', 'number', 'boolean'].includes(typeof value)) {
            throw new TypeError('Invalid query value');
          }
          url.searchParams.set(key, String(value));
        }
      }

      const token = await tokenProvider();
      if (typeof token !== 'string' || token.length < 8 || /\s/.test(token)) {
        throw new Error('into.care bearer token unavailable');
      }
      const headers = { Authorization: 'Bearer ' + token, Accept: 'application/json' };
      if (json !== undefined) headers['Content-Type'] = 'application/json';
      if (write) headers['Idempotency-Key'] = idempotencyKey;

      let response;
      try {
        response = await fetchImpl(url.href, {
          method: verb, headers,
          ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
          redirect: 'error', cache: 'no-store'
        });
      } catch {
        // Never leak bearer tokens, clinical notes or vendor responses in errors.
        throw new IntoCareApiError();
      }

      if (!response.ok) throw new IntoCareApiError(response.status);
      if (response.status === 204) return { status: 204, data: null };
      const raw = await response.text();
      if (!raw) return { status: response.status, data: null };
      if (!response.headers.get('content-type')?.includes('application/json')) {
        return { status: response.status, data: raw };
      }
      try { return { status: response.status, data: JSON.parse(raw) }; }
      catch { throw new IntoCareApiError(); }
    }
  });
}

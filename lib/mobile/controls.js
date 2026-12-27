import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

export async function mobileRpc(name, body, { env = process.env, fetchImpl = fetch } = {}) {
  const url = new URL(env.MOBILE_SUPABASE_URL || 'https://invalid.invalid');
  if (url.protocol !== 'https:' || !/^[a-z0-9]+\.supabase\.co$/.test(url.hostname) || url.pathname !== '/' || url.search || url.hash || url.username || url.password || url.port) throw new Error('mobile_controls_unavailable');
  if (!['vt_mobile_admit','vt_mobile_report'].includes(name)) throw new Error('mobile_controls_unavailable');
  let endpoint, headers, payload;
  if (env.MOBILE_CONTROL_TOKEN) {
    if (!/^[a-f0-9]{64}$/.test(env.MOBILE_CONTROL_TOKEN)) throw new Error('mobile_controls_unavailable');
    endpoint = url.origin + '/functions/v1/vt-mobile-control-gateway';
    headers = {'x-vt-control-key':env.MOBILE_CONTROL_TOKEN,'Content-Type':'application/json'};
    payload = {name,body};
  } else {
    const key = env.MOBILE_SUPABASE_SECRET_KEY;
    if (!key) throw new Error('mobile_controls_unavailable');
    endpoint = url.origin + '/rest/v1/rpc/' + name;
    headers = { apikey:key,'Content-Type':'application/json' };
    if (!key.startsWith('sb_secret_')) headers.Authorization = 'Bearer ' + key;
    payload = body;
  }
  const response = await fetchImpl(endpoint,{method:'POST',headers,body:JSON.stringify(payload),signal:AbortSignal.timeout(6000),redirect:'error',cache:'no-store'});
  if (!response.ok) throw new Error('mobile_controls_unavailable');
  return response.json();
}

export async function admitMobileRequest(headers, { env = process.env, rpc = mobileRpc, now = Date.now } = {}) {
  try {
    if (!env.MOBILE_LIMIT_KEY || env.MOBILE_LIMIT_KEY.length < 32) throw new Error();
    // Vercel overwrites this header. Other hosts need a trusted ingress adapter.
    const read = key => headers instanceof Headers ? headers.get(key) : headers[key];
    const ip = String(read('x-vercel-forwarded-for') || '').split(',')[0].trim();
    if (!isIP(ip)) throw new Error();
    const minute = Math.floor(now() / 60_000);
    const fingerprint = createHmac('sha256', env.MOBILE_LIMIT_KEY).update(`${minute}:${ip}`).digest('hex');
    const result = await rpc('vt_mobile_admit', { p_fingerprint: fingerprint,
      p_minute_limit: bounded(env.MOBILE_REQUESTS_PER_MINUTE, 120, 600), p_daily_limit: bounded(env.MOBILE_REQUESTS_PER_DAY, 10000, 100000) }, { env });
    if (result !== true && result !== false) throw new Error();
    return result ? null : { status: 429, retry: '60', error: 'Translation is busy. Please try again later.' };
  } catch {
    return { status: 503, retry: '60', error: 'Mobile service is temporarily unavailable. Please try again later.' };
  }
}
function bounded(value, fallback, max) {
  if (value == null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error();
  return n;
}

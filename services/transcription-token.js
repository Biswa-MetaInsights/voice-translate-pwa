import { createGateway } from '@ai-sdk/gateway';
import { LIVE_TRANSCRIBE_MODEL, WHISPER_MODEL } from '../lib/speech-models.js';

const WINDOW_MS = 60_000;
const MAX_TOKENS_PER_MINUTE = 12;
const buckets = globalThis.__voiceTranslateTokenBuckets || new Map();
globalThis.__voiceTranslateTokenBuckets = buckets;

function clientKey(req) {
  const forwarded = req.headers['x-forwarded-for'];
  const ip = Array.isArray(forwarded) ? forwarded[0] : String(forwarded || '').split(',')[0].trim();
  return ip || req.socket?.remoteAddress || 'unknown';
}

function allowed(req) {
  const now = Date.now();
  const key = clientKey(req);
  const current = buckets.get(key);
  if (!current || now - current.startedAt >= WINDOW_MS) {
    buckets.set(key, { startedAt: now, count: 1 });
    return true;
  }
  current.count += 1;
  return current.count <= MAX_TOKENS_PER_MINUTE;
}

function safeError(error) {
  const status = Number(error?.statusCode || error?.status || error?.response?.status || 0) || undefined;
  // Never emit upstream messages, bodies, headers or credentials. Classify
  // locally and emit only a fixed, bounded vocabulary.
  const raw=String(error?.message||'')+' '+String(error?.responseBody||'');
  let category='unclassified';
  if(/customer_verification_required|payment method|verify.{0,30}payment/i.test(raw))category='customer_verification';
  else if(/free.tier|free credits|free plan/i.test(raw))category='free_tier_restriction';
  else if(/quota_for_entity_exceeded|insufficient_funds|budget exceeded/i.test(raw))category='budget_or_credits';
  else if(/model.{0,40}(not allowed|not available|not enabled|restricted|access denied)/i.test(raw))category='model_access';
  else if(/(oidc|workload identity).{0,60}(not supported|not permitted|not allowed|unsupported|forbidden)|api.key.{0,40}(required|only)/i.test(raw))category='credential_type_restricted';
  else if(/token.{0,40}(permission|scope|not allowed)|permission.{0,40}token/i.test(raw))category='token_permission';
  return { status, category };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!allowed(req)) {
    res.setHeader('Retry-After', '60');
    return res.status(429).json({ error: 'Too many microphone sessions. Please wait a moment.' });
  }

  try {
    // The SDK resolves OIDC from the invocation itself. Passing a JWT as an
    // explicit apiKey selects a different SDK authentication path.
    // Mobile-only credential: never override existing translation/TTS auth.
    const dedicatedKey = process.env.MOBILE_REALTIME_GATEWAY_KEY;
    const gateway = dedicatedKey ? createGateway({ apiKey: dedicatedKey }) : createGateway();
    const authSource = dedicatedKey ? 'mobile-realtime-key' : process.env.AI_GATEWAY_API_KEY ? 'api-key-env' : 'sdk-oidc';
    const requested = new URL(req.url || '/', 'http://localhost').searchParams.get('model');
    let model = process.env.VERCEL_ENV === 'preview' && requested !== 'whisper'
      ? LIVE_TRANSCRIBE_MODEL : WHISPER_MODEL;
    const issueToken = () => gateway.experimental_transcription.getToken({ model });
    let session;
    try {
      session = await issueToken();
    } catch (error) {
      if (model === WHISPER_MODEL) throw error;
      console.warn('Live transcription token unavailable', { model, ...safeError(error) });
      model = WHISPER_MODEL;
      session = await issueToken();
    }
    const { token, url } = session;

    if (!token) {
      console.error('AI Gateway returned no transcription token', { authSource: authSource });
      return res.status(503).json({
        error: 'Speech token was not created',
        detail: 'AI Gateway returned an empty transcription token.',
        code: 'gateway_empty_token',
      });
    }

    console.log('Realtime transcription token created', { authSource: authSource });
    return res.status(200).json({ token, url, model });
  } catch (error) {
    const info = safeError(error);
    console.error('Failed to create transcription token:', { ...info, authSource: process.env.MOBILE_REALTIME_GATEWAY_KEY ? 'mobile-realtime-key' : process.env.AI_GATEWAY_API_KEY ? 'api-key-env' : 'sdk-oidc' });
    return res.status(503).json({
      error: 'Speech token service failed',
      detail: 'The speech service is temporarily unavailable. Please try again.',
      code: 'gateway_token_failed',
      upstreamStatus: info.status,
      upstreamCategory: info.category,
    });
  }
}

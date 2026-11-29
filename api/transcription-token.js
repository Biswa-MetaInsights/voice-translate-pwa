import { createGateway } from '@ai-sdk/gateway';
import { getVercelOidcToken } from '@vercel/oidc';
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
  // Upstream messages can contain credential fragments. Never return or log them.
  return { status };
}

async function resolveGatewayCredential() {
  if (process.env.AI_GATEWAY_API_KEY) {
    return { apiKey: process.env.AI_GATEWAY_API_KEY, source: 'api-key' };
  }

  if (process.env.VERCEL_OIDC_TOKEN) {
    return { apiKey: process.env.VERCEL_OIDC_TOKEN, source: 'oidc-env' };
  }

  const oidcToken = await getVercelOidcToken({
    project: 'prj_RCmmAHDK2I3nIzx2ah6QzHpYQkOT',
    team: 'team_jCrTWcpxHy5Bdmnr30kl9Bp4',
  });

  if (oidcToken) {
    return { apiKey: oidcToken, source: 'oidc-runtime' };
  }

  return { apiKey: '', source: 'none' };
}

export default async function handler(req, res) {
  const startedAt = Date.now();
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
    const credential = await resolveGatewayCredential();

    if (!credential.apiKey) {
      console.error('No AI Gateway authentication is available to the transcription token route');
      return res.status(503).json({
        error: 'Speech token service is not authenticated',
        detail: 'Vercel did not provide an AI Gateway API key or runtime OIDC token.',
        code: 'gateway_auth_missing',
      });
    }

    const gateway = createGateway({ apiKey: credential.apiKey });
    const requested = new URL(req.url || '/', 'http://localhost').searchParams.get('model');
    let model = (process.env.VERCEL_ENV === 'preview' || process.env.VOICE_LIVE_TRANSCRIBE === '1') && requested !== 'whisper'
      ? LIVE_TRANSCRIBE_MODEL : WHISPER_MODEL;
    const issueToken = () => gateway.experimental_transcription.getToken({ model });
    let session;
    try {
      session = await issueToken();
    } catch (error) {
      if (model === WHISPER_MODEL) throw error;
      console.warn('Live transcription token unavailable', safeError(error));
      model = WHISPER_MODEL;
      session = await issueToken();
    }
    const { token, url, expiresAt } = session;

    if (!token) {
      console.error('AI Gateway returned no transcription token', { authSource: credential.source });
      return res.status(503).json({
        error: 'Speech token was not created',
        detail: 'AI Gateway returned an empty transcription token.',
        code: 'gateway_empty_token',
      });
    }

    console.log('Realtime transcription token created', { authSource: credential.source });
    res.setHeader('Server-Timing', 'speech_token;dur=' + (Date.now() - startedAt));
    return res.status(200).json({ token, url, model, ...(expiresAt ? { expiresAt } : {}) });
  } catch (error) {
    const info = safeError(error);
    console.error('Failed to create transcription token:', info);
    return res.status(503).json({
      error: 'Speech token service failed',
      detail: 'The speech service is temporarily unavailable. Please try again.',
      code: 'gateway_token_failed',
      upstreamStatus: info.status,
    });
  }
}

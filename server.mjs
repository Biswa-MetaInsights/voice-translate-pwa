import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { extname, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import translate from './api/translate.js';
import speak from './api/speak.js';
import transcriptionToken from './api/transcription-token.js';
import conversationSummary from './api/conversation-summary.js';
import feedbackNotification from './api/feedback-notification.js';

const dist = fileURLToPath(new URL('./dist', import.meta.url));
const routes = new Map(Object.entries({
  '/api/translate': translate,
  '/api/speak': speak,
  '/api/transcription-token': transcriptionToken,
  '/api/conversation-summary': conversationSummary,
  '/api/feedback-notification': feedbackNotification,
}));
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
};
const MAX_JSON_BYTES = 1024 * 1024;

function json(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_JSON_BYTES) throw Object.assign(new Error('Request too large'), { status: 413 });
    chunks.push(chunk);
  }
  if (!size) return undefined;
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
    throw Object.assign(new Error('Expected a JSON request'), { status: 415 });
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('Invalid JSON'), { status: 400 });
  }
}

async function serveAsset(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return json(res, 405, { error: 'Method not allowed' });
  }
  const file = resolve(dist, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!file.startsWith(dist + sep) || pathname.includes('\\') || pathname.split('/').some(part => part.startsWith('.'))) {
    return json(res, 404, { error: 'Not found' });
  }
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return json(res, 404, { error: 'Not found' });
  res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
  res.setHeader('Content-Length', info.size);
  res.setHeader('Cache-Control', pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
  if (req.method === 'HEAD') return res.end();
  await pipeline(createReadStream(file), res);
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
    catch { return json(res, 400, { error: 'Invalid request URL' }); }
    if (pathname === '/healthz' && req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store');
      return json(res, 200, { status: 'ok' });
    }
    const handler = routes.get(pathname);
    if (handler) {
      // A trusted, local reverse proxy must overwrite this dedicated header.
      const forwarded = req.headers['x-voicetranslator-client-ip'];
      delete req.headers['x-forwarded-for'];
      if (process.env.TRUST_VT_REVERSE_PROXY === '1' && typeof forwarded === 'string' && isIP(forwarded)) {
        req.headers['x-forwarded-for'] = forwarded;
      }
      if (req.method === 'POST') req.body = await readJson(req);
      res.status = status => { res.statusCode = status; return res; };
      res.json = data => json(res, res.statusCode, data);
      res.send = data => res.end(data);
      return await handler(req, res);
    }
    if (pathname.startsWith('/api/')) return json(res, 404, { error: 'Not found' });
    return await serveAsset(req, res, pathname);
  } catch (error) {
    if (res.destroyed) return;
    if (res.headersSent) return res.destroy();
    if (error.status === 413) res.setHeader('Connection', 'close');
    if (!error.status) console.error('HTTP request failed', error.name);
    return json(res, error.status || 500, { error: error.status ? error.message : 'Server error' });
  }
});

// The serverless rate-limit maps need periodic cleanup in a persistent process.
setInterval(() => {
  const oldest = Date.now() - 60_000;
  for (const buckets of [globalThis.__voiceTranslateRateBuckets, globalThis.__voiceTranslateTokenBuckets]) {
    for (const [key, bucket] of buckets || []) {
      if (bucket.startedAt <= oldest) buckets.delete(key);
    }
  }
}, 60_000).unref();

server.listen(Number(process.env.PORT || '8780'), process.env.HOST || '127.0.0.1', () => {
  console.log('VoiceTranslator listening on port', server.address().port);
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close());
}

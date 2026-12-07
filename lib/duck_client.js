'use strict';
// A single, testable Duck.ai transport. Kept separate from Telegram orchestration.
// This is an unofficial integration: upstream can reject cloud IPs or rate-limit.
const crypto = require('node:crypto');

const DEFAULT_BASE = 'https://duck.ai';
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const BLOCKED = new Set([401, 403, 418, 429]);
const MAX_HISTORY = 24;
const MAX_PROMPT = 100000;
const MAX_EVENTS = 350;
const MAX_STREAM_BYTES = 14 * 1024 * 1024;

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64');
}
function cleanHistory(history) {
  if (!Array.isArray(history)) return [];
  return history.slice(-MAX_HISTORY).filter(x => x && ['user','assistant'].includes(x.role)).map(x => {
    if (x.role === 'user' && Array.isArray(x.content)) {
      const parts = x.content.filter(p => p && p.type === 'text' && typeof p.text === 'string')
        .slice(0, 8).map(p => ({ type: 'text', text: p.text.slice(0, MAX_PROMPT) }));
      return { role: x.role, content: parts.length ? parts : [{ type: 'text', text: '...' }] };
    }
    return { role: x.role, content: typeof x.content === 'string' ? x.content.slice(0, MAX_PROMPT) : '' };
  });
}
function requestBody(body) {
  const model = typeof body.model === 'string' && body.model.length < 120 ? body.model : 'gpt-6-luna';
  const content = [{ type: 'text', text: String(body.prompt || '').slice(0, MAX_PROMPT)
    + String(body.prompt_extra || '').slice(0, MAX_PROMPT) }];
  if (Array.isArray(body.images)) content.push(...body.images.slice(0, 4));
  const result = {
    model,
    messages: [...cleanHistory(body.history), { role: 'user', content }],
    canUseTools: model !== 'mistral-small-2603',
    reasoningEffort: model === 'tinfoil/gpt-oss-120b' ? 'low' : 'none',
    canUseApproxLocation: null,
    canDelegateImageGeneration: null,
    canShowGreeting: false,
  };
  if (body.draw) result.metadata = { toolChoice: { GenerateImage: true } };
  return result;
}
function parseSseLine(line) {
  line = line.trim();
  if (!line.startsWith('data:')) return null;
  const raw = line.slice(5).trim();
  if (!raw || raw.startsWith('[')) return null;
  let v;
  try { v = JSON.parse(raw); } catch { return null; }
  if (!v || typeof v !== 'object') return null;
  if (v.action === 'error') return { kind: 'error', value: 'Upstream stream error',
    status: Number.isInteger(v.status) && v.status >= 400 && v.status <= 599 ? v.status : 502,
    code: providerCode(v) || 'STREAM_ERROR' };
  if (typeof v.message === 'string' && v.message) return { kind: 'message', value: v.message };
  if (v.role === 'tool-invocation') return { kind: 'tool', value: { toolName: v.toolName, state: v.state, toolArguments: v.toolArguments } };
  if (v.role === 'ui-component' && v.name === 'generate-image') {
    const d = v.data || {};
    if (d.type === 'image-title') return { kind: 'image_title', value: String(d.title || '') };
    if (d.type === 'image-partial' || d.status === 'partial') return { kind: 'image_partial', value: d };
    if (d.status === 'success' && d.b64Image) return {
      kind: 'image', value: { b64: d.b64Image, width: d.width, height: d.height, format: d.format || 'jpeg' }
    };
  }
  return null;
}
async function readEvents(response) {
  if (!response.body) return [];
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buffer = '', totalBytes = 0;
  const events = [];
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      totalBytes += part.value.byteLength;
      if (totalBytes > MAX_STREAM_BYTES) throw Error('Stream size limit exceeded');
      buffer += decoder.decode(part.value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      if (buffer.length > MAX_STREAM_BYTES) throw Error('Oversize SSE line');
      for (const line of lines) {
        const event = parseSseLine(line.trim());
        if (event) events.push(event);
        if (events.length > MAX_EVENTS) throw Error('Stream event limit exceeded');
      }
    }
    const last = parseSseLine((buffer + decoder.decode()).trim());
    if (last) events.push(last);
    return events;
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
function parseCookies(headers, jar) {
  const values = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    : [headers.get('set-cookie')].filter(Boolean);
  for (const raw of values) {
    const first = raw.split(';')[0], index = first.indexOf('=');
    if (index > 0) jar.set(first.slice(0, index).trim(), first.slice(index + 1).trim());
  }
}
function cookieHeader(jar) { return [...jar].map(([key, value]) => key + '=' + value).join('; '); }
function extractVersion(html) {
  return (html.match(/data-version-tag="([^"]*)"/)?.[1] || 'dev') + '-'
    + (html.match(/data-version-sha="([^"]*)"/)?.[1] || 'hash');
}
function solveProof(solved, base) {
  if (!solved || !Array.isArray(solved.client_hashes)) throw Error('Invalid challenge response');
  const proof = { ...solved,
    client_hashes: solved.client_hashes.map(x => crypto.createHash('sha256').update(x).digest('base64')),
    meta: { ...(solved.meta || {}), origin: base,
      stack: 'Error\nat l (https://duck.ai/dist/duckai-dist/entry.duckai.js:2:2129171)\nat async https://duck.ai/dist/duckai-dist/entry.duckai.js:2:1859809',
      duration: '58' }
  };
  return encode(proof);
}
function providerCode(payload) {
  for (const candidate of [payload?.type, payload?.code]) {
    if (typeof candidate === 'string' && /^ERR_[A-Z0-9_]{1,75}$/.test(candidate)) return candidate;
  }
  return null;
}
function retryAfter(headers, now = Date.now()) {
  const raw = headers?.get('retry-after')?.trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    return Number.isSafeInteger(n) ? n : null;
  }
  const time = Date.parse(raw);
  return Number.isFinite(time) ? Math.max(0, Math.ceil((time - now) / 1000)) : null;
}
function rejectResult(response, payload, now = Date.now()) {
  const status = response.status;
  return { ok: false, status, code: providerCode(payload) || 'UPSTREAM_ERROR', retry_after: retryAfter(response.headers, now) };
}
async function rejection(response, now) {
  let payload = null;
  try {
    const raw = (await response.text()).slice(0, 4096);
    payload = JSON.parse(raw);
  } catch { /* Upstream returned no structured rejection. */ }
  return rejectResult(response, payload, now);
}
function proxyFetch() {
  const url = (process.env.DUCK_PROXY || '').trim();
  if (!url) return fetch;
  const { ProxyAgent, fetch: undiciFetch } = require('undici');
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw Error('DUCK_PROXY must be HTTP(S)');
  const dispatcher = new ProxyAgent(url);
  return (destination, options) => undiciFetch(destination, { ...options, dispatcher });
}

function createTransport({ fetchFn, solver, base = DEFAULT_BASE, ua = DEFAULT_UA, now = Date.now, cooldownMs = 90000 } = {}) {
  const request = fetchFn || proxyFetch();
  // Load jsdom only when the live transport actually needs to solve a challenge.
  const challengeSolver = solver || (async (src, userAgent) => require('../jsa_jsdom').solveChallenge(src, userAgent));
  const state = { feVersion: '', proof: '', cookies: new Map(), blockedUntil: 0 };
  let lastRejection = null;
  let handshakePromise = null;
  let inFlight = Promise.resolve();
  const headers = () => ({ 'User-Agent': ua, 'Accept-Language': 'en-US,en;q=0.9' });
  async function send(path, options) {
    const response = await request(base + path, options);
    parseCookies(response.headers, state.cookies);
    return response;
  }
  async function handshake() {
    if (handshakePromise) return handshakePromise;
    handshakePromise = (async () => {
      const bootstrap = await send('/', { headers: headers(), signal: AbortSignal.timeout(15000) });
      if (!bootstrap.ok) return { ...await rejection(bootstrap, now()), stage: 'bootstrap' };
      state.feVersion = extractVersion(await bootstrap.text());
      const status = await send('/duckchat/v1/status', {
        headers: { ...headers(), 'x-vqd-accept': '1', 'Cache-Control': 'no-store',
          'x-fe-version': state.feVersion, Origin: base, Referer: base + '/',
          ...(cookieHeader(state.cookies) ? { Cookie: cookieHeader(state.cookies) } : {}) },
        signal: AbortSignal.timeout(15000)
      });
      const rawChallenge = status.headers.get('x-vqd-hash-1');
      if (!status.ok) return { ...await rejection(status, now()), stage: 'status' };
      if (!rawChallenge) return { ok: false, status: 502, code: 'MISSING_SESSION', stage: 'status', retry_after: null };
      const decoded = Buffer.from(rawChallenge, 'base64').toString('utf8');
      state.proof = solveProof(await challengeSolver(decoded, ua), base);
    })();
    try { return await handshakePromise; } finally { handshakePromise = null; }
  }
  function recordRejection(result) {
    if (BLOCKED.has(result.status) || result.code === 'ERR_BN_LIMIT') {
      state.blockedUntil = now() + Math.max((result.retry_after || 0) * 1000, cooldownMs);
      lastRejection = result;
      state.proof = '';
    }
    console.warn('duck_upstream_rejected', JSON.stringify({ status: result.status, type: result.code,
      stage: result.stage, retry_after: result.retry_after ?? null }));
    return result;
  }
  async function execute(body = {}) {
    const remaining = state.blockedUntil - now();
    if (remaining > 0) return { ok: false, status: lastRejection?.status || 429, code: 'PROVIDER_COOLDOWN',
      cause: lastRejection?.code, retry_after: null, local_wait: Math.ceil(remaining / 1000) };
    if (!state.proof) {
      const failure = await handshake();
      if (failure) return recordRejection(failure);
    }
    const response = await send('/duckchat/v1/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream',
        Origin: base, Referer: base + '/', ...headers(), 'x-fe-version': state.feVersion,
        'x-fe-signals': encode({ start: now(), events: [{ name: 'action', delta: 1200, trusted: true }], end: 1500 }),
        'X-Vqd-Hash-1': state.proof,
        ...(cookieHeader(state.cookies) ? { Cookie: cookieHeader(state.cookies) } : {}) },
      body: JSON.stringify(requestBody(body)), signal: AbortSignal.timeout(45000),
    });
    const next = response.headers.get('x-vqd-hash-1');
    if (next) {
      try { state.proof = solveProof(await challengeSolver(Buffer.from(next, 'base64').toString('utf8'), ua), base); }
      catch { state.proof = ''; }
    }
    if (response.status === 200) {
      const events = await readEvents(response);
      const error = events.find(x => x.kind === 'error');
      if (error) return recordRejection({ ok: false, status: error.status, code: error.code,
        retry_after: retryAfter(response.headers, now()), stage: 'stream' });
      if (!events.some(x => x.kind === 'message' || x.kind === 'image')) return { ok: false, status: 502, code: 'EMPTY_RESPONSE', stage: 'stream', retry_after: null };
      return { ok: true, events };
    }
    const rejected = await rejection(response, now());
    if (!next) state.proof = '';
    return recordRejection({ ...rejected, stage: 'chat' });
  }
  // Serialize access to this transport's state, never share proof or cookies
  // between concurrent requests. Each serverless instance can have its own state.
  function chat(body) {
    const result = inFlight.then(() => execute(body));
    inFlight = result.then(() => undefined, () => undefined);
    return result;
  }
  return { chat, inspect: () => ({ blocked: state.blockedUntil > now(), sessionReady: !!state.proof }) };
}
module.exports = { createTransport, cleanHistory, requestBody, parseSseLine, readEvents, rejectResult };

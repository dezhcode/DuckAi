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
    const content = typeof x.content === 'string'
      ? x.content.slice(0, MAX_PROMPT)
      : Array.isArray(x.content)
        ? x.content.filter(p => p && p.type === 'text' && typeof p.text === 'string')
          .slice(0, 8).map(p => ({ type: 'text', text: p.text.slice(0, MAX_PROMPT) }))
        : '';
    return { role: x.role, content };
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
  if (!line.startsWith('data: ')) return null;
  const raw = line.slice(6).trim();
  if (!raw || raw.startsWith('[')) return null;
  let v;
  try { v = JSON.parse(raw); } catch { return null; }
  if (v.action === 'error') return { kind: 'error', value: 'Upstream stream error' };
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
      if (buffer.length > 1024 * 1024) throw Error('Oversize SSE line');
      for (const line of lines) {
        const event = parseSseLine(line.trim());
        if (event) events.push(event);
        if (events.length > MAX_EVENTS) throw Error('Stream event limit exceeded');
      }
    }
    const last = parseSseLine((buffer + decoder.decode()).trim());
    if (last) events.push(last);
    return events;
  } finally { reader.releaseLock(); }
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
function rejectResult(response, payload) {
  const type = typeof payload?.type === 'string' && /^ERR_[A-Z0-9_]{1,75}$/.test(payload.type)
    ? payload.type : null;
  const status = response.status;
  const retryRaw = response.headers.get('retry-after');
  const retry = retryRaw && /^\d{1,5}$/.test(retryRaw) ? Math.min(Number(retryRaw), 3600) : null;
  return { ok: false, status, code: type || (status === 418 ? 'ERR_CHALLENGE' : 'UPSTREAM_ERROR'), retry_after: retry };
}
async function rejection(response) {
  let payload = null;
  try {
    const raw = (await response.text()).slice(0, 4096);
    payload = JSON.parse(raw);
  } catch { /* Upstream returned no structured rejection. */ }
  return rejectResult(response, payload);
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
      if (!bootstrap.ok) throw Error('Duck bootstrap failed: ' + bootstrap.status);
      state.feVersion = extractVersion(await bootstrap.text());
      const status = await send('/duckchat/v1/status', {
        headers: { ...headers(), 'x-vqd-accept': '1', 'Cache-Control': 'no-store',
          'x-fe-version': state.feVersion, Origin: base, Referer: base + '/',
          ...(cookieHeader(state.cookies) ? { Cookie: cookieHeader(state.cookies) } : {}) },
        signal: AbortSignal.timeout(15000)
      });
      const rawChallenge = status.headers.get('x-vqd-hash-1');
      if (!status.ok || !rawChallenge) throw Error('Duck status handshake failed: ' + status.status);
      const decoded = Buffer.from(rawChallenge, 'base64').toString('utf8');
      state.proof = solveProof(await challengeSolver(decoded, ua), base);
    })();
    try { await handshakePromise; } finally { handshakePromise = null; }
  }
  async function execute(body = {}) {
    const remaining = state.blockedUntil - now();
    if (remaining > 0) return { ok: false, status: 429, code: 'PROVIDER_COOLDOWN', retry_after: Math.ceil(remaining / 1000) };
    if (!state.proof) await handshake();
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
      if (events.some(x => x.kind === 'error')) return { ok: false, status: 502, code: 'STREAM_ERROR' };
      return { ok: true, events };
    }
    const rejected = await rejection(response);
    if (!next) state.proof = '';
    if (BLOCKED.has(rejected.status) || rejected.code === 'ERR_BN_LIMIT') {
      state.blockedUntil = now() + Math.max((rejected.retry_after || 0) * 1000, cooldownMs);
    }
    console.warn('duck_upstream_rejected', JSON.stringify({
      status: rejected.status, type: rejected.code, cooldown: rejected.retry_after || 0
    }));
    return rejected;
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

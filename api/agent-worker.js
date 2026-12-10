'use strict';

const {createHash, timingSafeEqual} = require('node:crypto');
const {Receiver} = require('@upstash/qstash');
const {createBot, createTelegram, createStore} = require('../lib/telegram_node');
const {createWebServiceClient} = require('../lib/web_service_client');

const workerEvent = '{"event":"trump-agent-tick"}';

function validAuthorization(secret, header) {
  if (!secret || typeof header !== 'string' || header.length > 4096) return false;
  const digest = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest('Bearer ' + secret), digest(header));
}

function qstashReceiver() {
  const currentSigningKey = process.env.QSTASH_CURRENT_SIGNING_KEY;
  const nextSigningKey = process.env.QSTASH_NEXT_SIGNING_KEY;
  if (currentSigningKey && nextSigningKey) return new Receiver({currentSigningKey, nextSigningKey});
}

async function signedTick(req, receiver, url) {
  const signature = req.headers?.['upstash-signature'];
  if (!receiver || !url || req.method !== 'POST' || typeof signature !== 'string' || signature.length > 4096) return false;
  try {
    let body;
    if (Buffer.isBuffer(req.body)) body = req.body.toString('utf8');
    else if (typeof req.body === 'string') body = req.body;
    else if (req.body && typeof req.body === 'object') body = JSON.stringify(req.body);
    else if (req[Symbol.asyncIterator]) {
      const parts = [];
      let size = 0;
      for await (const chunk of req) {
        size += Buffer.byteLength(chunk);
        if (size > 128) return false;
        parts.push(Buffer.from(chunk));
      }
      body = Buffer.concat(parts).toString('utf8');
    }
    if (body !== workerEvent) return false;
    return await receiver.verify({signature, body, url});
  } catch {
    return false;
  }
}

function makeWorker({
  secret = process.env.AGENT_WORKER_SECRET || process.env.CRON_SECRET,
  token = process.env.TELEGRAM_BOT_TOKEN,
  url = process.env.AGENT_WORKER_URL,
  receiver = qstashReceiver(),
  bot
} = {}) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ok: false});
    if (!validAuthorization(secret, req.headers?.authorization) && !await signedTick(req, receiver, url)) {
      return res.status(401).json({ok: false});
    }
    try {
      if (!bot) {
        const store = createStore();
        if (!token || !store.remote) return res.status(503).json({ok: false});
        bot = createBot({telegram: createTelegram(token), transport: createWebServiceClient(), store});
      }
      const outcome = await bot.runAgentWorker();
      return res.status(outcome.errors ? 503 : 200).json({ok: !outcome.errors, ...outcome});
    } catch (error) {
      console.warn('trump_agent_worker_error', error?.name || 'Error');
      return res.status(500).json({ok: false});
    }
  };
}

module.exports = makeWorker();
module.exports.makeWorker = makeWorker;

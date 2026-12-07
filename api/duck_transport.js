'use strict';
const crypto = require('node:crypto');
const { createTransport } = require('./duck_client_v2');

// All model traffic stays with Duck.ai. No provider fallbacks.
// The Telegram token is only used as a shared secret on the internal bridge.
const transport = createTransport();

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const token = process.env.TELEGRAM_BOT_TOKEN || '';
  const supplied = req.headers?.['x-duckai-transport'];
  const expected = crypto.createHash('sha256').update(token + 'duckai-transport').digest('hex');
  if (!token || typeof supplied !== 'string' || supplied.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    const result = await transport.chat(req.body || {});
    return res.status(result.ok ? 200 : 502).json(result);
  } catch (error) {
    // Do not leak prompts, provider responses, proxy credentials or tokens.
    console.error('duck_transport_exception', error?.name || 'UnknownError');
    return res.status(502).json({ ok: false, status: 502, code: 'TRANSPORT_ERROR' });
  }
};

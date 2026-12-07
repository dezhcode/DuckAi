'use strict';
// Manual one-shot smoke test of Duck.ai. Run only on an explicit CI trigger.
// No Telegram credentials, no retries, and no response text in logs.
const { createTransport } = require('../api/duck_client_v2');
(async () => {
  const client = createTransport();
  try {
    const result = await client.chat({ prompt: 'Reply with OK only.', model: 'gpt-6-luna' });
    const text = result.ok ? result.events.filter(e => e.kind === 'message').map(e => e.value).join('') : '';
    console.log('duck_smoke_result', JSON.stringify({
      success: Boolean(result.ok && text.trim()),
      status: result.ok ? 200 : result.status,
      providerCode: result.ok ? null : result.code,
      hasAnswer: Boolean(text.trim())
    }));
    if (!result.ok || !text.trim()) process.exitCode = 1;
  } catch (error) {
    console.error('duck_smoke_exception', error?.name || 'UnknownError');
    process.exitCode = 2;
  }
})();

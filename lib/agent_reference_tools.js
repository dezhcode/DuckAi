'use strict';

const {createTwoFilesPatch} = require('diff');

async function githubJSON(path, fetchFn) {
  const response = await fetchFn('https://api.github.com/repos/' + path, {
    headers: {Accept: 'application/vnd.github+json', 'User-Agent': 'Trump-Telegram'},
    redirect: 'error', signal: AbortSignal.timeout(8000)
  });
  if (response.status === 404) return null;
  if (!response.ok || !response.body) throw new Error('GitHub unavailable');
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 800_000) throw new Error('GitHub response too large');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function publicRepository(value, fetchFn = fetch) {
  if (!/^[a-z\d][a-z\d-]{0,38}\/[a-z\d._-]{1,100}$/i.test(value) ||
      /\/(?:\.|\.\.)$/.test(value)) return 'نمونه فرمان\n/repo dezhcode/DuckAi';
  const details = await githubJSON(value, fetchFn);
  if (!details || details.private) return 'مخزن عمومی پیدا نشد.';
  const release = await githubJSON(value + '/releases/latest', fetchFn).catch(() => null);
  return [
    details.full_name || value,
    String(details.description || '').slice(0, 500),
    'شاخه اصلی ' + (details.default_branch || 'نامشخص'),
    'زبان ' + (details.language || 'نامشخص'),
    'ستاره ها ' + (details.stargazers_count || 0),
    release?.tag_name ? 'آخرین انتشار ' + String(release.tag_name).slice(0, 160) : '',
    'https://github.com/' + value
  ].filter(Boolean).join('\n');
}

async function textFile(telegram, item) {
  if (!/\.(?:txt|md|csv|json|xml|ya?ml|py|js|ts|html|css|log)$/i.test(item.originalName || item.name)) {
    throw new Error('Expected a plain text file');
  }
  const bytes = await telegram.download({file_id: item.fileId, file_size: item.size}, 64 * 1024);
  if (bytes.includes(0)) throw new Error('Expected a plain text file');
  return new TextDecoder('utf-8', {fatal: true}).decode(bytes).replace(/\r\n/g, '\n');
}

function compareText(left, right, a, b) {
  if (a === b) return '';
  const patch = createTwoFilesPatch(left, right, a, b, '', '', {timeout: 750});
  if (typeof patch !== 'string' || patch.length > 140_000) throw new Error('File comparison timed out');
  return patch;
}

module.exports = {publicRepository, textFile, compareText};

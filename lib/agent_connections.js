'use strict';

const {remoteJSON} = require('./agent_web_tools');

const token = (name, env) => String(env[name] || '').trim();
const bearer = value => ({Authorization: 'Bearer ' + value, Accept: 'application/json'});
const connectorSpecs = {
  github: {key: 'TRUMP_GITHUB_TOKEN', url: 'https://api.github.com/user/repos?per_page=10&sort=updated',
    list: data => data.map(v => v.full_name)},
  gmail: {key: 'TRUMP_GMAIL_ACCESS_TOKEN', url: 'https://gmail.googleapis.com/gmail/v1/users/me/labels',
    list: data => data.labels?.map(v => v.name)},
  notion: {key: 'TRUMP_NOTION_TOKEN', url: 'https://api.notion.com/v1/users/me',
    headers: {'Notion-Version': '2022-06-28'}, list: data => [data.name || data.bot?.workspace_name || data.type]},
  slack: {key: 'TRUMP_SLACK_TOKEN', url: 'https://slack.com/api/conversations.list?types=public_channel&limit=15',
    list: data => {if (!data.ok) throw Error('Slack scope unavailable'); return data.channels?.map(v => v.name);}},
  discord: {key: 'TRUMP_DISCORD_BOT_TOKEN', url: 'https://discord.com/api/v10/users/@me/guilds?limit=15',
    auth: value => ({Authorization: 'Bot ' + value}), list: data => data.map(v => v.name)},
  todoist: {key: 'TRUMP_TODOIST_TOKEN', url: 'https://api.todoist.com/api/v1/tasks?limit=10',
    list: data => data.results?.map(v => v.content)},
  trello: {key: 'TRUMP_TRELLO_TOKEN', extra: 'TRUMP_TRELLO_KEY',
    url: (value, extra) => 'https://api.trello.com/1/members/me/boards?' + new URLSearchParams({key: extra, token: value, fields: 'name', filter: 'open'}),
    auth: () => ({}), list: data => data.map(v => v.name)},
  gcal: {key: 'TRUMP_GOOGLE_CALENDAR_ACCESS_TOKEN', url: 'https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=10&singleEvents=true',
    list: data => data.items?.map(v => [v.start?.dateTime || v.start?.date, v.summary].filter(Boolean).join(' · '))}
};

function connectionStatus(env = process.env) {
  return Object.entries(connectorSpecs).map(([name, spec]) => ({
    name, ready: Boolean(token(spec.key, env) && (!spec.extra || token(spec.extra, env)))
  })).concat({name: 'speech', ready: Boolean(token('TRUMP_AUDIO_OPENAI_KEY', env))});
}

async function readConnection(name, env = process.env, fetchFn = fetch) {
  if (!Object.hasOwn(connectorSpecs, name)) throw new Error('Unknown connector');
  const spec = connectorSpecs[name];
  const secret = token(spec.key, env);
  const extra = spec.extra ? token(spec.extra, env) : '';
  if (!secret || (spec.extra && !extra)) return null;
  const url = typeof spec.url === 'function' ? spec.url(secret, extra) : spec.url;
  const headers = {...(spec.auth || bearer)(secret), ...spec.headers};
  const data = await remoteJSON(url, {fetchFn, headers});
  return (spec.list(data) || []).filter(Boolean).slice(0, 15).map(item => String(item).slice(0, 240));
}

async function audioRequest(action, input, env = process.env, fetchFn = fetch) {
  const secret = token('TRUMP_AUDIO_OPENAI_KEY', env);
  if (!secret) return null;
  const transcribe = action === 'transcribe';
  const headers = bearer(secret);
  const endpoint = transcribe ? 'transcriptions' : 'speech';
  let body;
  if (transcribe) {
    const extension = input.name.match(/\.(mp3|mp4|m4a|ogg|opus|wav|webm|mpeg)$/i)?.[1].toLowerCase();
    if (!extension || input.bytes.length > 2 * 1024 * 1024) throw Error('Unsupported audio attachment');
    body = new FormData();
    body.append('file', new Blob([input.bytes]), extension === 'opus' ? 'voice.ogg' : 'voice.' + extension);
    body.append('model', 'whisper-1');
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({model: 'tts-1', voice: 'alloy', input: input.slice(0, 2000), response_format: 'mp3'});
  }
  const response = await fetchFn('https://api.openai.com/v1/audio/' + endpoint, {
    method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(25_000)
  });
  const reader = response.body?.getReader();
  if (!response.ok || !reader) {
    await reader?.cancel().catch(() => {});
    throw Error('Audio service unavailable');
  }
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 2_500_000) throw Error('Audio response exceeds limit');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = Buffer.concat(chunks);
  return transcribe ? String(JSON.parse(bytes.toString('utf8')).text || '').slice(0, 8000) : bytes;
}

module.exports = {connectionStatus, readConnection, audioRequest};

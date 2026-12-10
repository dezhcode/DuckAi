'use strict';

const {createHash, randomBytes} = require('node:crypto');
const {ownerIds} = require('./agent_workspace');

const cookieName = '__Host-trump_work';
const sessionSeconds = 8 * 3600;
const tokenPattern = /^[a-zA-Z\d_-]{43}$/;
const digest = value => createHash('sha256').update(value).digest('hex');
const random = () => randomBytes(32).toString('base64url');
const key = (category, token) => 'trump:console:' + category + ':' + digest(token);

function consoleOrigin(value = process.env.AGENT_CONSOLE_ORIGIN || 'https://duckai-telegram-bot.vercel.app') {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.origin !== value) throw Error('Invalid console origin');
  return url.origin;
}

async function issueLogin(store, owner) {
  if (!store.remote) return null;
  const code = random();
  await store.cmd('SET', key('login', code), owner, 'EX', 240);
  return consoleOrigin() + '/workspace/index.html#code=' + code;
}

function createConsoleAccess(store, owners = ownerIds()) {
  const allowed = new Set(owners.map(String));
  async function exchange(code) {
    if (!store.remote || !tokenPattern.test(code)) return null;
    const loginKey = key('login', code);
    const owner = await store.cmd('GET', loginKey);
    if (!allowed.has(owner) || !await store.replaceValue(loginKey, owner, 'used', 1)) return null;
    const session = random();
    await store.cmd('SET', key('session', session), owner, 'EX', sessionSeconds);
    return session;
  }

  async function owner(session) {
    if (!tokenPattern.test(session)) return null;
    const id = await store.cmd('GET', key('session', session));
    return allowed.has(id) ? id : null;
  }

  async function revoke(session) {
    if (tokenPattern.test(session)) await store.cmd('DEL', key('session', session));
  }
  return {exchange, owner, revoke};
}

function requestToken(headers) {
  const bearer = typeof headers.authorization === 'string' && headers.authorization.match(/^Bearer ([a-zA-Z\d_-]{43})$/)?.[1];
  if (bearer) return {value: bearer, bearer: true};
  const cookie = String(headers.cookie || '').split(';').map(item => item.trim()).find(item => item.startsWith(cookieName + '='));
  return {value: cookie?.slice(cookieName.length + 1) || '', bearer: false};
}

function sessionCookie(value) {
  return cookieName + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + (value ? sessionSeconds : 0);
}

module.exports = {createConsoleAccess, issueLogin, consoleOrigin, requestToken, sessionCookie};

'use strict';

const {randomUUID} = require('node:crypto');
const {createStore} = require('../lib/telegram_node');
const {createWebServiceClient} = require('../lib/web_service_client');
const {createWorkspaceStore, MAX_RECORDS} = require('../lib/agent_workspace');
const {createConsoleAccess, consoleOrigin, requestToken, sessionCookie} = require('../lib/agent_access');
const {createToolRunner} = require('../lib/agent_tools');
const {answerText, workspaceContext} = require('../lib/agent_jobs');
const {buildPersona} = require('../lib/trump_persona');
const {DEFAULT_MODEL, MODELS} = require('../lib/ai_service');
const {ATTACHMENT_LIMIT} = require('../lib/agent_content');

const sessionTurns = 10;

function parseFiles(raw) {
  if (!raw) return [];
  if (!Array.isArray(raw) || raw.length > 2 || raw.reduce((size, item) => size + (typeof item?.data === 'string' ? item.data.length : 10_000_000), 0) > 3_400_000) throw Error('Invalid uploads');
  return raw.map(file => {
    if (typeof file.name !== 'string' || !file.name || file.name.length > 160 ||
        !/^[a-zA-Z0-9+/]+={0,2}$/.test(file.data) || file.data.length % 4) throw Error('Invalid upload');
    const bytes = Buffer.from(file.data, 'base64');
    if (bytes.length > ATTACHMENT_LIMIT) throw Error('Upload exceeds limit');
    return {name: file.name.replace(/[\r\n/\\]/g, '_'), bytes};
  });
}

function makeHandler({store, transport, owners, productionOrigin = consoleOrigin()} = {}) {
  let access, data, runner;
  function start() {
    store ||= createStore();
    transport ||= createWebServiceClient();
    access ||= createConsoleAccess(store, owners);
    data ||= createWorkspaceStore(store);
    runner ||= createToolRunner({store, transport, data});
  }
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({error: 'method'});
    const headers = req.headers || {};
    start();
    const token = requestToken(headers);
    if (req.method === 'POST' && headers.origin && headers.origin !== productionOrigin) return res.status(403).json({error: 'origin'});
    try {
      if (!store.remote) return res.status(503).json({error: 'storage'});
      let body = {};
      if (req.method === 'POST') {
        try {body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;}
        catch {return res.status(400).json({error: 'request'});}
        if (!body || Array.isArray(body) || typeof body !== 'object') return res.status(400).json({error: 'request'});
      }
      if (body.action === 'login') {
        const session = await access.exchange(typeof body.code === 'string' ? body.code : '');
        if (!session) return res.status(401).json({error: 'login'});
        if (body.client === 'terminal' && !headers.origin) return res.status(200).json({session});
        res.setHeader('Set-Cookie', sessionCookie(session));
        return res.status(200).json({ok: true});
      }
      if (req.method === 'POST' && !token.bearer && headers.origin !== productionOrigin) return res.status(403).json({error: 'origin'});
      const owner = await access.owner(token.value);
      if (!owner) return res.status(401).json({error: 'login'});
      if (req.method === 'GET') {
        const state = await data.read(owner);
        return res.status(200).json({tools: runner.catalog(), models: MODELS, model: DEFAULT_MODEL,
          tasks: state.tasks.slice(-12).reverse().map(({id, status, prompt, result}) => ({id, status, prompt, result})),
          reminders: state.reminders.filter(item => item.status === 'scheduled').map(({id, text, due}) => ({id, text, due})),
          usage: state.usage, turns: state.consoleTurns || []});
      }
      if (body.action === 'logout') {
        await access.revoke(token.value);
        res.setHeader('Set-Cookie', sessionCookie(''));
        return res.status(200).json({ok: true});
      }
      const input = typeof body.input === 'string' ? body.input.trim() : '';
      const model = MODELS.includes(body.model) ? body.model : DEFAULT_MODEL;
      if (body.action === 'tool') {
        let files;
        try {files = parseFiles(body.files);}
        catch {return res.status(400).json({error: 'file'});}
        const result = await runner.run(owner, body.tool, input, files, model);
        const file = result.file;
        return res.status(200).json({text: result.text, ...(file ? {
          file: {filename: file.filename, mime: file.mime, data: file.bytes.toString('base64')}
        } : {})});
      }
      if (body.action === 'new') {
        await data.change(owner, state => {
          state.consoleTurns = [];
          state.consoleConversation = randomUUID();
          return true;
        });
        return res.status(200).json({ok: true});
      }
      if (body.action !== 'chat' || !input || input.length > 4000) return res.status(400).json({error: 'request'});
      if (await store.cmd('TTL', 'duckai:provider:cooldown') > 0) return res.status(429).json({error: 'busy'});
      const lease = randomUUID();
      if (await store.cmd('SET', 'duckai:v2:provider:lock', lease, 'NX', 'EX', 180) !== 'OK') return res.status(409).json({error: 'busy'});
      try {
        const state = await data.read(owner);
        const result = await transport.chat({model, prompt: input,
          history: [{role: 'user', content: buildPersona({group: false}) + workspaceContext(state)}, ...(state.consoleTurns || [])],
          signal: AbortSignal.timeout(50_000)});
        const answer = answerText(result);
        if (!answer) {
          if ([418, 429].includes(result?.status)) await store.setCooldown(Math.max(90, Number(result.retry_after) || 0));
          return res.status(502).json({error: 'ai'});
        }
        const accepted = await data.change(owner, current => {
          if (current.consoleConversation !== state.consoleConversation) return;
          current.consoleConversation ||= randomUUID();
          current.consoleTurns = [...(current.consoleTurns || []), {role: 'user', content: input}, {role: 'assistant', content: answer}].slice(-sessionTurns * 2);
          current.archive.push({conversation: current.consoleConversation, prompt: input.slice(0, 1500), answer: answer.slice(0, 2200)});
          current.archive = current.archive.slice(-MAX_RECORDS);
          current.usage.turns++;
          return true;
        });
        return accepted ? res.status(200).json({text: answer}) : res.status(409).json({error: 'reset'});
      } finally {
        await store.unlock(lease);
      }
    } catch (error) {
      console.warn('trump_console_error', error?.name || 'Error');
      return res.status(500).json({error: 'server'});
    }
  };
}

module.exports = makeHandler();
module.exports.makeHandler = makeHandler;

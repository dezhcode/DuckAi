'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash, createHmac} = require('node:crypto');
const {Receiver} = require('@upstash/qstash');
const {createBot, createStore} = require('../lib/telegram_node');
const {createWorkspaceStore, futureTime} = require('../lib/agent_workspace');
const {createDocument} = require('../lib/agent_documents');
const {makeWorker} = require('../api/agent-worker');

function fixture({chat, schedulerReady = false} = {}) {
  const output = [], requests = [], calls = [], files = [];
  let next = 1, time = Date.UTC(2026, 11, 10, 8);
  const store = createStore({url: '', token: '', now: () => time});
  const telegram = {
    send: async (...args) => output.push(args),
    call: async (method, payload) => {calls.push([method, payload]); return {message_id: 99};},
    file: async (...args) => files.push(args)
  };
  if (schedulerReady) store.remote = true;
  const transport = {chat: async request => {
    requests.push(request);
    return chat ? chat(request) : {ok: true, events: [{kind: 'message', value: 'نتیجه آزمایش'}]};
  }};
  const bot = createBot({telegram, transport, store, agentOptions: {owners: ['10'], now: () => time, schedulerReady}});
  const handle = (text, {owner = 10, id = owner, type = 'private'} = {}) => bot.handle({
    update_id: next,
    message: {chat: {id, type}, from: {id: owner}, message_id: next++, text}
  });
  return {bot, store, calls, output, files, requests, handle, advance: ms => {time += ms;}};
}

test('personal commands and callbacks are isolated from group chats and other private users', async () => {
  const f = fixture();
  await f.handle('/memory add private note', {id: -10, type: 'supergroup'});
  await f.handle('/memory add impostor note', {owner: 20});
  await f.bot.handle({update_id: 900, callback_query: {
    id: 'forged-button', from: {id: 20}, data: 'ta:moa:on',
    message: {chat: {id: 10, type: 'private'}, message_id: 12}
  }});
  await f.handle('/memory');
  assert.doesNotMatch(f.output.at(-1)[1], /private note|impostor note/);
  assert.equal(f.requests.length, 0);
  assert.equal(f.calls[0][0], 'answerCallbackQuery');
  assert.equal((await createWorkspaceStore(f.store).read('10')).settings.voting, false);
});

test('owner archive lets the user search, resume, and delete a prior thread', async () => {
  const f = fixture();
  await f.handle('/memory add کاربر سازنده بازی است');
  await f.handle('پرسش خاص درباره کویر');
  assert.match(f.requests[0].history[0].content, /سازنده بازی/);
  await f.handle('/new');
  await f.handle('/search کویر');
  const id = f.output.at(-1)[1].match(/^[a-f0-9]{12}/)[0];
  await f.handle('/resume ' + id);
  assert.match(f.output.at(-1)[1], /نتیجه آزمایش/);
  await f.handle('/clear');
  await f.handle('/search کویر');
  assert.match(f.output.at(-1)[1], /موردی پیدا نشد/);
});

test('task requires approval, runs once concurrently, and produces an actual document', async () => {
  const f = fixture();
  await f.handle('/queue docx: یک گزارش کوتاه');
  const id = f.output.at(-1)[1].match(/[a-f0-9]{12}/)[0];
  await f.handle('/tasks run ' + id);
  assert.equal(f.requests.length, 0);
  await f.handle('/approve ' + id);
  await Promise.all([f.handle('/tasks run ' + id), f.handle('/tasks run ' + id)]);
  assert.equal(f.requests.length, 1);
  assert.equal(f.files.length, 1);
  assert.equal(f.files[0][4], 'trump.docx');
  assert.equal(f.files[0][3].subarray(0, 2).toString(), 'PK');
  assert.ok(f.calls.some(([method]) => method === 'editMessageText'));
});

test('stop fences an in-flight model reply before delivery to Telegram', async () => {
  let start, resolve;
  const started = new Promise(done => {start = done;});
  const response = new Promise(done => {resolve = done;});
  const f = fixture({chat: () => {start(); return response;}});
  await f.handle('/queue گزارش');
  const id = f.output.at(-1)[1].match(/[a-f0-9]{12}/)[0];
  await f.handle('/approve ' + id);
  const running = f.handle('/tasks run ' + id);
  await started;
  await f.handle('/cancel ' + id);
  resolve({ok: true, events: [{kind: 'message', value: 'should not arrive'}]});
  await running;
  assert.ok(!f.output.some(([, text]) => text.includes('should not arrive')));
  assert.equal((await createWorkspaceStore(f.store).read('10')).tasks[0].status, 'cancelled');
});

test('concurrent scheduler invocations deliver a Tehran-time reminder once', async () => {
  const f = fixture({schedulerReady: true});
  await f.handle('/reminders add 2026-12-10 11:35 daily نمونه');
  f.advance(5 * 60_000);
  const outcomes = await Promise.all([f.bot.runAgentWorker(), f.bot.runAgentWorker()]);
  assert.equal(outcomes.reduce((total, item) => total + item.reminders, 0), 1);
  assert.equal(f.output.filter(([, message]) => message === 'یادآوری\nنمونه').length, 1);
  assert.equal(futureTime('2026-02-30', '12:00', Date.UTC(2026, 0, 1)), null);
  assert.equal(futureTime('2026-01-06', '24:00', Date.UTC(2026, 0, 1)), null);
});

test('worker authenticates the exact scheduled event and URL', async () => {
  const key = 'unit-test-key-used-only-locally';
  const url = 'https://example.test/api/agent-worker';
  const body = '{"event":"trump-agent-tick"}';
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = {iss: 'Upstash', sub: url, nbf: now, exp: now + 60, body: createHash('sha256').update(body).digest('base64url')};
  const unsigned = encode({alg: 'HS256'}) + '.' + encode(payload);
  const signature = unsigned + '.' + createHmac('sha256', key).update(unsigned).digest('base64url');
  const receiver = new Receiver({currentSigningKey: key, nextSigningKey: key});
  let calls = 0;
  const handler = makeWorker({secret: 'test-manual', url, receiver, bot: {
    runAgentWorker: async () => {calls++; return {errors: 0, reminders: 0};}
  }});
  const res = {setHeader() {}, status(status) {this.code = status; return this;}, json() {}};
  await handler({method: 'POST', headers: {'upstash-signature': signature}, body: 'altered'}, res);
  assert.equal(res.code, 401);
  await handler({method: 'POST', headers: {'upstash-signature': signature}, body}, res);
  assert.equal(res.code, 200);
  await handler({method: 'GET', headers: {authorization: 'Bearer test-manual'}}, res);
  assert.equal(res.code, 200);
  assert.equal(calls, 2);
});

test('creates Office and PDF buffers from Persian input', async () => {
  for (const format of ['pdf', 'pptx', 'xlsx', 'docx']) {
    const {bytes} = await createDocument(format, 'نام,نام خانوادگی\nآرش,کویرسوار');
    assert.equal(bytes.subarray(0, format === 'pdf' ? 4 : 2).toString(), format === 'pdf' ? '%PDF' : 'PK');
  }
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {DatabaseSync} = require('node:sqlite');
const {mkdtemp, readFile, rm} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {createStore, createBot} = require('../lib/telegram_node');
const {createDocument} = require('../lib/agent_documents');
const {documentText, series, statistics} = require('../lib/agent_content');
const {inspection, readSQLite} = require('../lib/agent_inspections');
const {publicAddress, publicURL, readPage, stockPrices} = require('../lib/agent_web_tools');
const {readConnection} = require('../lib/agent_connections');
const {manageWatch, scanWatch} = require('../lib/agent_watches');
const {createConsoleAccess, issueLogin} = require('../lib/agent_access');
const {createWorkspaceStore} = require('../lib/agent_workspace');
const {makeHandler} = require('../api/agent-console');

const domain = 'https://duckai-telegram-bot.vercel.app';
const owner = '42';
const response = () => ({
  headers: {},
  setHeader(key, value) {this.headers[key] = value;},
  status(code) {this.code = code; return this;},
  json(body) {this.body = body; return this;}
});

function fixture() {
  const store = createStore({url: '', token: ''});
  store.remote = true;
  return {store, data: createWorkspaceStore(store)};
}

test('document extraction reads actual Word, Excel, PowerPoint and PDF files', async () => {
  for (const format of ['docx', 'xlsx', 'pptx', 'pdf']) {
    const file = await createDocument(format, 'Results,Number\nآرش,42\nSample,91');
    const found = await documentText({name: file.filename, bytes: file.bytes});
    assert.match(found, /Sample/);
    assert.match(found, /42/);
    if (format !== 'pdf') assert.match(found, /آرش/);
  }
});

test('numeric input accepts Persian digits, creates statistics and rejects bad cells', () => {
  const result = statistics(series('عنوان,عدد\nبهمن,۲\nاسفند,۴\nفروردین,۶'));
  assert.deepEqual({n: result.count, mean: result.mean, next: result.next}, {n: 3, mean: 4, next: 8});
  assert.throws(() => series('نام,عدد\nاول,۲\nدوم,خراب'));
});

test('public page reader blocks non-public addresses and refuses redirects to private URLs', async () => {
  for (const address of ['127.1.2.3', '169.254.169.254', '10.0.0.1', '::1', '::ffff:192.168.0.1', 'fc00::1', '100.64.0.1']) {
    assert.equal(publicAddress(address), false, address);
  }
  assert.equal(publicAddress('8.8.8.8'), true);
  for (const address of ['https://127.1', 'file:///etc/passwd', 'https://priv.local', 'https://user@public.example.org', 'https://public.example.org:8443']) {
    assert.throws(() => publicURL(address), address);
  }
  const response = async () => new Response(null, {status: 302, headers: {location: 'https://127.1/'}});
  await assert.rejects(readPage('https://www.wikipedia.org/', response));
  const page = await readPage('https://www.wikipedia.org/', async () => new Response(
    '<html><title>Source</title><main><p>readable</p><script>bad()</script></main></html>',
    {headers: {'Content-Type': 'text/html'}}));
  assert.equal(page.text, 'readable');
});

test('stock queries match the exact symbol and never substitute a similar ticker', async () => {
  const source = async url => String(url).includes('GetInstrumentSearch')
    ? Response.json({instrumentSearch: [{insCode: '1001', lVal18AFC: 'فولاد2'}, {insCode: '1002', lVal18AFC: 'فولاد'}]})
    : Response.json({closingPriceInfo: {pClosing: String(url).endsWith('1002') ? 1123 : 3}});
  assert.match((await stockPrices('فولاد', source)).join('\n'), /۱٬۱۲۳/);
  await assert.rejects(stockPrices('فولاد3', source));
});

test('offline defensive reports aggregate without sending records outside the workspace', () => {
  const report = {bytes: Buffer.from('{"alert":{"category":"Policy"},"event_type":"alert"}\n{"event_type":"dns"}')};
  assert.match(inspection('suricata', report), /Policy · 1/);
  assert.match(inspection('suricata', report), /dns · 1/);
  const pcap = Buffer.alloc(43);
  pcap.writeUInt32BE(0xa1b2c3d4); pcap.writeUInt32BE(1, 20); pcap.writeUInt32BE(3, 32); pcap.writeUInt32BE(3, 36);
  assert.match(inspection('wireshark', {bytes: pcap}), /Packets · 1/);
});

test('SQLite runs an owner supplied bounded SELECT and rejects write statements', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'trump-test-'));
  try {
    const path = join(directory, 'test.sqlite');
    const db = new DatabaseSync(path);
    db.exec("CREATE TABLE tasks(item); INSERT INTO tasks VALUES ('sample')");
    db.close();
    const file = {bytes: await readFile(path)};
    assert.deepEqual(await readSQLite(file, 'SELECT * FROM tasks'), [{item: 'sample'}]);
    await assert.rejects(readSQLite(file, 'DELETE FROM tasks'));
    await assert.rejects(readSQLite(file, 'SELECT * FROM tasks; DELETE FROM tasks'));
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
});

test('price watches mark one delivery atomically across competing scheduler runs', async () => {
  const {store, data} = fixture();
  await manageWatch(data, owner, 'add usd above 100');
  const sends = [];
  const telegram = {send: async (...args) => sends.push(args)};
  const now = () => Date.parse('2026-12-10T12:00:00Z');
  const quotes = async () => [{code: 'usd', label: 'USD', price: 102, unit: 'تومان', updated: '2026-12-10 15:25:00'}];
  const options = {store, data, telegram, owners: [owner], quotes, now};
  const results = await Promise.all([scanWatch(options), scanWatch(options)]);
  assert.deepEqual(results.sort(), [0, 1]);
  assert.equal(sends[0][0], owner);
});

test('connection status never returns a token and reads only fixed GET endpoints', async () => {
  assert.equal(await readConnection('todoist', {}, async () => assert.fail('Unexpected network')), null);
  const read = await readConnection('todoist', {TRUMP_TODOIST_TOKEN: 'mock'}, async (url, options) => {
    assert.match(url, /^https:\/\/api\.todoist\.com\//);
    assert.equal(options.method, undefined);
    assert.equal(options.headers.Authorization, 'Bearer mock');
    return Response.json({results: [{content: 'private task'}]});
  });
  assert.deepEqual(read, ['private task']);
});

test('console links are single-use, owner bound and revocable', async () => {
  const {store} = fixture();
  const url = new URL(await issueLogin(store, owner));
  const code = new URLSearchParams(url.hash.slice(1)).get('code');
  const access = createConsoleAccess(store, [owner]);
  const results = await Promise.all([access.exchange(code), access.exchange(code)]);
  assert.equal(results.filter(Boolean).length, 1);
  const session = results.find(Boolean);
  assert.equal(await access.owner(session), owner);
  assert.equal(await createConsoleAccess(store, ['43']).owner(session), null);
  await access.revoke(session);
  assert.equal(await access.owner(session), null);
});

test('console authenticated action uses the same tool registry and rejects cross-origin writes', async () => {
  const {store} = fixture();
  const code = new URLSearchParams(new URL(await issueLogin(store, owner)).hash.slice(1)).get('code');
  const handler = makeHandler({store, owners: [owner], productionOrigin: domain, transport: {}});
  const login = response();
  await handler({method: 'POST', headers: {origin: domain}, body: {action: 'login', code}}, login);
  assert.equal(login.code, 200);
  assert.match(login.headers['Set-Cookie'], /HttpOnly; SameSite=Strict/);
  const cookie = login.headers['Set-Cookie'].split(';')[0];
  const bad = response();
  await handler({method: 'POST', headers: {origin: 'https://untrusted.example.org', cookie}, body: {action: 'new'}}, bad);
  assert.equal(bad.code, 403);
  const output = response();
  await handler({method: 'POST', headers: {origin: domain, cookie}, body: {action: 'tool', tool: 'qr', input: 'hello'}}, output);
  assert.equal(output.code, 200);
  assert.equal(output.body.file.mime, 'image/png');
  assert.equal(Buffer.from(output.body.file.data, 'base64').subarray(1, 4).toString(), 'PNG');
});

test('Telegram queues approved tools without invoking a model', async () => {
  const {store} = fixture();
  const results = [], files = [];
  const bot = createBot({store, agentOptions: {owners: [owner]}, transport: {chat: async () => assert.fail('QR used the model')},
    telegram: {send: async (...args) => results.push(args), call: async () => ({message_id: 88}), file: async (...args) => files.push(args)}});
  let message = 1;
  const post = text => bot.handle({update_id: message, message: {from: {id: Number(owner)}, chat: {id: Number(owner), type: 'private'}, message_id: message++, text}});
  await post('/queue tool: qr sample');
  const task = results.at(-1)[1].match(/[a-f0-9]{12}/)[0];
  await post('/tasks run ' + task);
  assert.equal(files.length, 0);
  await post('/approve ' + task);
  await post('/tasks run ' + task);
  assert.equal(files[0][4], 'trump-qr.png');
});

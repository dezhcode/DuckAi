#!/usr/bin/env node
'use strict';

const {createInterface} = require('node:readline/promises');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {open, writeFile} = require('node:fs/promises');
const {basename, join} = require('node:path');

const origin = 'https://duckai-telegram-bot.vercel.app';
const execute = promisify(execFile);
const terminal = createInterface({input: process.stdin, output: process.stdout});
const safeDisplay = text => String(text || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '');
let session = '';

async function request(body) {
  const response = await fetch(origin + '/api/agent-console', {
    ...(body ? {method: 'POST', body: JSON.stringify(body)} : {}),
    headers: {'Content-Type': 'application/json', ...(session ? {Authorization: 'Bearer ' + session} : {})},
    redirect: 'error', signal: AbortSignal.timeout(100_000)
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error === 'login' ? 'لینک ورود نامعتبر یا منقضی شده.' : 'درخواست ناموفق بود (' + response.status + ').');
  return result;
}

async function upload(path) {
  const file = await open(path, 'r');
  try {
    const status = await file.stat();
    if (!status.isFile() || status.size > 2 * 1024 * 1024) throw Error('فایل باید حداکثر ۲ مگابایت باشد.');
    const buffer = Buffer.alloc(status.size);
    const {bytesRead} = await file.read(buffer, 0, buffer.length, 0);
    return {name: basename(path), data: buffer.subarray(0, bytesRead).toString('base64')};
  } finally {
    await file.close();
  }
}

async function showResult(result) {
  if (result.text) console.log(safeDisplay(result.text));
  if (!result.file) return;
  const original = basename(result.file.filename);
  if (!/^[\w.-]{1,80}$/.test(original) || original === '.' || original === '..') throw Error('نام خروجی نامعتبر است.');
  const output = join(process.cwd(), original);
  await writeFile(output, Buffer.from(result.file.data, 'base64'), {flag: 'wx', mode: 0o600});
  console.log(output);
}

async function git(kind) {
  const args = {
    status: ['status', '--short', '--branch', '--ignore-submodules=all'],
    diff: ['diff', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all'],
    log: ['log', '-10', '--oneline', '--no-decorate', '--no-show-signature']
  };
  if (!Object.hasOwn(args, kind)) throw Error('/git status | diff | log');
  const result = await execute('git', ['--no-pager', '-c', 'core.fsmonitor=false', ...args[kind]], {
    timeout: 6000, maxBuffer: 360_000, env: {...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_CONFIG_NOSYSTEM: '1'}
  });
  console.log(safeDisplay(result.stdout || 'تغییری ثبت نشده.'));
}

async function main() {
  const raw = (await terminal.question('لینک یک بار مصرف /console را از پیوی ترامپ اینجا وارد کن\n> ')).trim();
  const location = new URL(raw);
  if (location.origin !== origin || !/^\/workspace(?:\/index\.html|\/)?$/.test(location.pathname)) throw Error('این لینک متعلق به میز کار ترامپ نیست.');
  const code = new URLSearchParams(location.hash.slice(1)).get('code');
  if (!code) throw Error('کد ورود داخل لینک نیست.');
  session = (await request({action: 'login', client: 'terminal', code})).session;
  console.log('/tools ابزارها · /tool ابزار ورودی · /file ابزار مسیر فایل · /git وضعیت یا تغییرات محلی · /new · /quit');
  while (session) {
    let line;
    try {line = (await terminal.question('ترامپ > ')).trim();}
    catch {return;}
    if (!line) continue;
    try {
      if (line === '/quit') {
        await request({action: 'logout'});
        return;
      } else if (line === '/new') {
        await request({action: 'new'});
      } else if (line === '/tools') {
        const state = await request();
        for (const item of state.tools) console.log(item.label + '  /tool ' + item.usage);
      } else if (line.startsWith('/git ')) {
        await git(line.slice(5).trim());
      } else if (line.startsWith('/file ') || line.startsWith('/tool ')) {
        const attached = line.startsWith('/file ');
        const match = line.match(/^\/\w+ ([a-z]+)(?:\s+([\s\S]+))?$/i);
        if (!match) throw Error('/tool نام ابزار ورودی');
        const content = match[2] || '';
        const separator = attached ? content.indexOf(' | ') : -1;
        const input = attached ? (separator < 0 ? '' : content.slice(separator + 3)) : content;
        const names = attached ? (separator < 0 ? content : content.slice(0, separator)).split(' + ') : [];
        await showResult(await request({action: 'tool', tool: match[1], input, files: await Promise.all(names.map(upload))}));
      } else {
        await showResult(await request({action: 'chat', input: line}));
      }
    } catch (error) {
      console.error(safeDisplay(error.message));
    }
  }
}

main().catch(error => {
  console.error(safeDisplay(error.message));
  process.exitCode = 1;
}).finally(() => terminal.close());

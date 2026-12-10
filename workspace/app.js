'use strict';

const byId = id => document.getElementById(id);
const endpoint = '/api/agent-console';
const states = {pending: 'منتظر تایید', ready: 'آماده', running: 'در حال اجرا', done: 'انجام شد', failed: 'ناموفق', cancelled: 'لغو شد'};
const errorText = {login: 'لینک منقضی شده یا قبلا استفاده شده.', ai: 'مدل پاسخی برنگرداند.', busy: 'مدل مشغول است.',
  storage: 'ذخیره پایدار در دسترس نیست.', file: 'حجم یا فرمت ورودی فایل پذیرفته نشد.'};
let tools = [];
let downloadUrl;

async function request(body) {
  const response = await fetch(endpoint, body ? {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)
  } : undefined);
  const result = await response.json();
  if (!response.ok) throw Error(errorText[result.error] || 'درخواست انجام نشد.');
  return result;
}
function option(select, value, label) {
  const element = document.createElement('option');
  element.value = value;
  element.textContent = label;
  select.append(element);
}
function turn(role, content) {
  const row = document.createElement('article');
  row.className = 'turn ' + role;
  const label = document.createElement('strong');
  label.textContent = role === 'user' ? 'تو' : 'ترامپ';
  const p = document.createElement('p');
  p.dir = 'auto';
  p.textContent = content;
  row.append(label, p);
  byId('turns').append(row);
  return row;
}
function list(id, rows) {
  const root = byId(id);
  root.replaceChildren();
  for (const item of rows.length ? rows : ['موردی ثبت نشده.']) {
    const li = document.createElement('li');
    li.dir = 'auto';
    li.textContent = item;
    root.append(li);
  }
}
function render(snapshot) {
  tools = snapshot.tools;
  const selected = byId('tool').value;
  byId('tool').replaceChildren();
  for (const item of tools) option(byId('tool'), item.id, item.label);
  if (tools.some(item => item.id === selected)) byId('tool').value = selected;
  toolHint();
  if (!byId('model').options.length) {
    for (const name of snapshot.models) option(byId('model'), name, name);
    byId('model').value = snapshot.model;
  }
  byId('turns').replaceChildren();
  for (const item of snapshot.turns) turn(item.role, item.content);
  list('tasks', snapshot.tasks.map(item => states[item.status] + ' · ' + item.prompt + (item.result ? '\n' + item.result.slice(0, 400) : '')));
  list('reminders', snapshot.reminders.map(item => new Date(item.due).toLocaleString('fa-IR', {timeZone: 'Asia/Tehran'}) + ' · ' + item.text));
  byId('locked').hidden = true;
  byId('work').hidden = false;
  byId('logout').hidden = false;
}
function toolHint() {
  const tool = tools.find(item => item.id === byId('tool').value);
  byId('tool-hint').textContent = tool?.usage || '';
}
function busy(form, operation) {
  const button = form.querySelector('button');
  button.disabled = true;
  byId('notice').textContent = 'در حال انجام…';
  return operation().then(() => {byId('notice').textContent = '';}).catch(error => {
    byId('notice').textContent = error.message;
  }).finally(() => {button.disabled = false;});
}
function asUpload(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({name: file.name, data: String(reader.result).split(',')[1]});
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
document.querySelector('nav').addEventListener('click', event => {
  const view = event.target.dataset.view;
  if (!view) return;
  for (const button of document.querySelectorAll('nav button')) button.setAttribute('aria-pressed', String(button.dataset.view === view));
  for (const section of document.querySelectorAll('.view')) section.hidden = section.id !== view;
});
byId('tool').addEventListener('change', toolHint);
byId('chat-form').addEventListener('submit', event => {
  event.preventDefault();
  const input = byId('prompt').value.trim();
  if (!input) return;
  busy(event.target, async () => {
    const row = turn('user', input);
    try {
      const result = await request({action: 'chat', input, model: byId('model').value});
      turn('assistant', result.text);
      byId('prompt').value = '';
    } catch (error) {
      row.remove();
      throw error;
    }
  });
});
byId('tool-form').addEventListener('submit', event => {
  event.preventDefault();
  const files = Array.from(byId('attachments').files);
  if (files.length > 2 || files.some(file => file.size > 2 * 1024 * 1024) || files.reduce((size, file) => size + file.size, 0) > 2_450_000) {
    byId('notice').textContent = 'حداکثر دو فایل، با حجم مجموع حدود ۲٫۴ مگابایت، قابل ارسال است.';
    return;
  }
  busy(event.target, async () => {
    const link = byId('download');
    link.hidden = true;
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    const result = await request({action: 'tool', tool: byId('tool').value, input: byId('tool-input').value, model: byId('model').value, files: await Promise.all(files.map(asUpload))});
    byId('result').textContent = result.text || '';
    if (result.file) {
      const bytes = Uint8Array.from(atob(result.file.data), char => char.charCodeAt(0));
      downloadUrl = URL.createObjectURL(new Blob([bytes], {type: result.file.mime}));
      link.href = downloadUrl;
      link.download = result.file.filename;
      link.textContent = 'دانلود ' + result.file.filename;
      link.hidden = false;
    }
  });
});
byId('logout').addEventListener('click', async () => {
  try {await request({action: 'logout'}); location.reload();}
  catch (error) {byId('notice').textContent = error.message;}
});
byId('new-chat').addEventListener('click', async () => {
  try {await request({action: 'new'}); byId('turns').replaceChildren();}
  catch (error) {byId('notice').textContent = error.message;}
});
byId('refresh').addEventListener('click', async () => {
  try {render(await request());}
  catch (error) {byId('notice').textContent = error.message;}
});

(async () => {
  const code = new URLSearchParams(location.hash.slice(1)).get('code');
  if (location.hash) history.replaceState(null, '', location.pathname);
  try {
    if (code) await request({action: 'login', code});
    render(await request());
  } catch (error) {
    if (code) {
      const message = document.createElement('p');
      message.textContent = error.message;
      byId('locked').append(message);
    }
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/workspace/sw.js').catch(() => {});
})();

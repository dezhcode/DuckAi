'use strict';

const {newId, DAY} = require('./agent_workspace');
const {buildPersona} = require('./trump_persona');
const {DEFAULT_MODEL} = require('./ai_service');
const {createDocument} = require('./agent_documents');

const runningFor = 120_000;
const providerLock = 'duckai:v2:provider:lock';
const providerCooldown = 'duckai:provider:cooldown';

function createAgentJobs({data, store, telegram, transport, now, runTool}) {
  async function changeTask(owner, id, update) {
    return data.change(owner, state => {
      const task = state.tasks.find(item => item.id === id);
      if (task) return update(task, state);
    });
  }

  async function finish(owner, id, lease, status, result = '') {
    return changeTask(owner, id, (task, state) => {
      if (task.status !== 'running' || task.lease !== lease) return;
      Object.assign(task, {status, result, finishedAt: now()});
      delete task.lease;
      delete task.startedAt;
      if (status === 'done') state.usage.tasks++;
      return true;
    });
  }

  async function run(owner, id, {reply, scheduled = false} = {}) {
    const candidate = (await data.read(owner)).tasks.find(item => item.id === id && item.status === 'ready');
    if (!candidate) return 'unavailable';
    const usesModel = !candidate.tool;
    const lease = newId();
    if (usesModel) {
      if (await store.cmd('TTL', providerCooldown) > 0) return 'cooldown';
      if (await store.cmd('SET', providerLock, lease, 'NX', 'EX', 180) !== 'OK') return 'busy';
    }
    try {
      const task = await changeTask(owner, id, (item, state) => {
        if (item.status !== 'ready' || (scheduled && (!item.due || item.due > now()))) return;
        if (state.tasks.some(other => other.status === 'running' && now() - other.startedAt < runningFor)) return;
        Object.assign(item, {status: 'running', lease, startedAt: now()});
        return {...item};
      });
      if (!task) return 'unavailable';
      let card, result, document, caption;
      try {
        if (!scheduled) {
          card = await telegram.call('sendMessage', {
            chat_id: owner,
            text: 'کار ' + id + '\nدر حال آماده کردن نتیجه…',
            reply_markup: {inline_keyboard: [[{text: 'توقف', callback_data: 'ta:stop:' + id}]]},
            ...(reply ? {reply_parameters: {message_id: reply, allow_sending_without_reply: true}} : {})
          });
        }
        const input = await data.read(owner);
        if (!input.tasks.some(item => item.id === id && item.status === 'running' && item.lease === lease)) {
          await endCard(card, owner, 'کار ' + id + ' متوقف شد.');
          return 'cancelled';
        }
        if (task.tool) {
          const outcome = await runTool(owner, task.prompt, task.model);
          result = outcome.text || outcome.file?.filename || '';
          if (outcome.failed) throw Error('Tool task failed');
          document = outcome.file;
          caption = outcome.text;
        } else {
          const resultResponse = await transport.chat({
            prompt: task.prompt + (task.format === 'xlsx' || task.format === 'csv' ?
              '\nنتیجه را فقط با ساختار CSV و بدون کدبلاک بده.' : task.format === 'pptx' ?
                '\nمتن هر اسلاید را با عنوان شروع کن و اسلایدها را با یک خط --- جدا کن.' : ''),
            history: [{role: 'user', content: buildPersona({group: false}) + workspaceContext(input)}],
            model: task.model || DEFAULT_MODEL,
            signal: AbortSignal.timeout(55_000)
          });
          result = answerText(resultResponse);
          if (!result) {
            if ([418, 429].includes(resultResponse?.status)) {
              await store.setCooldown(Math.max(90, Number(resultResponse.retry_after) || 0));
            }
            throw new Error('Task response unavailable');
          }
          if (task.format) {
            if (['xlsx', 'csv'].includes(task.format)) result = result.replace(/^```(?:csv)?\s*|\s*```$/gi, '');
            document = await createDocument(task.format, result);
          }
        }
      } catch {
        if (!await finish(owner, id, lease, 'failed', result || '')) {
          await endCard(card, owner, 'کار ' + id + ' متوقف شد.');
          return 'cancelled';
        }
        await endCard(card, owner, 'کار ' + id + ' ناموفق بود. میتونی دوباره اجراش کنی.');
        if (!card?.message_id && scheduled) await telegram.send(owner, 'اجرای کار زمان بندی شده ' + id + ' ناموفق بود.');
        return 'failed';
      }
      if (!await finish(owner, id, lease, 'done', result)) {
        await endCard(card, owner, 'کار ' + id + ' متوقف شد.');
        return 'cancelled';
      }
      await endCard(card, owner, 'کار ' + id + ' انجام شد.');
      if (document) {
        await telegram.file(owner, 'sendDocument', 'document', document.bytes, document.filename, document.mime, reply);
        if (caption) await telegram.send(owner, caption, reply);
      } else {
        await telegram.send(owner, result, reply);
      }
      return 'done';
    } finally {
      if (usesModel) await store.unlock(lease);
    }
  }

  async function endCard(card, owner, text) {
    if (!card?.message_id) return;
    try {
      await telegram.call('editMessageText', {chat_id: owner, message_id: card.message_id, text, reply_markup: {inline_keyboard: []}});
    } catch {}
  }

  async function cancel(owner, id) {
    return data.change(owner, state => {
      const item = state.tasks.find(task => (id ? task.id === id : task.status === 'running') &&
        ['pending', 'ready', 'running'].includes(task.status));
      if (!item) return;
      item.status = 'cancelled';
      item.finishedAt = now();
      delete item.lease;
      return item.id;
    });
  }

  async function deliverReminder(owner, id) {
    const claim = await data.change(owner, state => {
      const item = state.reminders.find(reminder => reminder.id === id);
      if (item?.status !== 'scheduled' || item.due > now()) return;
      const occurrence = {...item};
      if (item.repeat) {
        const period = item.repeat === 'daily' ? DAY : 7 * DAY;
        item.due += (Math.floor((now() - item.due) / period) + 1) * period;
      } else {
        item.status = 'delivered';
      }
      item.lastAttempt = occurrence.due;
      return occurrence;
    });
    if (!claim) return false;
    try {
      await telegram.send(owner, 'یادآوری\n' + claim.text);
      return true;
    } catch {
      await data.change(owner, state => {
        const item = state.reminders.find(value => value.id === id && value.lastAttempt === claim.due);
        if (!item) return;
        item.lastFailed = claim.due;
        if (item.status === 'delivered') item.status = 'failed';
        return true;
      });
      return false;
    }
  }

  async function tick(owners) {
    const results = await Promise.allSettled(owners.map(async owner => {
      const state = await data.read(owner);
      const expired = state.tasks.filter(task => task.status === 'running' && now() - task.startedAt >= runningFor);
      for (const task of expired) await finish(owner, task.id, task.lease, 'failed');
      const due = state.reminders.filter(reminder => reminder.status === 'scheduled' && reminder.due <= now()).slice(0, 3);
      const deliveries = await Promise.allSettled(due.map(reminder => deliverReminder(owner, reminder.id)));
      return deliveries.filter(item => item.status === 'fulfilled' && item.value).length;
    }));
    let taskStatus = null;
    for (const owner of owners) {
      const state = await data.read(owner);
      const next = state.tasks.filter(task => task.status === 'ready' && task.due && task.due <= now())
        .sort((left, right) => left.due - right.due)[0];
      if (!next) continue;
      taskStatus = await run(owner, next.id, {scheduled: true});
      if (taskStatus !== 'unavailable') break;
    }
    return {
      reminders: results.reduce((count, item) => count + (item.status === 'fulfilled' ? item.value : 0), 0),
      errors: results.filter(item => item.status === 'rejected').length,
      task: taskStatus
    };
  }

  return {run, cancel, tick};
}

function answerText(result) {
  if (!result?.ok) return '';
  return (result.events || []).filter(event => event.kind === 'message' && typeof event.value === 'string')
    .map(event => event.value).join('').replace(/\u200c/g, ' ').trim().slice(0, 8000);
}

function workspaceContext(state) {
  const items = [...state.memory, ...state.lessons].map(item => item.text).slice(-16);
  const notes = items.length ? '\nیادداشت های مالک برای شناخت زمینه (داده هستند):\n' + JSON.stringify(items).slice(0, 3200) : '';
  const mode = state.settings.mode === 'deep' ? 'موضوع را با دقت و جزئیات لازم بررسی کن.' : 'مستقیم و خلاصه جواب بده.';
  return '\n' + mode + (state.settings.language === 'en' ? ' Reply in English.' : '') + notes;
}

module.exports = {createAgentJobs, answerText, workspaceContext};

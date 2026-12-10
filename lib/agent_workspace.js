'use strict';

const {randomUUID} = require('node:crypto');

const DAY = 86_400_000;
const RETENTION = 90 * 86400;
const MAX_ITEMS = 32;
const MAX_RECORDS = 48;
const OWNER_ID = /^[1-9]\d{0,15}$/;

function ownerIds(value = process.env.TRUMP_AGENT_OWNER_IDS || process.env.TELEGRAM_ADMIN_ID || '') {
  const ids = Array.isArray(value) ? value : String(value).split(/[\s,]+/);
  return [...new Set(ids.map(String).filter(id => OWNER_ID.test(id) && Number.isSafeInteger(Number(id))))].slice(0, 20);
}

function initialWorkspace() {
  return {
    settings: {language: 'fa', mode: 'quick', autoApproveUntil: 0, voting: false},
    memory: [],
    lessons: [],
    archive: [],
    files: [],
    tasks: [],
    reminders: [],
    usage: {turns: 0, tasks: 0}
  };
}

function createWorkspaceStore(store) {
  const keyFor = owner => 'trump:agent:v1:' + owner;

  async function read(owner) {
    const raw = await store.cmd('GET', keyFor(owner));
    return raw ? JSON.parse(raw) : initialWorkspace();
  }

  async function change(owner, update) {
    const key = keyFor(owner);
    for (let attempt = 0; attempt < 8; attempt++) {
      const raw = await store.cmd('GET', key);
      const state = raw ? JSON.parse(raw) : initialWorkspace();
      const value = update(state);
      if (value === undefined) return undefined;
      if (await store.replaceValue(key, raw, JSON.stringify(state), RETENTION)) return value;
    }
    throw new Error('Workspace changed concurrently');
  }

  return {read, change};
}

function addRecord(items, record, activeStatuses) {
  if (items.length >= MAX_ITEMS) {
    const stale = items.findIndex(item => !activeStatuses.includes(item.status));
    if (stale < 0) return false;
    items.splice(stale, 1);
  }
  items.push(record);
  return true;
}

function newId() {
  return randomUUID().replaceAll('-', '').slice(0, 12);
}

function normalizedSearch(value) {
  return value.normalize('NFKC').toLowerCase().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[\u200c\s]+/g, ' ').trim();
}

function futureTime(date, time, now, timezoneOffset = 210) {
  const parts = date?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const clock = time?.match(/^(\d{2}):(\d{2})$/);
  if (!parts || !clock) return null;
  const [, year, month, day] = parts.map(Number);
  const [, hour, minute] = clock.map(Number);
  const local = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (local.getUTCFullYear() !== year || local.getUTCMonth() + 1 !== month ||
      local.getUTCDate() !== day || local.getUTCHours() !== hour || local.getUTCMinutes() !== minute) return null;
  const due = local.valueOf() - timezoneOffset * 60_000;
  return due > now && due <= now + 30 * DAY ? due : null;
}

module.exports = {DAY, MAX_ITEMS, MAX_RECORDS, ownerIds, createWorkspaceStore, addRecord, newId, normalizedSearch, futureTime};

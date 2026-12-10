'use strict';

const {newId} = require('./agent_workspace');
const {marketQuotes} = require('./agent_web_tools');

const grammar = /^(add) ([a-z0-9]{2,12}) (above|below) (\d+(?:\.\d+)?)$/;
const delay = 5 * 60_000;
const freshFor = 30 * 60_000;

function fresh(quote, now) {
  const value = String(quote?.updated || '');
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return false;
  const time = Date.parse(value.replace(' ', 'T') + '+03:30');
  return now - time <= freshFor && time <= now + 2 * 60_000;
}

async function manageWatch(data, owner, input) {
  const clean = input.trim();
  if (clean === '' || clean === 'list') {
    const state = await data.read(owner);
    return (state.marketWatches || []).map(item => item.id + ' · ' + item.code + ' ' + (item.direction === 'above' ? '≥' : '≤') +
      ' ' + item.threshold + ' · ' + (item.firedAt ? 'انجام شد' : 'فعال')).join('\n') +
      '\nwatch add usd above 100000 | watch del شناسه';
  }
  const remove = clean.match(/^del ([a-f\d]{12})$/);
  if (remove) {
    const done = await data.change(owner, state => {
      const items = state.marketWatches || [];
      const filtered = items.filter(item => item.id !== remove[1]);
      if (filtered.length === items.length) return;
      state.marketWatches = filtered;
      return true;
    });
    return done ? 'هشدار حذف شد.' : 'هشدار پیدا نشد.';
  }
  const match = clean.match(grammar);
  if (!match) return 'watch add usd above 100000 | watch add usd below 100000';
  const [, , code, direction, raw] = match;
  if (!['usd', 'eur', 'aed', 'gbp', 'try', 'usdt', 'gold18', 'gold24', 'emami', 'bahar', 'ounce'].includes(code)) return 'نماد پشتیبانی نمی شود.';
  const threshold = Number(raw);
  if (!(threshold > 0 && threshold < 1e12)) return 'آستانه قیمت معتبر نیست.';
  const id = newId();
  const added = await data.change(owner, state => {
    const active = (state.marketWatches || []).filter(item => !item.firedAt);
    if (active.length >= 5) return;
    state.marketWatches = [...active, {id, code, direction, threshold}];
    return true;
  });
  return added ? 'هشدار ثبت شد. شناسه ' + id + ' · واحد ' + (code === 'ounce' ? 'دلار' : 'تومان') : 'ظرفیت هشدارهای فعال پر شده.';
}

async function scanWatch({data, store, telegram, owners, now = Date.now, quotes = marketQuotes}) {
  const states = await Promise.all(owners.map(async owner => [owner, (await data.read(owner)).marketWatches || []]));
  const symbols = [...new Set(states.flatMap(([, watches]) => watches.filter(item => !item.firedAt).map(item => item.code)))];
  if (!symbols.length) return 0;
  const heartbeat = 'trump:agent:watch:tick';
  if (await store.cmd('SET', heartbeat, '1', 'NX', 'EX', delay / 1000 - 30) !== 'OK') return 0;
  let rows;
  try {rows = await quotes(symbols.join(' '));}
  catch {return 0;}
  const map = new Map(rows.map(item => [item.code, item]));
  let sent = 0;
  for (const [owner, watches] of states) {
    for (const watch of watches) {
      const quote = map.get(watch.code);
      if (watch.firedAt || !fresh(quote, now()) || !(watch.direction === 'above' ? quote.price >= watch.threshold : quote.price <= watch.threshold)) continue;
      const claimed = await data.change(owner, state => {
        const item = (state.marketWatches || []).find(entry => entry.id === watch.id && !entry.firedAt);
        if (!item) return;
        item.firedAt = now();
        return true;
      });
      if (!claimed) continue;
      try {
        await telegram.send(owner, 'هشدار قیمت ' + quote.label + '\n' + quote.price.toLocaleString('fa-IR') + ' ' + quote.unit +
          (quote.updated ? '\nزمان منبع ' + quote.updated : '') + '\nhttps://www.tgju.org/');
        sent++;
      } catch {
        await data.change(owner, state => {
          const item = (state.marketWatches || []).find(entry => entry.id === watch.id);
          if (item) {item.deliveryFailed = true; return true;}
        });
      }
    }
  }
  return sent;
}

module.exports = {manageWatch, scanWatch};

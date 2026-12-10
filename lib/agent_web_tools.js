'use strict';

const {lookup} = require('node:dns');
const {isIP} = require('node:net');
const {Agent} = require('undici');
const ip = require('ipaddr.js');

async function fetchText(url, {fetchFn = fetch, maxBytes = 400_000, headers = {}, dispatcher, redirect = 'error'} = {}) {
  const response = await fetchFn(url, {
    redirect, signal: AbortSignal.timeout(8000), dispatcher,
    headers: {'User-Agent': 'TrumpWorkspace/4.4 (https://github.com/dezhcode/DuckAi)', ...headers}
  });
  if (response.status >= 300 && response.status < 400 && redirect === 'manual') {
    await response.body?.cancel().catch(() => {});
    return {location: response.headers.get('location')};
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw Error('Source unavailable');
  }
  const type = response.headers.get('content-type') || '';
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw Error('Source response exceeds limit');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return {text: Buffer.concat(chunks).toString('utf8'), type};
}

async function remoteJSON(url, options) {
  return JSON.parse((await fetchText(url, options)).text);
}

function publicAddress(address) {
  try {return ip.process(address).range() === 'unicast';}
  catch {return false;}
}

function publicLookup(host, options, callback) {
  lookup(host, {...options, all: true}, (error, records) => {
    if (error) return callback(error);
    const addresses = records.filter(record => publicAddress(record.address));
    if (!addresses.length) return callback(Error('Private network address rejected'));
    if (options.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
}

function publicURL(raw, base) {
  const url = new URL(raw, base);
  const host = url.hostname.replace(/\.$/g, '');
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !host.includes('.') || isIP(host.replace(/^\[|\]$/g, '')) ||
      /\.(?:local|internal|localhost|onion|home|lan|test|example|invalid)$/i.test(host)) {
    throw Error('Expected a public HTTPS URL');
  }
  url.hash = '';
  return url;
}

function htmlText(html, article = false) {
  const {JSDOM} = require('jsdom');
  const dom = new JSDOM(html);
  try {
    const doc = dom.window.document;
    for (const element of doc.querySelectorAll('script, style, iframe, noscript, svg, form, button, option, nav, header, footer, template')) element.remove();
    const main = article && doc.querySelector('main, article');
    return {title: doc.title.slice(0, 150), text: String((main || doc.body)?.textContent || '')
      .replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()};
  } finally {
    dom.window.close();
  }
}

async function readPage(argument, fetchFn = fetch) {
  let url = publicURL(argument);
  const dispatcher = new Agent({connect: {lookup: publicLookup, timeout: 4000}});
  try {
    for (let i = 0; i < 3; i++) {
      const result = await fetchText(url, {fetchFn, dispatcher, maxBytes: 700_000, redirect: 'manual',
        headers: {Accept: 'text/html, text/plain;q=0.9'}});
      if (result.location) {
        url = publicURL(result.location, url);
        continue;
      }
      if (!/^text\/(?:html|plain)\b/i.test(result.type)) throw Error('Expected an HTML or text page');
      const page = /^text\/html/i.test(result.type) ? htmlText(result.text, true) : {text: result.text.trim()};
      if (!page.text) throw Error('Page has no readable text');
      return {label: page.title || url.hostname, url: url.href, text: page.text.slice(0, 8500)};
    }
    throw Error('Too many redirects');
  } finally {
    await dispatcher.close().catch(() => {});
  }
}

async function encyclopedia(query, fetchFn = fetch) {
  const language = /[\u0600-\u06ff]/.test(query) ? 'fa' : 'en';
  const host = 'https://' + language + '.wikipedia.org';
  const url = new URL('/w/rest.php/v1/search/page', host);
  url.search = new URLSearchParams({q: query.slice(0, 240), limit: '5'}).toString();
  const data = await remoteJSON(url, {fetchFn});
  return (data.pages || []).slice(0, 5).map(page => ({
    label: String(page.title || page.key).slice(0, 150), url: host + '/wiki/' + encodeURIComponent(page.key),
    text: String(page.description || '').slice(0, 300)
  }));
}

async function academic(query, fetchFn = fetch) {
  const url = new URL('https://api.crossref.org/works');
  url.search = new URLSearchParams({query: query.slice(0, 220), rows: '5', select: 'title,DOI,author,published,container-title'}).toString();
  const data = await remoteJSON(url, {fetchFn});
  return (data.message?.items || []).slice(0, 5).filter(item => /^[\w./()-]+$/.test(item.DOI || '')).map(item => ({
    label: String(item.title?.[0] || item.DOI).slice(0, 200), url: 'https://doi.org/' + item.DOI,
    text: [item.published?.['date-parts']?.[0]?.[0], item.author?.[0]?.family, item['container-title']?.[0]].filter(Boolean).join(' · ').slice(0, 300)
  }));
}

const marketItems = {
  usd: ['price_dollar_rl', 'دلار آمریکا'], eur: ['price_eur', 'یورو'], aed: ['price_aed', 'درهم امارات'],
  gbp: ['price_gbp', 'پوند'], try: ['price_try', 'لیر ترکیه'], usdt: ['crypto-tether-irr', 'تتر'],
  gold18: ['geram18', 'طلای ۱۸ عیار (گرم)'], gold24: ['geram24', 'طلای ۲۴ عیار (گرم)'],
  emami: ['sekee', 'سکه امامی'], bahar: ['sekeb', 'سکه بهار آزادی'], ounce: ['ons', 'انس جهانی طلا']
};
const marketAliases = {دلار: 'usd', یورو: 'eur', طلا: 'gold18', درهم: 'aed', لیر: 'try', سکه: 'emami', تتر: 'usdt'};

async function marketQuotes(query, fetchFn = fetch) {
  const symbols = (query.trim() || 'usd eur gold18 emami').toLowerCase().split(/[\s,،]+/)
    .map(code => Object.hasOwn(marketAliases, code) ? marketAliases[code] : code);
  if (symbols.some(code => !Object.hasOwn(marketItems, code))) throw Error('Unknown market code');
  const hosts = ['https://call1.tgju.org/ajax.json', 'https://call2.tgju.org/ajax.json'];
  let result;
  for (const host of hosts) {
    try {result = await remoteJSON(host, {fetchFn, maxBytes: 1_000_000});}
    catch {continue;}
    if (result?.current) break;
  }
  const quotes = [...new Set(symbols)].flatMap(code => {
    const [key, label] = marketItems[code];
    const item = result?.current?.[key];
    const raw = Number(String(item?.p || '').replace(/[٬,]/g, ''));
    if (!Number.isFinite(raw) || raw <= 0) return [];
    return [{code, label, price: code === 'ounce' ? raw : raw / 10, unit: code === 'ounce' ? 'USD' : 'تومان',
      updated: String(item?.ts || '').slice(0, 24)}];
  });
  if (!quotes.length) throw Error('Market quotes unavailable');
  return quotes;
}

async function stockPrices(input, fetchFn = fetch) {
  const origin = 'https://cdn.tsetmc.com/api';
  const symbol = input.replace(/[كي]/g, value => value === 'ك' ? 'ک' : 'ی').trim();
  const options = {fetchFn, maxBytes: 900_000, headers: {Accept: 'application/json'}};
  const label = value => String(value || '').slice(0, 100);
  const num = value => value != null && Number.isFinite(Number(value)) ? Number(value).toLocaleString('fa-IR') : '—';
  if (!symbol || /^(?:index|شاخص)$/i.test(symbol)) {
    const board = await remoteJSON(origin + '/Index/GetIndexB1LastAll/SelectedIndexes/1', options);
    if (!Array.isArray(board.indexB1) || !board.indexB1.length) throw Error('Index not reported');
    return board.indexB1.slice(0, 12).map(row => label(row.lVal30) + ' · ' + num(row.xDrNivJIdx004) + ' · ' + num(row.indexChange));
  }
  if (!/^[\p{L}\p{M}\p{N} _-]{1,40}$/u.test(symbol)) throw Error('Invalid stock symbol');
  const listing = await remoteJSON(origin + '/Instrument/GetInstrumentSearch/' + encodeURIComponent(symbol), options);
  const match = (listing.instrumentSearch || []).find(row => label(row.lVal18AFC).replace(/[كي]/g, char => char === 'ك' ? 'ک' : 'ی').trim() === symbol);
  if (!match || !/^\d{4,24}$/.test(match.insCode)) throw Error('Exact TSETMC symbol not found');
  const results = await remoteJSON(origin + '/ClosingPrice/GetClosingPriceInfo/' + match.insCode, options);
  const row = results.closingPriceInfo;
  if (!row?.pClosing && !row?.pDrCotVal) throw Error('No closing price');
  return [label(match.lVal18AFC) + ' · ' + label(match.lVal30), 'آخرین · ' + num(row.pDrCotVal) + ' ریال',
    'پایانی · ' + num(row.pClosing) + ' ریال', 'حجم · ' + num(row.qTotTran5J),
    'تاریخ منبع · ' + label(row.dEven)];
}

module.exports = {publicAddress, publicURL, fetchText, remoteJSON, readPage, encyclopedia, academic, marketQuotes, stockPrices};

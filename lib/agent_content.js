'use strict';

const {TextDecoder} = require('node:util');
const path = require('node:path');
const {csvRows} = require('./agent_documents');

const ATTACHMENT_LIMIT = 2 * 1024 * 1024;
const TEXT_LIMIT = 48_000;
const TYPE = /\.(pdf|docx|pptx|xlsx|txt|md|csv|tsv|log|json|xml|ya?ml|html|js|ts|py|sql|go|rs|ics)$/i;
const utf8 = new TextDecoder('utf-8', {fatal: true});

function plainText(bytes) {
  if (bytes.includes(0)) throw Error('Expected UTF-8 text');
  return utf8.decode(bytes).replace(/\r\n?/g, '\n').slice(0, TEXT_LIMIT);
}

function officeParts(type, name) {
  if (type === 'docx') return name === 'word/document.xml';
  if (type === 'pptx') return /^ppt\/slides\/slide\d{1,4}\.xml$/.test(name);
  return name === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d{1,4}\.xml$/.test(name);
}

function extractParts(buffer, type) {
  const yauzl = require('yauzl');
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, {lazyEntries: true, validateEntrySizes: true}, (error, zip) => {
      if (error) return reject(error);
      const files = [];
      let size = 0;
      const fail = issue => {zip.close(); reject(issue);};
      zip.on('error', fail);
      zip.on('end', () => resolve(files));
      zip.on('entry', entry => {
        if (!officeParts(type, entry.fileName)) return zip.readEntry();
        size += entry.uncompressedSize;
        if (files.length >= 40 || size > 5_000_000) return fail(new Error('Document exceeds extraction limit'));
        zip.openReadStream(entry, (err, stream) => {
          if (err) return fail(err);
          const chunks = [];
          stream.on('data', chunk => chunks.push(chunk));
          stream.once('error', fail);
          stream.once('end', () => {
            files.push({name: entry.fileName, xml: Buffer.concat(chunks).toString('utf8')});
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}

function officeText(files, type) {
  const {XMLParser} = require('fast-xml-parser');
  const parser = new XMLParser({ignoreAttributes: false, parseTagValue: false, removeNSPrefix: true, trimValues: false});
  const parse = xml => {
    if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(xml)) throw Error('Unsupported XML structure');
    return parser.parse(xml);
  };
  const array = value => value == null ? [] : Array.isArray(value) ? value : [value];
  const contents = element => {
    if (element == null) return '';
    if (typeof element === 'string') return element;
    if (Array.isArray(element)) return element.map(contents).join('');
    if (Object.hasOwn(element, '#text')) return String(element['#text']);
    return Object.entries(element).filter(([key]) => ['t', 'r', 'v', 'is'].includes(key)).map(([, value]) => contents(value)).join('');
  };
  const sheets = files.sort((a, b) => a.name.localeCompare(b.name, 'en', {numeric: true}));
  if (type === 'xlsx') {
    const shared = sheets.find(file => file.name === 'xl/sharedStrings.xml');
    const strings = shared ? array(parse(shared.xml).sst?.si).map(contents) : [];
    return sheets.filter(file => file !== shared).map(file => {
      const rows = array(parse(file.xml).worksheet?.sheetData?.row).slice(0, 150);
      const data = rows.map(row => array(row.c).slice(0, 40).map(cell =>
        cell['@_t'] === 's' ? strings[Number(cell.v)] || '' : contents(cell)
      ).join('\t')).join('\n');
      return path.basename(file.name, '.xml') + '\n' + data;
    }).join('\n\n');
  }
  const all = [];
  function paragraphs(node) {
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'p') all.push(...array(value).map(contents));
      else if (Array.isArray(value)) value.forEach(paragraphs);
      else paragraphs(value);
    }
  }
  for (const {xml} of sheets) {
    paragraphs(parse(xml));
    if (type === 'pptx') all.push('');
  }
  return all.join('\n');
}

async function documentText(file) {
  const type = file.name.match(TYPE)?.[1].toLowerCase();
  if (!type || file.bytes.length > ATTACHMENT_LIMIT) throw Error('Unsupported document');
  if (type === 'pdf') {
    if (file.bytes.subarray(0, 5).toString() !== '%PDF-') throw Error('Expected a PDF');
    const {PDFParse} = require('pdf-parse');
    const parser = new PDFParse({data: new Uint8Array(file.bytes), disableFontFace: true, isEvalSupported: false});
    try {
      const result = await parser.getText({first: 15, cellSeparator: '\t'});
      return result.text.slice(0, TEXT_LIMIT);
    } finally {
      await parser.destroy();
    }
  }
  if (['docx', 'pptx', 'xlsx'].includes(type)) return officeText(await extractParts(file.bytes, type), type).slice(0, TEXT_LIMIT);
  return plainText(file.bytes);
}

function number(value) {
  const format = String(value || '').trim().replace(/[۰-۹]/g, char => String(char.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/g, char => String(char.charCodeAt(0) - 1632)).replace(/٬/g, '').replace(/٫/g, '.');
  const result = format ? Number(format) : NaN;
  return Number.isFinite(result) && Math.abs(result) <= 1e12 ? result : null;
}

function series(text) {
  const rows = csvRows(text).filter(row => row.some(cell => cell.trim()));
  const column = rows.some(row => row.length > 1) ? 1 : 0;
  const points = rows.map((row, index) => ({label: column ? row[0].trim().slice(0, 45) : String(index + 1), value: number(row[column])}));
  const data = points[0]?.value === null ? points.slice(1) : points;
  if (!data.length || data.length > 200 || data.some(item => item.value === null)) throw Error('Expected a numeric CSV column');
  return data;
}

function statistics(points) {
  const values = points.map(point => point.value);
  const ascending = [...values].sort((a, b) => a - b);
  const count = values.length;
  const mean = values.reduce((total, value) => total + value, 0) / count;
  const median = (ascending[Math.floor((count - 1) / 2)] + ascending[Math.ceil((count - 1) / 2)]) / 2;
  const deviation = Math.sqrt(values.reduce((total, value) => total + (value - mean) ** 2, 0) / count);
  const center = (count - 1) / 2;
  const denom = values.reduce((total, _, i) => total + (i - center) ** 2, 0);
  const slope = denom ? values.reduce((total, value, i) => total + (i - center) * (value - mean), 0) / denom : 0;
  return {count, mean, median, min: ascending[0], max: ascending.at(-1), deviation, next: mean + slope * (count - center)};
}

async function chart(points) {
  const sharp = require('sharp');
  const data = points.slice(0, 36);
  const min = Math.min(0, ...data.map(item => item.value)), max = Math.max(0, ...data.map(item => item.value));
  const scale = value => 286 - 232 * (value - min) / (max - min || 1);
  const width = 715 / data.length;
  const bars = data.map(({value}, i) => {
    const x = 62 + i * width;
    const y = Math.min(scale(value), scale(0));
    const height = Math.max(1, Math.abs(scale(value) - scale(0)));
    return '<rect x="' + x + '" y="' + y + '" width="' + (width * .7) + '" height="' + height +
      '" fill="' + (value < 0 ? '#e48d7d' : '#5bebb3') + '" rx="2"/>' +
      '<text x="' + (x + width * .35) + '" y="311" text-anchor="middle">' + (i + 1) + '</text>';
  }).join('');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="810" height="342"><rect width="810" height="342" rx="22" fill="#162a30"/>' +
    '<g font-size="12" fill="#ecfff8" font-family="sans-serif"><path d="M50 ' + scale(0) + 'H784" stroke="#bdd8cc" stroke-opacity=".5"/>' +
    '<text x="20" y="55">' + max + '</text><text x="20" y="285">' + min + '</text>' + bars + '</g></svg>';
  return sharp(Buffer.from(svg)).png().toBuffer();
}

module.exports = {ATTACHMENT_LIMIT, TEXT_LIMIT, documentText, plainText, series, statistics, chart};

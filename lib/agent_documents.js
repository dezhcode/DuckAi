'use strict';

function direction(text) {
  return /[\u0600-\u06ff]/u.test(text);
}

function csvRows(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const input = text.replace(/\r\n?/g, '\n');
  for (let index = 0; index < input.length; index++) {
    const char = input[index];
    if (char === '"' && quoted && input[index + 1] === '"') {
      cell += '"';
      index++;
    } else if (char === '"' && (quoted || !cell)) {
      quoted = !quoted;
    } else if (!quoted && (char === ',' || char === '\n')) {
      row.push(cell);
      cell = '';
      if (char === '\n') {
        rows.push(row);
        row = [];
      }
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error('Unclosed quoted field');
  if (cell || row.length) rows.push([...row, cell]);
  if (!rows.length || rows.length > 200 || rows.some(cells => cells.length > 40)) throw new Error('Invalid spreadsheet size');
  return rows;
}

async function docx(text) {
  const {Document, Packer, Paragraph, TextRun} = require('docx');
  const children = text.split('\n').map(line => new Paragraph({
    bidirectional: direction(line),
    children: [new TextRun({text: line, rightToLeft: direction(line)})]
  }));
  return Packer.toBuffer(new Document({sections: [{children}]}));
}

async function xlsx(text) {
  const {Workbook} = require('exceljs');
  const workbook = new Workbook();
  const worksheet = workbook.addWorksheet('Data', {views: [{rightToLeft: direction(text)}]});
  worksheet.addRows(csvRows(text));
  return workbook.xlsx.writeBuffer();
}

async function pptx(text) {
  const Presentation = require('pptxgenjs');
  const presentation = new Presentation();
  presentation.layout = 'LAYOUT_WIDE';
  const pages = text.split(/^---\s*$/m).map(page => page.trim()).filter(Boolean);
  const slides = pages.flatMap(page => page.match(/[^]{1,550}(?=\s|$)|[^]{1,550}/gu) || []);
  if (!slides.length || slides.length > 30) throw new Error('Invalid number of slides');
  for (const content of slides) {
    const [heading, ...paragraphs] = content.split('\n');
    const rtl = direction(content);
    const slide = presentation.addSlide();
    slide.background = {color: 'F5F7FA'};
    if (!paragraphs.length && heading.length > 75) {
      slide.addText(heading, {x: .7, y: 1.0, w: 11.9, h: 5.5, fontSize: 24, rtlMode: rtl, align: rtl ? 'right' : 'left', valign: 'top', color: '222222'});
      continue;
    }
    slide.addText(heading.slice(0, 120), {x: .7, y: .65, w: 11.9, h: 1.3, fontSize: 30, bold: true, rtlMode: rtl, align: rtl ? 'right' : 'left', color: '15253C'});
    slide.addText(paragraphs.join('\n'), {x: .7, y: 2, w: 11.9, h: 4.75, fontSize: 22, rtlMode: rtl, align: rtl ? 'right' : 'left', valign: 'top', color: '222222'});
  }
  return presentation.write({outputType: 'nodebuffer'});
}

function wrappedLines(text, measure, maxWidth) {
  const lines = [];
  let line = '', width = 0;
  const append = (value, size) => {
    if (line && width + size > maxWidth) {
      lines.push(line.trimEnd());
      line = '';
      width = 0;
    }
    if (line || value.trim()) {
      line += value;
      width += size;
    }
  };
  for (const word of text.match(/\S+|\s+/g) || []) {
    const size = measure(word);
    if (size <= maxWidth) append(word, size);
    else for (const char of word) append(char, measure(char));
  }
  lines.push(line.trimEnd());
  return lines;
}

function visualRuns(text, bidi) {
  const embedding = bidi.getEmbeddingLevels(text);
  const runs = [];
  for (const index of bidi.getReorderedIndices(text, embedding)) {
    const step = embedding.levels[index] % 2 ? -1 : 1;
    const last = runs.at(-1);
    if (last?.step === step && index === last.end + step) last.end = index;
    else runs.push({first: index, end: index, step});
  }
  return runs.map(({first, end}) => text.slice(Math.min(first, end), Math.max(first, end) + 1));
}

async function pdf(text) {
  const {join} = require('node:path');
  const PDFDocument = require('pdfkit');
  const bidi = require('bidi-js')();
  const document = new PDFDocument({size: 'A4', margin: 50});
  const chunks = [];
  const output = new Promise((resolve, reject) => {
    document.on('data', chunk => chunks.push(chunk));
    document.once('end', () => resolve(Buffer.concat(chunks)));
    document.once('error', reject);
  });
  document.font(join(__dirname, 'assets', 'Vazirmatn-Regular.ttf')).fontSize(12);
  const features = ['kern'];
  const measure = value => document.widthOfString(value, {features});
  const lineHeight = document.currentLineHeight(true) + 2;
  for (const paragraph of text.split('\n')) {
    const {left, right, bottom} = document.page.margins;
    const width = document.page.width - left - right;
    for (const line of wrappedLines(paragraph, measure, width)) {
      if (document.y + lineHeight > document.page.height - bottom) document.addPage();
      const y = document.y;
      const runs = visualRuns(line, bidi);
      const widths = runs.map(measure);
      let x = direction(paragraph) ? Math.max(left, document.page.width - right - widths.reduce((sum, size) => sum + size, 0)) : left;
      for (let index = 0; index < runs.length; index++) {
        document.text(runs[index], x, y, {lineBreak: false, features});
        x += widths[index];
      }
      document.y = y + lineHeight;
    }
  }
  document.end();
  return output;
}

const mime = {
  md: 'text/markdown', txt: 'text/plain', csv: 'text/csv', pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};
const builders = {docx, xlsx, pptx, pdf};

async function createDocument(format, text) {
  if (!Object.hasOwn(mime, format) || !text.trim() || text.length > 18_000) throw new Error('Invalid document');
  const bytes = Object.hasOwn(builders, format) ? await builders[format](text) : Buffer.from(text);
  return {bytes, filename: 'trump.' + format, mime: mime[format]};
}

module.exports = {createDocument, mime, csvRows};

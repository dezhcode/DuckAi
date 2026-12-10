'use strict';

const {plainText} = require('./agent_content');
const {Worker} = require('node:worker_threads');
const path = require('node:path');
const {mkdtemp, writeFile, rm} = require('node:fs/promises');
const {tmpdir} = require('node:os');

const countText = (rows, select) => {
  const totals = new Map();
  for (const row of rows) {
    const key = String(select(row) || 'unknown').slice(0, 100);
    totals.set(key, (totals.get(key) || 0) + 1);
  }
  return [...totals].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([key, count]) => key + ' · ' + count).join('\n');
};

function jsonReports(file) {
  const text = plainText(file.bytes);
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    const rows = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const data = JSON.parse(line);
        if (data && typeof data === 'object') rows.push(data);
      } catch {}
    }
    if (!rows.length) throw Error('Expected an exported JSON report');
    return rows;
  }
}

function packetCapture(buffer) {
  const signature = buffer.subarray(0, 4).toString('hex');
  const little = ['d4c3b2a1', '4d3cb2a1'].includes(signature);
  if (buffer.length < 24 || !little && !['a1b2c3d4', 'a1b23c4d'].includes(signature)) {
    throw Error('Expected a classic PCAP file');
  }
  const number = at => little ? buffer.readUInt32LE(at) : buffer.readUInt32BE(at);
  const type = number(20);
  let packets = 0, stored = 0, wire = 0, first = null, last = null;
  const beginning = 24;
  for (let offset = beginning; offset + 16 <= buffer.length && packets < 50_000;) {
    const time = number(offset), captured = number(offset + 8), original = number(offset + 12);
    if (captured > original || offset + 16 + captured > buffer.length) break;
    first ??= time;
    last = time;
    packets++;
    stored += captured;
    wire += original;
    offset += 16 + captured;
  }
  return ['PCAP', 'Link type · ' + type, 'Packets · ' + packets, 'Captured bytes · ' + stored,
    'Wire bytes · ' + wire, first == null ? '' : 'First/last UTC · ' + new Date(first * 1000).toISOString() +
    ' / ' + new Date(last * 1000).toISOString()].filter(Boolean).join('\n');
}

function inspection(kind, file) {
  if (kind === 'wireshark') return packetCapture(file.bytes);
  if (kind === 'zeek') {
    const text = plainText(file.bytes);
    const [field] = text.split('\n').filter(line => line.startsWith('#fields\t'));
    if (field) {
      const columns = field.split('\t').slice(1);
      const rows = text.split('\n').filter(line => line && !line.startsWith('#')).map(line => line.split('\t'));
      const index = ['service', 'proto', 'notice'].map(name => columns.indexOf(name)).find(i => i >= 0);
      return 'Zeek · ' + rows.length + '\n' + countText(rows, row => row[index]);
    }
  }
  if (kind === 'lynis') {
    const text = plainText(file.bytes);
    const lines = text.split('\n').filter(line => /^(hardening_index|warning\[\]|suggestion\[\]|tests_done)=/.test(line));
    if (!lines.length) throw Error('Expected a Lynis report export');
    return lines.slice(0, 30).join('\n');
  }
  const records = jsonReports(file);
  if (kind === 'wazuh') return 'Wazuh\n' + countText(records, row => row.rule?.level != null ? 'Level ' + row.rule.level : row.rule?.description);
  if (kind === 'suricata') return 'Suricata\n' + countText(records, row => row.alert?.category || row.event_type);
  if (kind === 'zeek') return 'Zeek\n' + countText(records, row => row.service || row.proto || row.note);
  if (kind === 'trivy') {
    const findings = records.flatMap(row => (row.Results || []).flatMap(result => [...(result.Vulnerabilities || []), ...(result.Misconfigurations || [])]));
    return 'Trivy · ' + findings.length + '\n' + countText(findings, row => row.Severity);
  }
  if (kind === 'semgrep') {
    const findings = records.flatMap(row => row.results || []);
    return 'Semgrep · ' + findings.length + '\n' + countText(findings, row => row.extra?.severity);
  }
  if (kind === 'autopsy') return 'Autopsy\n' + countText(records, row => row.artifact_type || row.type || row.category);
  throw Error('Unknown defensive report type');
}

async function readSQLite(file, query) {
  if (file.bytes.subarray(0, 16).toString() !== 'SQLite format 3\0') throw Error('Expected a SQLite database');
  if (!/^select\b/i.test(query) || query.length > 3000 || /;/.test(query)) throw Error('Expected a single SELECT statement');
  if (/\b(?:load_extension|readfile|writefile|randomblob|zeroblob|printf|format)\s*\(/i.test(query)) throw Error('Unsupported SQL function');
  const scratch = await mkdtemp(path.join(tmpdir(), 'trump-sqlite-'));
  const filename = path.join(scratch, 'input.sqlite');
  let worker;
  try {
    await writeFile(filename, file.bytes, {mode: 0o600});
    worker = new Worker(path.join(__dirname, 'agent_sqlite_worker.js'), {
      workerData: {filename, query}, resourceLimits: {maxOldGenerationSizeMb: 48}
    });
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('SQLite query timed out')), 2200);
      const finish = callback => value => {clearTimeout(timer); callback(value);};
      worker.once('message', finish(resolve));
      worker.once('error', finish(reject));
      worker.once('exit', code => {
        clearTimeout(timer);
        reject(new Error('SQLite worker exited (' + code + ')'));
      });
    });
    if (result.error) throw Error('SQLite rejected the read-only query');
    return result.rows;
  } finally {
    if (worker) await worker.terminate();
    await rm(scratch, {recursive: true, force: true});
  }
}

module.exports = {inspection, readSQLite};

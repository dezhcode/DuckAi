'use strict';

const {parentPort, workerData} = require('node:worker_threads');
const {DatabaseSync} = require('node:sqlite');

let database;
try {
  database = new DatabaseSync(workerData.filename, {readOnly: true, allowExtension: false, timeout: 200});
  database.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
  const statement = database.prepare(workerData.query);
  statement.setReadBigInts(true);
  const rows = [];
  let total = 0;
  for (const row of statement.iterate()) {
    const output = Object.fromEntries(Object.entries(row).slice(0, 60).map(([key, value]) => [key.slice(0, 120),
      typeof value === 'bigint' ? String(value) : typeof value === 'string' ? value.slice(0, 500) :
        value instanceof Uint8Array ? '[binary data]' : value]));
    total += Buffer.byteLength(JSON.stringify(output));
    if (total > 150_000) break;
    rows.push(output);
    if (rows.length >= 80) break;
  }
  database.close();
  database = null;
  parentPort.postMessage({rows});
} catch {
  parentPort.postMessage({error: true});
} finally {
  database?.close();
}

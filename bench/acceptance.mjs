// node bench/acceptance.mjs <app dir> [--fix]
// Starts the generated app (node server.js) and checks the shared contract of bench/seminar.kumitate.json.
// --fix also checks the change requested in the fix step (GET /api/books?available=true).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const dir = path.resolve(process.argv[2]);
const withFix = process.argv.includes('--fix');
const port = 48000 + Math.floor(Math.random() * 1000);
const dataFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zemi-')), 'books.json');
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail: ok ? '' : String(detail).slice(0, 200) });

function start() {
  const p = spawn(process.execPath, ['server.js'], { cwd: dir, env: { ...process.env, PORT: String(port), DATA_FILE: dataFile }, stdio: 'ignore' });
  return p;
}
function req(method, p, body) {
  return new Promise(resolve => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { 'Content-Type': 'application/json' } }, res => {
      let s = ''; res.on('data', c => { s += c; }); res.on('end', () => { let j = null; try { j = JSON.parse(s); } catch { /* not json */ } resolve({ status: res.statusCode, json: j, text: s }); });
    });
    r.on('error', e => resolve({ status: 0, error: e.message }));
    if (body) r.write(JSON.stringify(body)); r.end();
  });
}
async function waitUp() { for (let i = 0; i < 60; i++) { const r = await req('GET', '/api/books'); if (r.status) return true; await new Promise(x => setTimeout(x, 150)); } return false; }
const kill = p => new Promise(r => { p.on('exit', r); p.kill(); setTimeout(r, 1500); });

const today = new Date();
const due = new Date(today.getTime() + 14 * 86400000).toISOString().slice(0, 10);
let srv = start();
try {
  check('server.js が起動する', await waitUp(), 'no response');
  const empty = await req('GET', '/api/books');
  check('GET /api/books → 空の配列', empty.status === 200 && Array.isArray(empty.json) && empty.json.length === 0, empty.text);
  const add = await req('POST', '/api/books', { title: '星の王子さま', author: 'サン＝テグジュペリ' });
  check('POST /api/books → 201 Book', add.status === 201 && add.json?.id && add.json.title === '星の王子さま' && add.json.borrower == null, `${add.status} ${add.text}`);
  const id = add.json?.id;
  const add2 = await req('POST', '/api/books', { title: '坊っちゃん', author: '夏目漱石' });
  const loan = await req('POST', '/api/loans', { bookId: id, borrower: '佐藤' });
  check('POST /api/loans → borrower と dueDate（14日後）', loan.status === 200 && loan.json?.borrower === '佐藤' && loan.json?.dueDate === due, `${loan.status} ${loan.text}`);
  const again = await req('POST', '/api/loans', { bookId: id, borrower: '鈴木' });
  check('貸出中の本をもう一度借りると 409', again.status === 409, `${again.status} ${again.text}`);
  const page = await req('GET', '/');
  check('GET / で画面（HTML）を配る', page.status === 200 && /<html|<!doctype/i.test(page.text), `${page.status}`);
  if (withFix) {
    const avail = await req('GET', '/api/books?available=true');
    check('（直す指示）?available=true で貸出中でない本だけ', avail.status === 200 && Array.isArray(avail.json) && avail.json.length === 1 && avail.json[0].id === add2.json?.id, `${avail.status} ${avail.text}`);
  }
  const ret = await req('POST', '/api/returns', { bookId: id });
  check('POST /api/returns → borrower と dueDate が null', ret.status === 200 && ret.json?.borrower == null && ret.json?.dueDate == null, `${ret.status} ${ret.text}`);
  await req('POST', '/api/loans', { bookId: id, borrower: '高橋' });
  await kill(srv);
  srv = start();
  await waitUp();
  const after = await req('GET', '/api/books');
  check('再起動しても DATA_FILE から読み戻す', after.status === 200 && after.json?.length === 2 && after.json.find(b => b.id === id)?.borrower === '高橋', after.text);
  check('画面のファイル（public/index.html・public/add.html）がある', ['public/index.html', 'public/add.html'].every(f => fs.existsSync(path.join(dir, f))));
} finally {
  await kill(srv);
}
const passed = results.filter(r => r.ok).length;
console.log(JSON.stringify({ passed, total: results.length, results }));

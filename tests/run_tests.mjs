// node tests/run_tests.mjs — unit tests for the design logic, then the real server with a fake Claude Code.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalize, lint, buildPrompt, parseResult, findDrift, buildOrder, isConcrete, EXAMPLE } from '../src/design.mjs';
import { decide } from '../src/guard.mjs';
import { exportFiles } from '../src/export.mjs';
import { reverse, checkEvidence, checkEntry, evidenceContext, referencesCallee, definesName, buildReversePrompt, parseReverse, REVERSE_MARK, MAX_SPAN } from '../src/reverse.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ok   ' + name); }
  else { failed++; console.log('  FAIL ' + name + (detail ? '\n       ' + String(detail).slice(0, 400) : '')); }
}

console.log('1. 設計図の扱い');
{
  const d = normalize({ title: 'x', panels: [{ id: 'P1', name: 'A', files: 'a.js, b.js' }, { id: 'P1', name: 'dup' }, { id: 'P2', name: 'B', files: ['a.js'] }, { id: 'P3', name: 'C', files: ['../etc/x'] }],
    links: [{ from: 'P1', to: 'P2' }, { from: 'P1', to: 'P9' }, { from: 'P2', to: 'P2' }] });
  check('同じ ID の部品は1つにまとめる', d.panels.length === 3);
  check('ファイルはカンマ区切りの文字列でも読める', d.panels[0].files.join('|') === 'a.js|b.js');
  check('存在しない部品へのつながり・自分へのつながりは捨てる', d.links.length === 1);
  const is = lint(d);
  check('同じファイルを2つの部品が持つと警告', is.some(i => /両方/.test(i.text)));
  check('プロジェクトの外を指すファイルはエラー', is.some(i => i.level === 'error'));
  check('役割が空なら警告、渡すものが空なら知らせる', is.some(i => /役割が空/.test(i.text)) && is.some(i => /約束（何を呼ぶ・渡すか）が書かれていません/.test(i.text)));
  check('作る順は矢印の元から', buildOrder(EXAMPLE).join(',') === 'P1,P2,P3');
}

console.log('2. Claude Code に渡す依頼文');
{
  const p = buildPrompt(EXAMPLE, { mode: 'build', panelId: 'P2' });
  check('全体の構成（3部品・2つながり）を含む', /\[P1\] 画面/.test(p) && /\[P3\] 保存/.test(p) && /P1\] 画面 → \[P2\] API サーバ: fetch/.test(p));
  check('この部品の約束（呼ばれる・呼ぶ）を含む', /\[P1\] 画面 から呼ばれる・使われる: fetch/.test(p) && /\[P3\] 保存 を呼ぶ・使う: load\(\) \/ save/.test(p));
  check('ほかの部品は読んで合わせてよいと伝える', /読んで合わせてよいが、変更はしない/.test(p));
  check('変更してよいファイルを限る', /変更してよいのは、この部品のファイル（server\.js）だけ/.test(p));
  check('結果の報告の形を指定する', /KUMITATE_RESULT/.test(p));
  const f = buildPrompt(EXAMPLE, { mode: 'fix', panelId: 'P1', instruction: '完了を灰色に' });
  check('直す指示を含む', /指示: 完了を灰色に/.test(f));
  check('作る・直す依頼は、サーバを前景で起動しっぱなしにしないよう頼む', /前景で起動しない/.test(p) && /前景で起動しない/.test(f) && /前景で起動しない/.test(buildPrompt(EXAMPLE, { mode: 'all' })));
  const c = buildPrompt(EXAMPLE, { mode: 'check' });
  check('照らす依頼は「読むだけ」で、結果の報告を求めない', /読むだけ/.test(c) && /KUMITATE_CHECK/.test(c) && !/KUMITATE_RESULT/.test(c));
  const r = parseResult('作りました\nKUMITATE_RESULT {"files":["a.js"],"status":"done","notes":"ok"}\nKUMITATE_CHECK {"panel":"P1","ok":false,"reason":"x"}');
  check('最後の報告を読み取る', r.result.files[0] === 'a.js' && r.checks[0].panel === 'P1');
  check('壊れた報告でも落ちない', parseResult('KUMITATE_RESULT {broken').result === null);
  const dr = findDrift(EXAMPLE, 'P2', ['server.js', 'store.js', 'tests/server.test.js', 'README.md']);
  check('担当外の変更を見つける（テストは許す）', dr.length === 2 && dr.some(x => x.owner === '保存') && dr.some(x => x.file === 'README.md'));
}


console.log('2b. 代役テスト（大学生役）で直したこと');
{
  check('あいまいな約束を見分ける', !isConcrete('読み書きする') && !isConcrete('本の情報を送る') && isConcrete('GET /api/books → Book[]') && isConcrete('save(books)') && isConcrete('fetch で JSON（{id, text, done}）'));
  const seminar = normalize({ title: 'ゼミ文庫', panels: [{ id: 'P1', name: '一覧', role: 'x', files: ['a.js'] }, { id: 'P3', name: 'サーバ', role: 'x', files: ['s.js'] }, { id: 'P5', name: '保存', role: 'x', files: ['d.js'] }],
    links: [{ from: 'P1', to: 'P3', label: '本の一覧をもらう' }, { from: 'P3', to: 'P5', label: '読み書きする' }] });
  const li = lint(seminar);
  check('あいまいな約束を点検で知らせる', li.filter(i => /あいまい/.test(i.text)).length === 2);
  check('共通の約束が空なら知らせる', li.some(i => /共通の約束/.test(i.text)));
  seminar.shared = 'Book = {id, title, borrower}';
  check('共通の約束は依頼文に入る', /共通の約束[\s\S]*Book = \{id, title, borrower\}/.test(buildPrompt(seminar, { mode: 'build', panelId: 'P3' })));
  check('矢印の意味（呼ぶ側 → 呼ばれる側）を依頼文で説明する', /呼ぶ側・使う側 → 呼ばれる側/.test(buildPrompt(seminar, { mode: 'all' })));
}


console.log('2c. 担当外への書き込みを止める見張り役と、書き出し');
{
  const env = { KUMITATE_PROJECT: '/proj', KUMITATE_ALLOWED: JSON.stringify(['server.js']), KUMITATE_FORBIDDEN: JSON.stringify(['store.js']) };
  const w = f => decide({ tool_name: 'Write', tool_input: { file_path: f }, cwd: '/proj' }, env);
  check('担当のファイルは書ける', w('/proj/server.js').ok);
  check('ほかの部品のファイルは止める（理由を返す）', !w('/proj/store.js').ok && /ほかの部品の担当/.test(w('/proj/store.js').reason));
  check('どの部品でもないファイルも、担当が決まっていれば止める', !w('/proj/README.md').ok);
  check('テストのファイルは書ける', w('/proj/tests/server.test.js').ok);
  check('プロジェクトの外は止める', !w('/etc/passwd').ok && !w('/proj/../x.js').ok);
  check('構成図（kumitate.json）は書かせない', !w('/proj/kumitate.json').ok);
  check('読むだけの道具は止めない', decide({ tool_name: 'Read', tool_input: { file_path: '/etc/x' } }, env).ok);
  const free = decide({ tool_name: 'Edit', tool_input: { file_path: '/proj/new.js' }, cwd: '/proj' }, { KUMITATE_PROJECT: '/proj', KUMITATE_ALLOWED: '[]', KUMITATE_FORBIDDEN: '["store.js"]' });
  check('担当が未定なら、ほかの部品のもの以外は書ける', free.ok);
  const doc = exportFiles(EXAMPLE, 'doc')['docs/design.md'];
  check('設計書に部品・つながり・作る順が入る', /## 3\. 部品/.test(doc) && /\| 画面 \| API サーバ \| fetch/.test(doc) && /1\. 保存/.test(doc));
  const kiro = exportFiles(EXAMPLE, 'kiro');
  check('Kiro 形式は requirements / design / tasks の3つ', Object.keys(kiro).length === 3 && Object.keys(kiro).every(k => k.startsWith('.kiro/specs/')));
  check('Spec Kit 形式は specs/001-*/spec.md など', Object.keys(exportFiles(EXAMPLE, 'speckit')).some(k => /^specs\/001-.*\/spec\.md$/.test(k)));
}

const TOKEN = 'a'.repeat(32);
const ARGS = path.join(os.tmpdir(), `kumitate-fake-args-${process.pid}.json`);

// 「コードから作る」の題材：3ファイルの小さなアプリと、プロジェクトの外に置いた1ファイル
function makeFixture() {
  const outer = fs.mkdtempSync(path.join(os.tmpdir(), 'kumitate-rev-'));
  const proj = path.join(outer, 'proj');
  fs.mkdirSync(path.join(proj, 'public'), { recursive: true });
  fs.writeFileSync(path.join(proj, 'server.js'), ["const http = require('http');", "const store = require('./store.js');", '', 'http.createServer((req, res) => {',
    "  if (req.method === 'GET' && req.url === '/api/todos') {", '    res.end(JSON.stringify(store.load()));', '  }', '}).listen(3000);', ''].join('\n'));
  fs.writeFileSync(path.join(proj, 'store.js'), ["const fs = require('fs');", 'function load() {', "  return JSON.parse(fs.readFileSync('data/todos.json', 'utf8'));", '}',
    'function save(todos) {', "  fs.writeFileSync('data/todos.json', JSON.stringify(todos));", '}', 'module.exports = { load, save };', ''].join('\r\n'));   // CRLF でも行を数えられること
  fs.writeFileSync(path.join(proj, 'public', 'app.js'), ['async function show() {', "  const res = await fetch('/api/todos');", '  const todos = await res.json();', "  document.title = todos.length + ' 件';", '}', 'show();', ''].join('\n'));
  fs.writeFileSync(path.join(outer, 'secret.txt'), 'API_KEY=outside-the-project\n');
  return { outer, proj };
}
// AI が出したことにする構成図：本当のもの（部品3・つながり2・約束1）に、作り話を混ぜてある
const RAW = {
  title: 'やること', summary: 'x', stack: 'Node.js',
  panels: [
    { id: 'P1', name: '画面', role: '一覧を出す', files: ['public/app.js'], evidence: [{ file: 'public/app.js', startLine: 1, endLine: 2, quote: "const res = await fetch('/api/todos');" }] },
    { id: 'P2', name: 'サーバ', role: 'API', files: ['server.js'], evidence: [{ file: 'server.js', startLine: 4, endLine: 5, quote: 'http.createServer((req, res) => {' }] },
    { id: 'P3', name: '保存', role: '読み書き', files: ['store.js'], evidence: [{ file: 'store.js', startLine: 2, endLine: 2, quote: 'function load() {' }] },
    { id: 'P4', name: '通知メール', role: '期限をメールで知らせる', files: ['mailer.js'], evidence: [{ file: 'mailer.js', startLine: 1, endLine: 1, quote: 'function sendMail() {' }] },
  ],
  links: [
    { from: 'P1', to: 'P2', label: 'GET /api/todos', evidence: [{ file: 'public/app.js', startLine: 2, endLine: 2, quote: "fetch('/api/todos')" }] },
    { from: 'P2', to: 'P3', label: 'load()', evidence: [{ file: 'server.js', startLine: 2, endLine: 2, quote: "const store = require('./store.js');" }, { file: 'server.js', startLine: 6, endLine: 6, quote: 'res.end(JSON.stringify(store.load()));' }] },
    { from: 'P3', to: 'P2', label: '保存したらサーバに知らせる', evidence: [{ file: 'store.js', startLine: 8, endLine: 8, quote: 'module.exports = { load, save };' }] },
    { from: 'P1', to: 'P3', label: 'save(todos) を直接呼ぶ', evidence: [{ file: 'store.js', startLine: 5, endLine: 5, quote: 'function save(todos) {' }] },
    { from: 'P2', to: 'P4', label: 'sendMail()', evidence: [{ file: 'server.js', startLine: 6, endLine: 6, quote: 'res.end(JSON.stringify(store.load()));' }] },
  ],
  shared: [
    { text: 'GET /api/todos → Todo[]', evidence: [{ file: 'server.js', startLine: 5, endLine: 5, quote: "req.url === '/api/todos'" }] },
    { text: 'Todo = {id, text, done}', evidence: [{ file: 'server.js', startLine: 20, endLine: 21, quote: 'const todo = { id, text, done };' }] },
  ],
};

console.log('2d. コードから作る：出典の照合（AI の判定に頼らず、機械で確かめる）');
const fx = makeFixture();
{
  const ctx = evidenceContext(fx.proj);
  const ev = (file, startLine, endLine, quote) => checkEntry(ctx, { file, startLine, endLine, quote });
  check('正しい出典は通る', ev('store.js', 5, 5, 'function save(todos) {').ok);
  check('空白や改行の入り方が違うだけなら通る', ev('store.js', 8, 8, 'module.exports  =   { load,\n   save };').ok);
  const wrongLine = ev('store.js', 2, 2, 'function save(todos) {');
  check('行が違う（引用はあるが、その行ではない）と通らない', !wrongLine.ok && /行目にはありません/.test(wrongLine.reason), wrongLine.reason);
  check('行番号がファイルの長さを超えると通らない', !ev('store.js', 40, 41, 'function save(todos) {').ok && !ev('store.js', 0, 1, "const fs = require('fs');").ok);
  const mismatch = ev('store.js', 5, 5, 'function remove(todos) {');
  check('引用がコードと違うと通らない', !mismatch.ok && /見つかりません/.test(mismatch.reason), mismatch.reason);
  check('プロジェクトの外のファイルは、引用が合っていても通らない', !ev('../secret.txt', 1, 1, 'API_KEY=outside-the-project').ok && !ev(path.join(fx.outer, 'secret.txt'), 1, 1, 'API_KEY=outside-the-project').ok
    && /外/.test(ev('../secret.txt', 1, 1, 'API_KEY=outside-the-project').reason));
  check('存在しないファイルは通らない', !ev('mailer.js', 1, 1, 'function sendMail() {').ok);
  check('どこにでもある短い引用（「}」）や、広すぎる行の範囲は通らない', !ev('store.js', 4, 4, '}').ok && ev('store.js', 1, 8, 'function load() {').ok && !checkEntry(ctx, { file: 'store.js', startLine: 1, endLine: 1 + MAX_SPAN, quote: 'function load() {' }).ok);
  check('つながり：import・require を見分ける', referencesCallee(ctx, 'server.js', "const store = require('./store.js');", ['store.js']).how === 'import');
  check('つながり：呼ばれる側で定義された名前の呼び出しを見分ける', referencesCallee(ctx, 'server.js', 'res.end(JSON.stringify(store.load()));', ['store.js']).how === 'call');
  check('つながり：HTTP のパスが呼ばれる側にもあることを見分ける', referencesCallee(ctx, 'public/app.js', "const res = await fetch('/api/todos');", ['server.js']).how === 'http');
  check('つながり：呼ばれる側を指していない引用は認めない', !referencesCallee(ctx, 'store.js', 'module.exports = { load, save };', ['server.js']).ok && !referencesCallee(ctx, 'public/app.js', "fetch('/api/todos')", ['store.js']).ok);
  check('名前の定義を見分ける（関数・公開する名前。呼び出しは定義ではない）', definesName('function load() {}', 'load') && definesName('exports.save = x', 'save') && !definesName('store.load();', 'load'));

  const { design, unverified, counts } = checkEvidence(fx.proj, RAW);
  check('照合を通った部品・つながり・約束だけが図に入る', design.panels.map(p => p.id).join() === 'P1,P2,P3' && design.links.map(l => `${l.from}>${l.to}`).join() === 'P1>P2,P2>P3' && design.shared === 'GET /api/todos → Todo[]',
    JSON.stringify([design.panels.map(p => p.id), design.links, design.shared]));
  check('図の部品・つながり・約束には、どれも出典が付く', design.panels.every(p => p.evidence?.length) && design.links.every(l => l.evidence?.length) && design.sharedItems.every(s => s.evidence.length));
  check('つながりの出典には、照合の種類（import・call・http）が残る', design.links[0].evidence[0].how === 'http' && design.links[1].evidence.map(e => e.how).join() === 'import,call');
  const un = k => unverified.filter(u => u.kind === k);
  check('存在しないファイルの部品（作り話）は図に入れず、別の一覧に回す', un('panel').length === 1 && un('panel')[0].name === '通知メール' && /ありません/.test(un('panel')[0].reason));
  check('作り話のつながり（引用は本物だが、相手を指していない）を落とす', un('link').some(u => u.from === 'P3' && u.to === 'P2' && /見つかりません/.test(u.reason)), JSON.stringify(un('link')));
  check('出典が呼ぶ側のファイルでないつながりを落とす', un('link').some(u => u.from === 'P1' && u.to === 'P3' && /呼ぶ側/.test(u.reason)));
  check('落ちた部品へのつながりも落とす', un('link').some(u => u.to === 'P4' && /図にありません/.test(u.reason)));
  check('行が範囲の外の約束を落とす', un('shared').length === 1 && un('shared')[0].text.startsWith('Todo ='));
  check('数を報告する（出した数・通った数・落とした数）', counts.panels.proposed === 4 && counts.panels.kept === 3 && counts.panels.dropped === 1 && counts.links.proposed === 5 && counts.links.kept === 2 && counts.links.dropped === 3
    && counts.shared.kept === 1 && counts.shared.dropped === 1 && counts.evidence.proposed === 12 && counts.evidence.valid === 8, JSON.stringify(counts));
  check('できた図は normalize を通しても出典・落とした一覧が残る', normalize(JSON.parse(JSON.stringify(design))).links[1].evidence.length === 2 && normalize(design).unverified.length === unverified.length && normalize(design).reverse.counts.links.kept === 2);
  check('コードから作った部品は「できた」で、呼ぶ側が左に並ぶ', design.panels.every(p => p.status === 'done') && design.panels[0].x < design.panels[1].x && design.panels[1].x < design.panels[2].x);
  const two = checkEvidence(fx.proj, { panels: [{ id: 'P1', name: 'A', files: ['server.js', 'store.js'], evidence: [{ file: 'server.js', startLine: 1, endLine: 1, quote: "const http = require('http');" }] },
    { id: 'P2', name: 'B', files: ['store.js', 'nothing.js'], evidence: [{ file: 'store.js', startLine: 2, endLine: 2, quote: 'function load() {' }] }] });
  check('1つのファイルは1つの部品だけ（2つ目の部品からは外し、実在しないファイルも外す）', two.design.panels.length === 1 && two.unverified.length === 1 && two.unverified[0].kind === 'panel');
  const outside = checkEvidence(fx.proj, { panels: [{ id: 'P1', name: '秘密', files: ['../secret.txt'], evidence: [{ file: '../secret.txt', startLine: 1, endLine: 1, quote: 'API_KEY=outside-the-project' }] }] });
  check('プロジェクトの外のファイルを担当にした部品は図に入れない', outside.design.panels.length === 0 && outside.unverified.length === 1);

  const doc = exportFiles(design, 'doc')['docs/design.md'];
  check('設計書に、出典が「ファイル:行」のリンクで入る', doc.includes('[server.js:2](../server.js#L2)') && doc.includes('[public/app.js:1-2](../public/app.js#L1-L2)') && doc.includes("`const store = require('./store.js');`"), doc);
  check('設計書に、照合の数と、図に入れなかったものが入る', /## 8\. 出典の照合/.test(doc) && /\| つながり \| 5 \| 2 \| 3 \|/.test(doc) && /部品「通知メール」/.test(doc));
  check('出典のない図の設計書は、これまでどおり', !/出典/.test(exportFiles(EXAMPLE, 'doc')['docs/design.md']));

  const p = buildReversePrompt(fx.proj);
  check('依頼文：読むだけ・ファイルの一覧（行数）・出典の決まり・出力の形を伝える', /読むだけ/.test(p) && p.includes('- server.js（8 行）') && p.includes('- public/app.js（6 行）') && /必ず呼ぶ側の部品のファイルの行/.test(p) && /一字一句そのまま/.test(p) && p.includes(REVERSE_MARK) && !p.includes('secret.txt'));
  check('AI の答えから JSON を取り出す（前後に文章があってもよい）', parseReverse('読みました。\nKUMITATE_REVERSE\n```json\n{"panels": [{"id": "P1"}]}\n```\n以上です。').panels[0].id === 'P1' && parseReverse('JSON はありません') === null && parseReverse('KUMITATE_REVERSE {"panels": [') === null);

  check('JSON の中の引用に目印（KUMITATE_REVERSE）があっても、行の頭の目印のあとを読む',
    parseReverse('読みました。\nKUMITATE_REVERSE\n```json\n{"panels": [{"id": "P1", "evidence": [{"quote": "if (/KUMITATE_REVERSE/.test(prompt)) {"}]}]}\n```').panels[0].id === 'P1');
  const bat = path.join(fx.proj, 'start.bat');
  fs.writeFileSync(bat, '@echo off\r\nnode "%~dp0server.js" %*\r\n');
  check('つながり：Windows のバッチの「%~dp0」と \\ 区切りのパスも、ファイル名として見分ける',
    referencesCallee(evidenceContext(fx.proj), 'start.bat', 'node "%~dp0server.js" %*', ['server.js']).how === 'import'
    && referencesCallee(evidenceContext(fx.proj), 'start.bat', String.raw`node "%~dp0public\app.js"`, ['public/app.js']).how === 'import');
  fs.rmSync(bat);

  // kumitate 自身のコード：デモの答え（bench/reverse/demo）が、今のコードで全部照合を通る
  {
    const { kumitateAnswer } = await import('../bench/reverse/demo/kumitate.answer.mjs');
    let self = null, err = null;
    try { self = checkEvidence(root, kumitateAnswer(root)); } catch (e) { err = e; }
    check('kumitate 自身のコードから作ると、部品・つながり・約束が全部照合を通る', self && self.unverified.length === 0 && self.counts.panels.kept === 9 && self.counts.links.kept === 13 && self.counts.shared.kept === 3,
      err ? err.message : JSON.stringify(self?.unverified));
    check('kumitate 自身の図：起動用のバッチ → サーバ、画面 → サーバ（HTTP）のつながりがある',
      self && self.design.links.some(l => l.from === 'P9' && l.to === 'P1') && self.design.links.some(l => l.from === 'P7' && l.to === 'P1' && l.evidence[0].how === 'http'));
  }

  // reverse()：偽の Claude Code を起動して、依頼文の渡し方と道具を確かめる
  const rawFile = path.join(fx.outer, 'raw.json');
  fs.writeFileSync(rawFile, JSON.stringify(RAW));
  Object.assign(process.env, { FAKE_ARGS_FILE: ARGS, FAKE_REVERSE_FILE: rawFile, FAKE_MODE: 'ok' });
  const fake = [process.execPath, path.join(here, 'fake-claude.mjs')];
  const d = await reverse(fx.proj, { claudeCmd: fake, model: 'sonnet' });
  const fa = JSON.parse(fs.readFileSync(ARGS, 'utf8'));
  check('reverse()：claude -p --output-format json を、読むだけの道具（Read Glob Grep）で起動する', fa.argv.includes('-p') && fa.argv[fa.argv.indexOf('--output-format') + 1] === 'json' && fa.argv[fa.argv.indexOf('--allowedTools') + 1] === 'Read Glob Grep'
    && !fa.argv.includes('acceptEdits') && fa.argv.join(' ').includes('--model sonnet'), fa.argv.join(' '));
  check('reverse()：依頼文は標準入力で渡す', fa.prompt.includes(REVERSE_MARK) && !fa.argv.some(a => a.includes(REVERSE_MARK)));
  check('reverse()：設計図を返し、落としたものと数・使ったトークンを添える', d.panels.length === 3 && d.links.length === 2 && d.unverified.length === 5 && d.reverse.counts.links.dropped === 3 && d.reverse.usage.output === 700 && d.usage.runs === 1 && d.reverse.model === 'fake-model',
    JSON.stringify([d.unverified.length, d.reverse]));
  process.env.FAKE_MODE = 'silent';
  let err = null; try { await reverse(fx.proj, { claudeCmd: fake }); } catch (e) { err = e; }
  check('reverse()：答えに構成図がなければ、日本語のエラーにする（使ったトークンは残す）', err && /読み取れませんでした/.test(err.message) && err.usage.output === 700);
  process.env.FAKE_MODE = 'login';
  err = null; try { await reverse(fx.proj, { claudeCmd: fake }); } catch (e) { err = e; }
  check('reverse()：ログインしていないときは、やり方を知らせる', err && /\/login/.test(err.message));
  err = null; try { await reverse(fx.proj, { claudeCmd: ['kumitate-no-such-command'] }); } catch (e) { err = e; }
  check('reverse()：Claude Code が起動できないときも落ちない', err && /起動できませんでした/.test(err.message));
  delete process.env.FAKE_MODE; delete process.env.FAKE_REVERSE_FILE;
}

console.log('3. サーバ（偽の Claude Code で）');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kumitate-'));
const PORT = 47000 + Math.floor(Math.random() * 1000);
function startServer(fakeMode, dir = tmp, extraEnv = {}) {
  return spawn(process.execPath, [path.join(root, 'src', 'server.mjs'), dir, '--no-open'], {
    env: { ...process.env, ...extraEnv, FAKE_ARGS_FILE: ARGS, KUMITATE_PORT: String(PORT), KUMITATE_TOKEN: TOKEN, FAKE_MODE: fakeMode,
      KUMITATE_CLAUDE_CMD: JSON.stringify([process.execPath, path.join(here, 'fake-claude.mjs')]) },
    stdio: ['ignore', 'pipe', 'pipe'] });
}
function req(method, p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, method, path: p, headers: { 'Content-Type': 'application/json', 'X-Kumitate-Token': TOKEN, ...headers } }, res => {
      let s = ''; res.on('data', c => { s += c; }); res.on('end', () => { let j = null; try { j = JSON.parse(s); } catch { /* text */ } resolve({ status: res.statusCode, json: j, text: s }); });
    });
    r.on('error', reject); if (body) r.write(JSON.stringify(body)); r.end();
  });
}
function events(id) {
  return new Promise(resolve => {
    http.get({ host: '127.0.0.1', port: PORT, path: `/api/run/${id}/events?t=${TOKEN}` }, res => {
      let s = ''; res.on('data', c => { s += c; }); res.on('end', () => resolve(s.split('\n\n').filter(Boolean).map(x => JSON.parse(x.replace(/^data: /, '')))));
    });
  });
}
async function waitUp() { for (let i = 0; i < 50; i++) { try { await req('GET', '/api/state'); return; } catch { await new Promise(r => setTimeout(r, 100)); } } }
async function withServer(mode, fn, dir, extraEnv) { const s = startServer(mode, dir, extraEnv); try { await waitUp(); await fn(); } finally { s.kill(); await new Promise(r => setTimeout(r, 150)); } }

await withServer('ok', async () => {
  check('合言葉なしでは画面を開けない', (await req('GET', '/', null, { 'X-Kumitate-Token': '' })).status === 403);
  check('合言葉が違うと API も拒否', (await req('GET', '/api/state', null, { 'X-Kumitate-Token': 'b'.repeat(32) })).status === 403);
  check('localhost 以外の Host（DNS の付け替え）を拒否', (await req('GET', '/api/state', null, { Host: 'evil.example.com' })).status === 403);
  const page = await req('GET', `/?t=${TOKEN}`, null, {});
  check('合言葉つきなら画面を返し、合言葉を埋め込む', page.status === 200 && page.text.includes(TOKEN));
  const ex = await req('POST', '/api/example');
  check('例を読み込むと kumitate.json に保存される', ex.json.design.panels.length === 3 && fs.existsSync(path.join(tmp, 'kumitate.json')));
  const run = await req('POST', '/api/run', { mode: 'build', panelId: 'P2' });
  const busy = await req('POST', '/api/run', { mode: 'build', panelId: 'P1' });
  check('作業中は次の作業を受け付けない', busy.status === 409);
  const evs = await events(run.json.id);
  const done = evs.find(e => e.type === 'done');
  check('作業の様子が流れ、終わりに done が来る', evs.some(e => e.type === 'tool') && !!done, JSON.stringify(evs.map(e => e.type)));
  check('担当のファイル（server.js）が作られた', fs.existsSync(path.join(tmp, 'server.js')));
  const p2 = done.design.panels.find(p => p.id === 'P2');
  check('部品の状態が「できた」になり、メモが残る', p2.status === 'done' && /テスト/.test(p2.lastRun.notes), JSON.stringify(p2));
  check('はみ出しはなし', done.drift.length === 0);
  check('使ったトークンを部品と全体に記録する', p2.lastRun.usage?.output === 800 && done.design.usage?.runs === 1 && done.design.usage?.cacheRead === 9000, JSON.stringify(done.design.usage));
  const fa = JSON.parse(fs.readFileSync(ARGS, 'utf8'));
  check('依頼文は標準入力で渡し、編集の権限は acceptEdits・Bash なし', fa.argv.includes('-p') && fa.argv.includes('acceptEdits') && !fa.argv.join(' ').includes('Bash') && /変更してよいのは/.test(fa.prompt));
  check('見張り役（フック）の設定を --settings で渡す', fa.argv.includes('--settings'));
  check('Claude Code の会話の ID を構成図に記録する', done.design.session?.id === '11111111-2222-3333-4444-555555555555');
  const rr = await req('POST', '/api/run', { mode: 'fix', panelId: 'P2', instruction: 'x', resume: true });
  await events(rr.json.id);
  const fr = JSON.parse(fs.readFileSync(ARGS, 'utf8'));
  check('「前回の会話を続ける」で --resume <ID> を渡す', fr.argv.join(' ').includes('--resume 11111111-2222-3333-4444-555555555555'), fr.argv.join(' '));
  const exp = await req('POST', '/api/export', { format: 'doc' });
  check('画面から設計書を書き出せる', exp.json.files[0] === 'docs/design.md' && fs.existsSync(path.join(tmp, 'docs', 'design.md')));
  const run2 = await req('POST', '/api/run', { mode: 'build', panelId: 'P1', allowBash: true, model: 'fable' });
  await events(run2.json.id);
  const fa2 = JSON.parse(fs.readFileSync(ARGS, 'utf8'));
  check('「コマンドを実行してよい」にすると Bash を許可、モデルを選べる', fa2.argv.join(' ').includes('Bash') && fa2.argv.join(' ').includes('--model fable'), fa2.argv.join(' '));
  const chk = await req('POST', '/api/run', { mode: 'check' });
  const ce = (await events(chk.json.id)).find(e => e.type === 'done');
  const fa3 = JSON.parse(fs.readFileSync(ARGS, 'utf8'));
  check('照らすときは読むだけの道具（Read Glob Grep）しか渡さない', fa3.argv[fa3.argv.indexOf('--allowedTools') + 1] === 'Read Glob Grep');
  check('照らした結果で部品の状態が変わる（ずれは「直す必要あり」）', ce.design.panels.find(p => p.id === 'P2').status === 'needsFix' && /保存の呼び方/.test(ce.design.panels.find(p => p.id === 'P2').lastRun.notes));
});
await withServer('drift', async () => {
  const run = await req('POST', '/api/run', { mode: 'build', panelId: 'P2' });
  const done = (await events(run.json.id)).find(e => e.type === 'done');
  check('担当外（保存の store.js）を変えたら「設計からはみ出し」', done.drift.some(d => d.file === 'store.js') && done.design.panels.find(p => p.id === 'P2').status === 'drift');
});
await withServer('login', async () => {
  const run = await req('POST', '/api/run', { mode: 'build', panelId: 'P1' });
  const evs = await events(run.json.id);
  check('ログインしていないときは、やり方を日本語で知らせる', evs.some(e => e.type === 'error' && /\/login/.test(e.text)));
  check('失敗したら部品の状態を「未着手」に戻す', evs.find(e => e.type === 'done').design.panels.find(p => p.id === 'P1').status === 'todo');
});
await withServer('ok', async () => {
  const run = await req('POST', '/api/run', { mode: 'all' });
  const done = (await events(run.json.id)).find(e => e.type === 'done');
  check('全体を作ると、各部品のファイルができて「できた」になる', ['public/index.html', 'public/app.js', 'server.js', 'store.js'].every(f => fs.existsSync(path.join(tmp, f))) && done.design.panels.every(p => p.status === 'done'),
    JSON.stringify(done.design.panels.map(p => p.status)));
});

console.log('3b. サーバ：コードから作る');
const revEnv = { FAKE_REVERSE_FILE: path.join(fx.outer, 'raw.json') };
await withServer('ok', async () => {
  check('合言葉なし・別の Host では「コードから作る」を動かせない', (await req('POST', '/api/reverse', {}, { 'X-Kumitate-Token': '' })).status === 403 && (await req('POST', '/api/reverse', {}, { Host: 'evil.example.com' })).status === 403);
  await req('POST', '/api/example');
  const before = fs.readFileSync(path.join(fx.proj, 'server.js'), 'utf8');
  const run = await req('POST', '/api/reverse', { model: 'haiku' });
  check('作業中は次の作業を受け付けない（コードから作る）', (await req('POST', '/api/run', { mode: 'check' })).status === 409);
  const evs = await events(run.json.id);
  const done = evs.find(e => e.type === 'done');
  check('コードから作ると、照合を通った部品とつながりが構成図になる', !!done && done.design.panels.length === 3 && done.design.links.length === 2 && done.design.panels.every(p => p.evidence.length), JSON.stringify(evs.map(e => e.type)));
  check('落としたものと数を返す', done.reverse.unverified.length === 5 && done.reverse.counts.panels.dropped === 1 && done.reverse.counts.links.dropped === 3);
  const fa = JSON.parse(fs.readFileSync(ARGS, 'utf8'));
  check('読むだけの道具しか渡さず、編集の権限も付けない', fa.argv[fa.argv.indexOf('--allowedTools') + 1] === 'Read Glob Grep' && !fa.argv.includes('acceptEdits') && !fa.argv.includes('--settings') && fa.argv.join(' ').includes('--model haiku'), fa.argv.join(' '));
  check('コードは変わらない（はみ出しなし）', done.drift.length === 0 && fs.readFileSync(path.join(fx.proj, 'server.js'), 'utf8') === before, JSON.stringify(done.drift));
  const st = await req('GET', '/api/state');
  check('構成図（kumitate.json）に保存され、開き直しても出典と落とした一覧が残る', st.json.design.links[1].evidence.length === 2 && st.json.design.unverified.length === 5 && st.json.design.usage.runs === 1);
  check('置き換える前の構成図を kumitate.backup.json に残す', JSON.parse(fs.readFileSync(path.join(fx.proj, 'kumitate.backup.json'), 'utf8')).title === 'やることリスト');
  const put = await req('PUT', '/api/design', st.json.design);
  check('画面から保存し直しても出典は消えない', put.json.design.panels[0].evidence.length === 1 && put.json.design.sharedItems.length === 1);
  await req('POST', '/api/export', { format: 'doc' });
  check('書き出した設計書に出典のリンクが入る', fs.readFileSync(path.join(fx.proj, 'docs', 'design.md'), 'utf8').includes('[server.js:2](../server.js#L2)'));
  check('次の依頼文には、kumitate が書き出したもの（kumitate.json・docs/design.md）を載せない', !/kumitate\.backup\.json（|docs\/design\.md（/.test(buildReversePrompt(fx.proj)));
}, fx.proj, revEnv);
await withServer('silent', async () => {
  const run = await req('POST', '/api/reverse', {});
  const evs = await events(run.json.id);
  const done = evs.find(e => e.type === 'done');
  check('答えから構成図を読み取れないときは、知らせて、今の図を変えない', evs.some(e => e.type === 'error' && /読み取れませんでした/.test(e.text)) && done.design.panels.length === 3 && done.design.usage.runs === 2, JSON.stringify(done.design.usage));
}, fx.proj, revEnv);
fs.rmSync(fx.outer, { recursive: true, force: true });
fs.rmSync(tmp, { recursive: true, force: true });
fs.rmSync(ARGS, { force: true });

console.log('4. 画面');
{
  const html = fs.readFileSync(path.join(root, 'src', 'app.html'), 'utf8');
  check('外部のスクリプト・スタイルを読み込まない', !/<script[^>]+src=|<link[^>]+href="http/.test(html));
  check('API には合言葉をヘッダで付ける', /X-Kumitate-Token/.test(html));
  check('利用者の文字は esc() を通して表示する（innerHTML に生の名前を入れない）', !/innerHTML\s*=\s*[^;]*p\.name(?![^;]*esc)/.test(html));
  check('「コードから作る」のボタン、出典の表示、照合できなかったものの一覧がある', /id="reverseBtn"[^>]*>コードから作る/.test(html) && /function evidenceHtml/.test(html) && /照合できなかったもの/.test(html) && /\/api\/reverse/.test(html));
  check('出典の引用（コードの文字列）や落とした理由も esc() を通す', /esc\(e\.quote\)/.test(html) && /esc\(u\.reason\)/.test(html));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

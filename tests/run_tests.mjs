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

console.log('3. サーバ（偽の Claude Code で）');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kumitate-'));
const TOKEN = 'a'.repeat(32);
const ARGS = path.join(os.tmpdir(), `kumitate-fake-args-${process.pid}.json`);
const PORT = 47000 + Math.floor(Math.random() * 1000);
function startServer(fakeMode) {
  return spawn(process.execPath, [path.join(root, 'src', 'server.mjs'), tmp, '--no-open'], {
    env: { ...process.env, FAKE_ARGS_FILE: ARGS, KUMITATE_PORT: String(PORT), KUMITATE_TOKEN: TOKEN, FAKE_MODE: fakeMode,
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
async function withServer(mode, fn) { const s = startServer(mode); try { await waitUp(); await fn(); } finally { s.kill(); await new Promise(r => setTimeout(r, 150)); } }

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
fs.rmSync(tmp, { recursive: true, force: true });
fs.rmSync(ARGS, { force: true });

console.log('4. 画面');
{
  const html = fs.readFileSync(path.join(root, 'src', 'app.html'), 'utf8');
  check('外部のスクリプト・スタイルを読み込まない', !/<script[^>]+src=|<link[^>]+href="http/.test(html));
  check('API には合言葉をヘッダで付ける', /X-Kumitate-Token/.test(html));
  check('利用者の文字は esc() を通して表示する（innerHTML に生の名前を入れない）', !/innerHTML\s*=\s*[^;]*p\.name(?![^;]*esc)/.test(html));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

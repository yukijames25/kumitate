// 「コードから作る」のデモ：ログインなしで、画面まで通して動かし、構成図の画面写真を docs/ に残す。
//   node bench/reverse/demo/run.mjs <名前> <コードのフォルダ> [--shot docs/reverse-<名前>.png]
// Claude Code の代わりに tests/fake-claude.mjs を使い、bench/reverse/demo/<名前>.raw.json（または .answer.mjs）を「Claude Code の答え」として返させる。
//   kumitate.answer.mjs … kumitate 自身のコードを見て手で書いた答え（行番号は、コピーしたコードから埋める）
//   nanashi.raw.json  … 本物の Claude Code（bench/reverse/results/nanashi-1.json）の答えをそのまま再生
// 答えはそのまま図にはならない。サーバが src/reverse.mjs で出典を照合し、通ったものだけが kumitate.json に入る。
// 元のフォルダは触らない（一時フォルダにコピーしてから動かす）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..', '..');
const [name, src] = process.argv.slice(2);
if (!name || !src) { console.error('使い方：node bench/reverse/demo/run.mjs <名前> <コードのフォルダ> [--shot 画像.png]'); process.exit(2); }
const shotArg = process.argv.includes('--shot') ? process.argv[process.argv.indexOf('--shot') + 1] : path.join('docs', `reverse-${name}.png`);
const shot = path.resolve(root, shotArg);
let answer = path.join(here, `${name}.raw.json`);
const EDGE = process.env.KUMITATE_EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

// 1. コピー（git の管理下なら、管理しているファイルと無視されていないファイルだけ）
const work = fs.mkdtempSync(path.join(os.tmpdir(), `kumitate-demo-${name}-`));
const dir = path.join(work, name);
let files;
try { files = execFileSync('git', ['-C', src, 'ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\n').filter(Boolean); }
catch { files = null; }
if (files) for (const f of files) {
  if (['kumitate.json', 'kumitate.backup.json', 'docs/design.md'].includes(f) || !fs.existsSync(path.join(src, f))) continue;
  fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
  fs.copyFileSync(path.join(src, f), path.join(dir, f));
} else fs.cpSync(src, dir, { recursive: true, filter: p => !/[\\/](\.git|node_modules)$/.test(p) });
// <名前>.answer.mjs があれば、コピーしたコードから行番号を埋め直した答えを使う（コードを直しても答えが古くならない）
const gen = path.join(here, `${name}.answer.mjs`);
if (fs.existsSync(gen)) {
  const mod = await import(new URL(`file:///${gen.replace(/\\/g, '/')}`));
  answer = path.join(work, `${name}.raw.json`);
  fs.writeFileSync(answer, JSON.stringify(Object.values(mod)[0](dir), null, 1));
}

// 2. 偽の Claude Code でサーバを起動
const port = 4400 + Math.floor(Math.random() * 400);
const token = 'demo' + Date.now().toString(16).padStart(28, '0');
const srv = spawn(process.execPath, [path.join(root, 'src', 'server.mjs'), dir, '--no-open', '--port', String(port)], {
  env: { ...process.env, KUMITATE_TOKEN: token, KUMITATE_CLAUDE_CMD: JSON.stringify([process.execPath, path.join(root, 'tests', 'fake-claude.mjs')]),
    FAKE_REVERSE_FILE: answer, FAKE_ARGS_FILE: path.join(work, 'args.json') },
  stdio: ['ignore', 'pipe', 'inherit'],
});
const base = `http://127.0.0.1:${port}`;
const call = (method, p, body) => fetch(base + p, { method, headers: { 'x-kumitate-token': token, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(r => r.json());
try {
  for (let i = 0; ; i++) { try { await call('GET', '/api/state'); break; } catch { if (i > 50) throw new Error('サーバが起動しません'); await new Promise(r => setTimeout(r, 100)); } }

  // 3. 「コードから作る」を押したのと同じ呼び出し
  const { id } = await call('POST', '/api/reverse', {});
  const events = await fetch(`${base}/api/run/${id}/events`, { headers: { 'x-kumitate-token': token } }).then(r => r.text());
  const done = events.split('\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6))).find(e => e.type === 'done');
  if (!done?.reverse) throw new Error('コードから作れませんでした：' + events.slice(-400));
  const c = done.reverse.counts;
  const d = done.design;
  console.log(`${name}：部品 ${c.panels.kept}/${c.panels.proposed}・つながり ${c.links.kept}/${c.links.proposed}・共通の約束 ${c.shared.kept}/${c.shared.proposed}・出典 ${c.evidence.valid}/${c.evidence.proposed} が照合を通りました`);
  console.log(`  コードの変更：${done.changed.filter(f => f !== 'kumitate.json').length} 件`);
  for (const p of d.panels) console.log(`  ${p.id} ${p.name}（${p.files.join(', ')}）`);
  for (const u of done.reverse.unverified) console.log(`  落とした：${u.kind} ${u.name || u.text || ''} — ${u.reason}`);

  // 4. 画面写真（headless Edge）
  if (fs.existsSync(EDGE)) {
    fs.mkdirSync(path.dirname(shot), { recursive: true });
    execFileSync(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${path.join(work, 'edge')}`, '--virtual-time-budget=4000',
      `--screenshot=${shot}`, '--window-size=1280,800', `${base}/?t=${token}`], { stdio: 'ignore', timeout: 60000 });
    console.log(`  画面写真：${path.relative(root, shot)}`);
  } else console.log('  Edge が見つからないので、画面写真は撮りませんでした');
} finally {
  srv.kill();
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}

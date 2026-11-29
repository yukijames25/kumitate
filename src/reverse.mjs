#!/usr/bin/env node
// kumitate — 今あるコードから構成図を作る（出典つき）。
//   reverse(projectDir, opts) → 設計図（design.mjs の normalize と同じ形）
// Claude Code に「読むだけ」の道具（Read・Glob・Grep）でコードを読ませ、部品・つながり・共通の約束を
// 出典（ファイル・行・その行の文字列）つきで出させる。出典はこのファイルの checkEvidence が機械で照合し、
// 照合できなかった項目は図に入れず、design.unverified に分けて返す。AI の判定には頼らない。
//
// 画面を使わないとき：node src/reverse.mjs <プロジェクトのフォルダ> [--model sonnet] [--out 結果.json]
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalize } from './design.mjs';
import { usageOf, addUsage } from './usage.mjs';

export const REVERSE_MARK = 'KUMITATE_REVERSE';
export const READ_ONLY_TOOLS = 'Read Glob Grep';
export const MAX_SPAN = 30;        // 出典1件の行の幅（これより広い範囲は、どこを指しているか分からないので認めない）
export const MIN_QUOTE = 6;        // 引用の最小の長さ（「}」のような、どこにでもある文字列を出典にさせない）
const MAX_QUOTE = 1000;
const SKIP_DIRS = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', 'dist', 'build', '.next', '.kiro']);
const OWN_FILES = new Set(['kumitate.json', 'kumitate.backup.json', 'docs/design.md']);   // kumitate 自身が書いたもの（読ませると答えを写せてしまう）
const BINARY = /\.(png|jpe?g|gif|webp|ico|bmp|pdf|zip|gz|tgz|7z|woff2?|ttf|otf|eot|mp[34]|mov|wav|exe|dll|so|dylib|class|jar|bin|lock)$/i;

const slash = f => String(f).replace(/\\/g, '/').replace(/^\.\//, '');
const squash = s => String(s).replace(/\s+/g, ' ').trim();
const reEsc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** プロジェクトの中のファイルの一覧（依頼文に載せる。行数つき） */
export function listFiles(projectDir, limit = 400) {
  const out = [];
  (function walk(dir) {
    if (out.length >= limit) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= limit) return;
      const abs = path.join(dir, e.name);
      const rel = slash(path.relative(projectDir, abs));
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(abs); continue; }
      if (!e.isFile() || OWN_FILES.has(rel)) continue;
      const st = fs.statSync(abs);
      if (BINARY.test(e.name) || st.size > 400000) { out.push({ file: rel, lines: null }); continue; }
      const text = fs.readFileSync(abs, 'utf8');
      out.push({ file: rel, lines: text.includes('\u0000') ? null : splitLines(text).length });
    }
  })(projectDir);
  return out;
}

function splitLines(text) {
  const lines = String(text).split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();   // 最後の改行のあとは行に数えない（Read の行番号と同じ）
  return lines;
}

/** Claude Code に渡す依頼文 */
export function buildReversePrompt(projectDir, files = listFiles(projectDir)) {
  const list = files.map(f => `- ${f.file}${f.lines == null ? '（文字のファイルではない）' : `（${f.lines} 行）`}`);
  return [
    '# 今回の仕事（読むだけ。ファイルを変更しないこと）',
    'このフォルダにあるコードを読み、**今ある構成**を kumitate の構成図（部品・つながり・共通の約束）として書き出してください。',
    '推測で書かないでください。コードで確かめたものだけを書き、すべての項目に出典（ファイル・行・その行の文字列）を付けます。',
    '出典は kumitate が機械で照合します。**照合できない項目は図に入りません。** 確かめられないものは、書かないほうがよい結果になります。',
    '',
    '## このフォルダのファイル',
    ...(list.length ? list : ['- （ファイルがありません）']),
    '',
    '## 部品の決まり',
    '- 部品は、役割のまとまりです。1〜数個のファイルを担当します',
    '- 対象は、実行されるコード（アプリ本体・道具・テスト）と、コードが読み書きするデータや設定のファイルです。説明の文書（README、docs/ の文章）、画像、ライセンスは部品にしません',
    '- 1つのファイルは、1つの部品だけに入れます。files は、このフォルダからの相対パス（/ 区切り）で、実在するファイルだけを書きます',
    '- kumitate.json と docs/design.md は読まないでください（kumitate が書き出したもので、コードではありません）',
    '- 部品の出典は、**その部品のファイルの中**の、役割を表す行（関数の定義、URL の受け口の定義など）にします',
    '',
    '## つながりの決まり',
    '- 矢印は「呼ぶ側・使う側（from）→ 呼ばれる側・使われる側（to）」です。label には、その約束（URL・関数名・ファイル名・データの形）を具体的に書きます',
    '- 出典は、**必ず呼ぶ側の部品のファイルの行**にします。引用（quote）の中に、次のどれかが入っている必要があります',
    '  - 呼ばれる側のファイルを読み込む記述（import、require、<script src>、ファイル名の文字列）',
    '  - 呼ばれる側のファイルで定義されている関数・クラスの名前を呼ぶ記述（例：store.save(books)）',
    "  - 呼ばれる側が受け付ける HTTP のパスの文字列（例：fetch('/api/books')）",
    '- 同じ向きの矢印は、2つの部品の間に1本だけにします（複数の約束は label にまとめる）',
    '',
    '## 共通の約束の決まり',
    '- 複数の部品が合わせているデータの形・API を、1項目ずつ書きます（例：GET /api/books → Book[]）。出典は、それを決めている行にします',
    '',
    '## 出典の書き方（どの項目にも1件以上）',
    '- file：このフォルダからの相対パス',
    `- startLine・endLine：1 から数えた行番号（Read が表示する番号）。範囲は ${MAX_SPAN} 行以内`,
    '- quote：その範囲の行から、**一字一句そのまま写した** 1〜3 行。行番号は入れない。「...」で省略しない。言い換えない',
    '- 行番号は、必ず Read か Grep で確かめてから書きます。記憶で書かないでください',
    '',
    '## 出力',
    `最後に、${REVERSE_MARK} と書いた行を置き、そのあとに次の形の JSON を \`\`\`json のコードブロック1つで出力してください。`,
    '```json',
    JSON.stringify({
      title: 'アプリの名前', summary: '何をするアプリか（一言）', stack: '使っている技術',
      panels: [{ id: 'P1', name: '部品の名前', role: '役割', files: ['src/a.js'], evidence: [{ file: 'src/a.js', startLine: 10, endLine: 12, quote: 'function load() {' }] }],
      links: [{ from: 'P1', to: 'P2', label: 'load() → Book[]', evidence: [{ file: 'src/a.js', startLine: 3, endLine: 3, quote: "const store = require('./store.js');" }] }],
      shared: [{ text: 'GET /api/books → Book[]', evidence: [{ file: 'server.js', startLine: 20, endLine: 21, quote: "if (req.method === 'GET' && url.pathname === '/api/books')" }] }],
    }, null, 1),
    '```',
  ].join('\n');
}

/** Claude Code の最終出力から、構成図の JSON を取り出す（読めなければ null） */
export function parseReverse(text) {
  const s = String(text || '');
  // 目印は「行の頭」にあるものを使う。JSON の中の引用（kumitate 自身のコードを読んだとき）にも同じ文字列が出るため
  const marks = [...s.matchAll(new RegExp(`^[ \\t>*#]*${REVERSE_MARK}`, 'gm'))].map(m => m.index + m[0].length);
  const at = marks.length ? marks[marks.length - 1] : (s.lastIndexOf(REVERSE_MARK) >= 0 ? s.lastIndexOf(REVERSE_MARK) + REVERSE_MARK.length : 0);
  const tail = s.slice(at);
  const candidates = [];
  for (const m of tail.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)) candidates.push(m[1]);
  const a = tail.indexOf('{'), b = tail.lastIndexOf('}');
  if (a >= 0 && b > a) candidates.push(tail.slice(a, b + 1));
  for (const c of candidates) {
    try { const j = JSON.parse(c); if (j && typeof j === 'object' && !Array.isArray(j)) return j; } catch { /* 次の候補へ */ }
  }
  return null;
}

// ---------- 出典の照合 ----------

export function evidenceContext(projectDir) {
  const root = fs.realpathSync(path.resolve(projectDir));
  const cache = new Map();
  /** 相対パスを確かめて、ファイルの中身を返す。プロジェクトの外・存在しないものは { error } */
  function open(file) {
    const raw = String(file ?? '').trim();
    if (!raw) return { error: 'ファイルが書かれていません' };
    const rel = slash(raw);
    if (cache.has(rel)) return cache.get(rel);
    let r;
    if (/^([a-zA-Z]:|\/|~)/.test(rel) || rel.split('/').includes('..')) r = { error: `${raw} はプロジェクトの外を指しています` };
    else if (rel.split('/').some(seg => SKIP_DIRS.has(seg)) || OWN_FILES.has(rel)) r = { error: `${raw} は出典にできないファイルです` };
    else {
      const abs = path.resolve(root, rel);
      let real = null;
      try { real = fs.realpathSync(abs); } catch { /* ない */ }
      if (!real || !fs.statSync(real).isFile()) r = { error: `${raw} というファイルはありません` };
      else if (real !== root && !real.startsWith(root + path.sep)) r = { error: `${raw} はプロジェクトの外を指しています` };   // リンクで外に出る場合
      else { const text = fs.readFileSync(real, 'utf8'); r = { rel, text, lines: splitLines(text) }; }
    }
    cache.set(rel, r);
    return r;
  }
  return { root, open };
}

/** 出典1件を確かめる：ファイルがある・行が範囲内・引用がその行にある */
export function checkEntry(ctx, ev) {
  const out = { file: slash(ev?.file ?? ''), startLine: Number(ev?.startLine), endLine: Number(ev?.endLine ?? ev?.startLine), quote: String(ev?.quote ?? '') };
  const fail = reason => ({ ...out, ok: false, reason });
  const f = ctx.open(ev?.file);
  if (f.error) return fail(f.error);
  out.file = f.rel;
  const { startLine: s, endLine: e } = out;
  if (!Number.isInteger(s) || !Number.isInteger(e) || s < 1 || e < s) return fail(`行番号（${ev?.startLine}〜${ev?.endLine}）が正しくありません`);
  if (e > f.lines.length) return fail(`${f.rel} は ${f.lines.length} 行までです（${s}〜${e} 行目は範囲の外）`);
  if (e - s + 1 > MAX_SPAN) return fail(`行の範囲が広すぎます（${e - s + 1} 行。${MAX_SPAN} 行まで）`);
  const q = squash(out.quote);
  if (q.length < MIN_QUOTE) return fail('引用が短すぎるか、ありません');
  if (q.length > MAX_QUOTE) return fail('引用が長すぎます');
  if (!squash(f.lines.slice(s - 1, e).join('\n')).includes(q)) {
    return fail(squash(f.text).includes(q) ? `引用は ${f.rel} にありますが、${s}〜${e} 行目にはありません` : `引用が ${f.rel} に見つかりません`);
  }
  return { ...out, ok: true };
}

const KEYWORDS = new Set(('if else for while do switch case break continue return function var let const class new this super import export from default ' +
  'try catch finally throw typeof instanceof void delete await async yield static get set of in true false null undefined ' +
  'def and not or is None True False self pass with as lambda print require module exports').split(' '));

/** そのファイルが、その名前を定義しているか（関数・クラス・変数・メソッド・公開する名前） */
export function definesName(text, name) {
  const n = reEsc(name);
  return [
    `\\bfunction\\s*\\*?\\s+${n}\\b`,
    `\\b(?:const|let|var)\\s+${n}\\b`,
    `\\bclass\\s+${n}\\b`,
    `\\bdef\\s+${n}\\b`,
    `(?:^|[\\s,{])${n}\\s*[:=]\\s*(?:async\\s+)?(?:function\\b|\\(|[A-Za-z_$][\\w$]*\\s*=>)`,
    `(?:^|\\n)[ \\t]*(?:(?:async|static|export)\\s+)*${n}\\s*\\([^)\\n]*\\)\\s*\\{`,
    `\\bexports\\.${n}\\b`,
  ].some(p => new RegExp(p).test(text));
}

function stringLiterals(quote) {
  const out = [];
  for (const m of String(quote).matchAll(/(['"`])((?:(?!\1)[^\n])+)\1/g)) out.push(m[2]);
  return out;
}

const EXTS = ['', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.py', '.gs', '.html', '.css', '/index.js', '/index.mjs', '/index.ts', '/__init__.py'];

/**
 * つながりの出典が、呼ぶ側から呼ばれる側を指しているか。
 * 引用の中に、(1) 呼ばれる側のファイルを読み込む記述、(2) 呼ばれる側で定義された名前の呼び出し、(3) 呼ばれる側にもある HTTP のパス
 * のどれかがあれば { ok: true, how }。
 */
export function referencesCallee(ctx, evFile, quote, calleeFiles) {
  const callee = calleeFiles.map(slash);
  const dir = path.posix.dirname(evFile);
  const lits = stringLiterals(quote);
  // (1) 読み込み・ファイル名
  // Windows の \ 区切りや、バッチ・シェルのフォルダ変数（%~dp0、$DIR/ など）で始まるパスも、ファイル名として見る
  const specs = lits.map(s => s.split(/[?#]/)[0]).filter(Boolean)
    .map(s => !/\s/.test(s) ? slash(s).replace(/^(%~dp0|%[A-Za-z_]\w*%\/|\$\{?[A-Za-z_]\w*\}?\/)/, '') : s);
  for (const m of String(quote).matchAll(/\b(?:from|import)\s+([A-Za-z_][\w.]*)/g)) specs.push('py:' + m[1]);   // Python の import
  for (const spec of specs) {
    if (spec.startsWith('py:')) {
      const p = spec.slice(3).replace(/^\.+/, '').replace(/\./g, '/');
      if (!p) continue;
      for (const base of [path.posix.join(dir, p), p]) for (const ext of ['.py', '/__init__.py']) if (callee.includes(path.posix.normalize(base + ext))) return { ok: true, how: 'import', detail: spec.slice(3) };
      continue;
    }
    if (!/[./]/.test(spec) || /\s/.test(spec) || /^[a-z]+:\/\//i.test(spec)) continue;
    const rel = path.posix.normalize(path.posix.join(dir, spec));
    for (const ext of EXTS) if (callee.includes(rel + ext)) return { ok: true, how: 'import', detail: spec };
    const bare = spec.replace(/^(\.{1,2}\/)+/, '').replace(/^\/+/, '');
    if (/\.[A-Za-z0-9]+$/.test(bare) && callee.some(c => c === bare || c.endsWith('/' + bare))) return { ok: true, how: 'import', detail: spec };
  }
  // (2) 名前での呼び出し（呼ばれる側で定義され、呼ぶ側のこのファイルでは定義されていない名前）
  const own = ctx.open(evFile).text || '';
  const calleeTexts = callee.map(c => ctx.open(c).text || '');
  const names = new Set();
  for (const m of String(quote).matchAll(/(?:\bnew\s+|\.)?([A-Za-z_$][\w$]*)(\s*\()?/g)) {
    const [whole, name, call] = m;
    if (name.length < 3 || KEYWORDS.has(name)) continue;
    if (call || whole.startsWith('.') || whole.startsWith('new')) names.add(name);
  }
  for (const name of names) {
    if (calleeTexts.some(t => definesName(t, name)) && !definesName(own, name)) return { ok: true, how: 'call', detail: name };
  }
  // (3) HTTP のパス（呼ばれる側のファイルにも、同じパスの文字列がある）
  for (const lit of lits) {
    const m = lit.match(/^(?:https?:\/\/[^/\s]+)?(\/[A-Za-z0-9_\-./]*)/);
    if (!m) continue;
    const p = m[1].replace(/\/+$/, '');
    if (p.length < 4 || !/[A-Za-z]{3}/.test(p)) continue;
    const pats = [reEsc(p), reEsc(p.replace(/\//g, '\\/'))].map(x => new RegExp(`(?<![A-Za-z0-9_.-])${x}(?![A-Za-z0-9_-])`));
    if (calleeTexts.some(t => pats.some(re => re.test(t)))) return { ok: true, how: 'http', detail: p };
  }
  return { ok: false };
}

function autoLayout(panels, links) {
  const depth = new Map(panels.map(p => [p.id, 0]));
  for (let i = 0; i < panels.length; i++) {            // 呼ぶ側を左、呼ばれる側を右へ（循環があっても部品の数で打ち切る）
    let moved = false;
    for (const l of links) if (depth.get(l.to) < depth.get(l.from) + 1 && depth.get(l.from) + 1 < panels.length) { depth.set(l.to, depth.get(l.from) + 1); moved = true; }
    if (!moved) break;
  }
  const rows = new Map();
  for (const p of panels) {
    const d = depth.get(p.id), r = rows.get(d) || 0;
    rows.set(d, r + 1);
    p.x = 40 + d * 360; p.y = 60 + r * 230;
  }
}

/**
 * AI が出した構成図（raw）の出典を照合し、通ったものだけで設計図を作る。
 * 戻り値：{ design, unverified, counts }。design.unverified と design.reverse にも同じ内容を入れる。
 */
export function checkEvidence(projectDir, raw, meta = {}) {
  const ctx = evidenceContext(projectDir);
  const unverified = [];
  const counts = { panels: { proposed: 0, kept: 0, dropped: 0 }, links: { proposed: 0, kept: 0, dropped: 0 }, shared: { proposed: 0, kept: 0, dropped: 0 }, evidence: { proposed: 0, valid: 0 } };
  const evList = x => (Array.isArray(x?.evidence) ? x.evidence : x?.evidence ? [x.evidence] : []).slice(0, 12);
  const tally = checked => { counts.evidence.proposed += checked.length; counts.evidence.valid += checked.filter(c => c.ok).length; };
  const clean = c => ({ file: c.file, startLine: c.startLine, endLine: c.endLine, quote: c.quote, ...(c.how ? { how: c.how } : {}) });
  const drop = (kind, item, reason, checked = []) => { counts[kind === 'panel' ? 'panels' : kind === 'link' ? 'links' : 'shared'].dropped++; unverified.push({ kind, ...item, reason, evidence: checked.map(c => ({ ...clean(c), ok: !!c.ok, reason: c.reason || '' })) }); };

  // 部品：ファイルが実在し、出典がその部品のファイルの中にあること
  const panels = [], owner = new Map(), ids = new Set();
  for (const p of Array.isArray(raw?.panels) ? raw.panels : []) {
    if (!p || typeof p !== 'object') continue;
    counts.panels.proposed++;
    const id = String(p.id || `P${counts.panels.proposed}`), name = String(p.name || '名前のない部品');
    const item = { id, name, role: String(p.role || ''), files: (Array.isArray(p.files) ? p.files : [p.files]).filter(Boolean).map(slash) };
    const files = [], fileNotes = [];
    for (const f of item.files) {
      const o = ctx.open(f);
      if (o.error) fileNotes.push(o.error);
      else if (owner.has(o.rel)) fileNotes.push(`${o.rel} は「${owner.get(o.rel).name}」にすでに入っています`);
      else if (!files.includes(o.rel)) files.push(o.rel);
    }
    const checked = evList(p).map(ev => {
      const c = checkEntry(ctx, ev);
      return c.ok && !files.includes(c.file) ? { ...c, ok: false, reason: `${c.file} はこの部品のファイルではありません` } : c;
    });
    tally(checked);
    const good = checked.filter(c => c.ok);
    if (ids.has(id)) { drop('panel', item, `同じ ID（${id}）の部品がすでにあります`, checked); continue; }
    if (!files.length) { drop('panel', item, fileNotes[0] || 'ファイルが書かれていません', checked); continue; }
    if (!good.length) { drop('panel', item, checked.find(c => !c.ok)?.reason || '出典がありません', checked); continue; }
    for (const note of fileNotes) unverified.push({ kind: 'file', id, name, reason: note, evidence: [] });   // 実在しないファイルだけを外し、部品は残す
    ids.add(id);
    const panel = { id, name, role: item.role, files, notes: '', status: 'done', evidence: good.map(clean) };
    for (const f of files) owner.set(f, panel);
    panels.push(panel);
    counts.panels.kept++;
  }

  // つながり：両端が通った部品で、出典が呼ぶ側のファイルにあり、その引用が呼ばれる側を指していること
  const links = [];
  const nameOf = id => panels.find(p => p.id === id)?.name || String(raw?.panels?.find?.(p => p?.id === id)?.name || id);
  for (const l of Array.isArray(raw?.links) ? raw.links : []) {
    if (!l || typeof l !== 'object') continue;
    counts.links.proposed++;
    const item = { from: String(l.from), to: String(l.to), fromName: nameOf(l.from), toName: nameOf(l.to), label: String(l.label || '') };
    const a = panels.find(p => p.id === item.from), b = panels.find(p => p.id === item.to);
    if (!a || !b) { const c0 = evList(l).map(ev => checkEntry(ctx, ev)); tally(c0); drop('link', item, `「${!a ? item.fromName : item.toName}」が図にありません（照合を通らなかったか、存在しない部品）`, c0); continue; }
    const checked = evList(l).map(ev => {
      const c = checkEntry(ctx, ev);
      if (!c.ok) return c;
      if (!a.files.includes(c.file)) return { ...c, ok: false, reason: `出典が呼ぶ側（「${a.name}」）のファイルではありません` };
      const ref = referencesCallee(ctx, c.file, c.quote, b.files);
      return ref.ok ? { ...c, how: ref.how } : { ...c, ok: false, reason: `引用の中に、「${b.name}」を読み込む・呼ぶ記述が見つかりません` };
    });
    tally(checked);
    const good = checked.filter(c => c.ok);
    if (a === b) { drop('link', item, '同じ部品へのつながりです', checked); continue; }
    if (!good.length) { drop('link', item, checked.find(c => !c.ok)?.reason || '出典がありません', checked); continue; }
    const same = links.find(x => x.from === a.id && x.to === b.id);
    if (same) {                                               // 同じ向きの2本目は、1本目にまとめる
      if (item.label && !same.label.includes(item.label)) same.label = [same.label, item.label].filter(Boolean).join('、');
      same.evidence.push(...good.map(clean));
    } else links.push({ id: `L${links.length + 1}`, from: a.id, to: b.id, label: item.label, evidence: good.map(clean) });
    counts.links.kept++;
  }

  // 共通の約束：出典の行と引用が合っていること（中身の意味までは機械では確かめられない）
  const sharedItems = [];
  for (const s of Array.isArray(raw?.shared) ? raw.shared : []) {
    const item = { text: squash(typeof s === 'string' ? s : s?.text) };
    if (!item.text) continue;
    counts.shared.proposed++;
    const checked = evList(typeof s === 'string' ? null : s).map(ev => checkEntry(ctx, ev));
    tally(checked);
    const good = checked.filter(c => c.ok);
    if (!good.length) { drop('shared', item, checked.find(c => !c.ok)?.reason || '出典がありません', checked); continue; }
    sharedItems.push({ text: item.text, evidence: good.map(clean) });
    counts.shared.kept++;
  }

  autoLayout(panels, links);
  const at = meta.at || new Date().toISOString();
  for (const p of panels) p.lastRun = { at, mode: 'reverse', notes: `コードから作りました（出典 ${p.evidence.length} 件を照合済み）` };
  const design = normalize({
    title: String(raw?.title || path.basename(path.resolve(projectDir))), summary: String(raw?.summary || ''), stack: String(raw?.stack || ''),
    shared: sharedItems.map(s => s.text).join('\n'), sharedItems, panels, links, unverified,
    reverse: { at, counts, ...(meta.model ? { model: meta.model } : {}), ...(meta.usage ? { usage: meta.usage } : {}) },
  });
  return { design, unverified: design.unverified || [], counts };
}

// ---------- Claude Code の起動 ----------

/**
 * `claude -p --output-format json` を、読むだけの道具で起動する。依頼文は標準入力で渡す。
 * 戻り値：{ ok, text, usage, sessionId, model, error }
 */
export function runClaudeJson({ claudeCmd = ['claude'], cwd, prompt, tools = READ_ONLY_TOOLS, model = '', system = '', timeoutMs = 15 * 60 * 1000, onSpawn = null, env = process.env }) {
  return new Promise(resolve => {
    const argv = [...claudeCmd.slice(1), '-p', '--output-format', 'json', '--permission-mode', 'default', '--allowedTools', tools];
    if (system) argv.push('--append-system-prompt', system);
    if (model) argv.push('--model', model);
    let proc;
    try { proc = spawn(claudeCmd[0], argv, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); }
    catch (e) { return resolve({ ok: false, error: `Claude Code を起動できませんでした（${e.message}）。Claude Code が入っているか確かめてください。` }); }
    if (onSpawn) onSpawn(proc);
    let out = '', err = '', timedOut = false, settled = false;
    const done = r => { if (!settled) { settled = true; clearTimeout(timer); resolve(r); } };
    const timer = setTimeout(() => { timedOut = true; try { proc.kill(); } catch { /* もう終わっている */ } }, timeoutMs);
    proc.stdout.on('data', c => { out += c.toString('utf8'); });
    proc.stderr.on('data', c => { err += c.toString('utf8'); });
    proc.on('error', e => done({ ok: false, error: `Claude Code を起動できませんでした（${e.code || e.message}）。ターミナルで「claude」が動くか確かめてください。` }));
    proc.on('close', () => {
      if (timedOut) return done({ ok: false, error: `時間切れで止めました（${Math.round(timeoutMs / 60000)} 分）` });
      let e = null;
      try { const j = JSON.parse(out.trim()); e = Array.isArray(j) ? j.filter(x => x?.type === 'result').pop() : j; } catch { /* JSON でない */ }
      if (!e) {
        const last = out.trim().split('\n').reverse().find(l => { try { return JSON.parse(l).type === 'result'; } catch { return false; } });
        if (last) e = JSON.parse(last);
      }
      if (!e) return done({ ok: false, error: (err.trim() || out.trim() || 'Claude Code から結果が返りませんでした').slice(-400) });
      const text = String(e.result || '');
      const usage = usageOf(e);
      const used = Object.keys(e.modelUsage || {});
      const base = { text, usage, sessionId: e.session_id || '', model: used.join(', ') || model || '' };
      if (/Not logged in|Please run \/login|Invalid API key/i.test(text)) return done({ ...base, ok: false, login: true, error: 'Claude Code にログインしていません。ターミナルで「claude」を起動し、/login でログインしてから、もう一度押してください。' });
      if (e.is_error) return done({ ...base, ok: false, error: text.slice(-400) || 'Claude Code の作業が失敗しました' });
      done({ ...base, ok: true });
    });
    proc.stdin.on('error', () => { /* 起動に失敗したときの EPIPE */ });
    proc.stdin.write(prompt); proc.stdin.end();
  });
}

/**
 * 今あるコードから構成図を作る。
 * opts: { claudeCmd, model, system, timeoutMs, onSpawn, prevUsage }
 * 戻り値は設計図。照合できなかった項目は design.unverified、数は design.reverse.counts に入る。
 */
export async function reverse(projectDir, opts = {}) {
  const dir = path.resolve(projectDir);
  const prompt = buildReversePrompt(dir);
  const r = await runClaudeJson({ claudeCmd: opts.claudeCmd, cwd: dir, prompt, model: opts.model, system: opts.system, timeoutMs: opts.timeoutMs, onSpawn: opts.onSpawn });
  if (!r.ok) throw Object.assign(new Error(r.error), { usage: r.usage || null, login: !!r.login });
  const raw = parseReverse(r.text);
  if (!raw) throw Object.assign(new Error('Claude Code の答えから、構成図（JSON）を読み取れませんでした。もう一度押してみてください。'), { usage: r.usage, text: r.text });
  const { design } = checkEvidence(dir, raw, { usage: r.usage, model: r.model });
  design.usage = addUsage(opts.prevUsage || null, r.usage);
  if (opts.keepRaw) Object.defineProperty(design, 'raw', { value: raw, enumerable: false });
  return design;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : ''; };
  const dir = args.find((a, i) => !a.startsWith('--') && !(i > 0 && ['--model', '--out'].includes(args[i - 1])));
  if (!dir) { console.error('使い方：node src/reverse.mjs <プロジェクトのフォルダ> [--model sonnet] [--out 結果.json]'); process.exit(2); }
  const claudeCmd = process.env.KUMITATE_CLAUDE_CMD ? JSON.parse(process.env.KUMITATE_CLAUDE_CMD) : ['claude'];
  try {
    const design = await reverse(dir, { claudeCmd, model: opt('--model'), keepRaw: true });
    const c = design.reverse.counts;
    if (opt('--out')) fs.writeFileSync(opt('--out'), JSON.stringify({ design, raw: design.raw }, null, 2) + '\n');
    else console.log(JSON.stringify(design, null, 2));
    console.error(`部品 ${c.panels.kept}/${c.panels.proposed}・つながり ${c.links.kept}/${c.links.proposed}・共通の約束 ${c.shared.kept}/${c.shared.proposed} が照合を通りました（通らなかったものは unverified）`);
  } catch (e) { console.error(e.message); process.exit(1); }
}

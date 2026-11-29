// kumitate — 設計図（kumitate.json）の扱いと、Claude Code に渡す依頼文づくり。
// 画面・サーバ・テストのどこからでも使えるように、副作用のない関数だけを置く。

export const STATUS = {
  todo: '未着手',
  running: 'AI が作業中',
  done: 'できた',
  needsFix: '直す必要あり',
  drift: '設計からはみ出し',
};

export function emptyDesign(title = '新しいアプリ') {
  return { version: 1, title, summary: '', stack: '', shared: '', panels: [], links: [] };
}

let counter = 0;
export function newId(prefix, existing) {
  const used = new Set(existing);
  let id;
  do { counter += 1; id = `${prefix}${counter}`; } while (used.has(id));
  return id;
}

/** 出典（ファイル・行・引用）の形をそろえる。形が壊れたものは捨てる */
export function cleanEvidence(list) {
  const out = [];
  for (const e of Array.isArray(list) ? list : []) {
    const s = Number(e?.startLine), t = Number(e?.endLine ?? e?.startLine);
    if (!e || !e.file || !Number.isInteger(s) || !Number.isInteger(t)) continue;
    out.push({ file: String(e.file).replace(/\\/g, '/'), startLine: s, endLine: t, quote: String(e.quote || ''), ...(e.how ? { how: String(e.how) } : {}) });
  }
  return out;
}

/** 設計図の形を確かめ、壊れた部分を直して返す（読み込み時に必ず通す） */
export function normalize(d) {
  const out = emptyDesign(d?.title || '新しいアプリ');
  out.summary = String(d?.summary || '');
  out.stack = String(d?.stack || '');
  out.shared = String(d?.shared || '');
  if (d?.usage && typeof d.usage === 'object') out.usage = d.usage;
  if (d?.session && typeof d.session.id === 'string') out.session = { id: d.session.id, at: String(d.session.at || '') };
  // 「コードから作る」（src/reverse.mjs）の結果：出典、照合できなかった項目、そのときの数
  if (Array.isArray(d?.sharedItems)) out.sharedItems = d.sharedItems.filter(s => s && s.text).map(s => ({ text: String(s.text), evidence: cleanEvidence(s.evidence) }));
  if (Array.isArray(d?.unverified)) out.unverified = d.unverified.filter(u => u && typeof u === 'object');
  if (d?.reverse && typeof d.reverse === 'object') out.reverse = d.reverse;
  const ids = new Set();
  for (const p of Array.isArray(d?.panels) ? d.panels : []) {
    if (!p || !p.id || ids.has(p.id)) continue;
    ids.add(p.id);
    out.panels.push({
      id: String(p.id),
      name: String(p.name || '名前のない部品'),
      role: String(p.role || ''),
      files: (Array.isArray(p.files) ? p.files : String(p.files || '').split(/[,\n]/)).map(s => String(s).trim()).filter(Boolean),
      notes: String(p.notes || ''),
      status: STATUS[p.status] ? p.status : 'todo',
      x: Number.isFinite(p.x) ? p.x : 40, y: Number.isFinite(p.y) ? p.y : 40,
      lastRun: p.lastRun || null,
    });
    const ev = cleanEvidence(p.evidence);
    if (ev.length) out.panels[out.panels.length - 1].evidence = ev;
  }
  for (const l of Array.isArray(d?.links) ? d.links : []) {
    if (!l || !ids.has(l.from) || !ids.has(l.to) || l.from === l.to) continue;
    out.links.push({ id: String(l.id || `L${out.links.length + 1}`), from: l.from, to: l.to, label: String(l.label || '') });
    const ev = cleanEvidence(l.evidence);
    if (ev.length) out.links[out.links.length - 1].evidence = ev;
  }
  return out;
}

/** 設計図の問題点（AI に頼む前に知らせる） */
export function lint(d) {
  const issues = [];
  const fileOwner = new Map();
  for (const p of d.panels) {
    if (!p.role.trim()) issues.push({ panel: p.id, level: 'warn', text: `「${p.name}」の役割が空です。AI が何を作ればよいか分かりません` });
    if (!p.files.length) issues.push({ panel: p.id, level: 'info', text: `「${p.name}」のファイルが決まっていません。AI に決めてもらいます` });
    for (const f of p.files) {
      if (fileOwner.has(f) && fileOwner.get(f) !== p.id) {
        const other = d.panels.find(x => x.id === fileOwner.get(f));
        issues.push({ panel: p.id, level: 'warn', text: `ファイル ${f} が「${other?.name}」と「${p.name}」の両方に入っています。担当がぶつかります` });
      } else fileOwner.set(f, p.id);
    }
    if (/(^|\/)\.\.(\/|$)/.test(p.files.join('\n')) || p.files.some(f => /^([a-zA-Z]:|\/)/.test(f))) {
      issues.push({ panel: p.id, level: 'error', text: `「${p.name}」のファイルにプロジェクトの外を指す場所があります` });
    }
  }
  for (const l of d.links) {
    const a = d.panels.find(p => p.id === l.from), b = d.panels.find(p => p.id === l.to);
    if (!l.label.trim()) issues.push({ link: l.id, level: 'warn', text: `「${a?.name}」→「${b?.name}」の約束（何を呼ぶ・渡すか）が書かれていません` });
    else if (!isConcrete(l.label)) issues.push({ link: l.id, level: 'warn', text: `「${a?.name}」→「${b?.name}」の約束「${l.label}」があいまいです。URL・関数名・データの形（例：GET /api/books → [{id, title}]、save(books)）を書くと、部品どうしの食い違いを防げます` });
  }
  if (d.panels.length >= 3 && !d.shared.trim()) issues.push({ level: 'info', text: '「共通の約束」（データの形・API の一覧）が空です。部品をばらばらに作るときは、ここに書くと名前の食い違いを防げます' });
  return issues;
}

function panelLine(d, p) {
  const files = p.files.length ? p.files.join(', ') : '（未定。あなたが決めてよい）';
  return `- [${p.id}] ${p.name}\n  役割: ${p.role || '（未記入）'}\n  ファイル: ${files}${p.notes ? `\n  メモ: ${p.notes}` : ''}`;
}

/** 約束が具体的か（URL・関数呼び出し・データの形・英字の名前のどれかを含むか） */
export function isConcrete(label) {
  return /\/[a-z]|[A-Za-z_]\w*\s*\(|[{[]|[A-Za-z_]{3,}|=>|→\s*\S/.test(String(label));
}

export function overview(d) {
  const lines = [];
  lines.push(`# 全体の設計（利用者が kumitate で描いた構成図）`);
  lines.push(`アプリ: ${d.title}${d.summary ? ` — ${d.summary}` : ''}`);
  if (d.stack) lines.push(`使う技術: ${d.stack}`);
  if (d.shared.trim()) lines.push('', '## 共通の約束（データの形・API。すべての部品がこれに合わせる）', d.shared.trim());
  lines.push('', '## 部品');
  for (const p of d.panels) lines.push(panelLine(d, p));
  lines.push('', '## つながり（矢印は 呼ぶ側・使う側 → 呼ばれる側・使われる側。ラベルはその約束）');
  if (!d.links.length) lines.push('- （なし）');
  for (const l of d.links) {
    const a = d.panels.find(p => p.id === l.from), b = d.panels.find(p => p.id === l.to);
    lines.push(`- [${a.id}] ${a.name} → [${b.id}] ${b.name}: ${l.label || '（未記入）'}`);
  }
  return lines.join('\n');
}

const RESULT_RULE = [
  '## 最後に必ずすること',
  '作業の最後に、次の形の1行だけを出力してください（kumitate が読み取ります）。',
  'KUMITATE_RESULT {"files": ["変更・作成したファイルのパス"], "status": "done または partial", "notes": "利用者への一言（日本語）"}',
].join('\n');

/**
 * Claude Code に渡す依頼文を作る。
 * mode: 'build'（部品を作る） | 'fix'（指示どおり直す） | 'all'（全体を作る） | 'check'（設計とコードのずれを調べる・読むだけ）
 */
export function buildPrompt(d, { mode, panelId, instruction = '' }) {
  const parts = [overview(d), ''];
  if (mode === 'all') {
    parts.push('# 今回の仕事', 'この設計どおりにアプリ全体を作ってください。',
      '- 部品ごとに、書かれたファイルの中に実装する（ファイルが未定の部品は、適切なパスを決める）',
      '- 矢印のラベルが、部品どうしの受け渡し（関数の引数・戻り値、API、イベントなど）の約束です。名前と形をそろえる',
      '- 設計図にない大きな部品を勝手に足さない。必要だと思ったら notes に書く',
      '- 可能ならテストを書いて動かす');
    if (instruction) parts.push('', `利用者からの追加の指示: ${instruction}`);
  } else if (mode === 'check') {
    parts.push('# 今回の仕事（読むだけ。ファイルを変更しないこと）',
      '今のコードがこの設計どおりになっているかを調べ、部品ごとに次の形で1行ずつ出力してください。',
      'KUMITATE_CHECK {"panel": "部品のID", "ok": true または false, "reason": "ずれの説明（日本語）"}',
      '設計にないのにコードにある大きな部品があれば、panel を "extra" にして書いてください。');
    return parts.join('\n');
  } else {
    const p = d.panels.find(x => x.id === panelId);
    if (!p) throw new Error('unknown panel ' + panelId);
    const ins = d.links.filter(l => l.to === p.id).map(l => {
      const a = d.panels.find(x => x.id === l.from); return `- [${a.id}] ${a.name} から呼ばれる・使われる: ${l.label || '（未記入。約束を決めて notes に書く）'}`;
    });
    const outs = d.links.filter(l => l.from === p.id).map(l => {
      const b = d.panels.find(x => x.id === l.to); return `- [${b.id}] ${b.name} を呼ぶ・使う: ${l.label || '（未記入。約束を決めて notes に書く）'}`;
    });
    parts.push('# 今回の仕事', mode === 'fix'
      ? `部品 [${p.id}] ${p.name} を、次の指示どおりに直してください。\n指示: ${instruction || '（指示なし）'}`
      : `部品 [${p.id}] ${p.name} を作ってください。${instruction ? `\n利用者からの追加の指示: ${instruction}` : ''}`);
    parts.push('', '## この部品の約束（つながり）', ...(ins.length ? ins : ['- この部品を呼ぶ部品: なし']), ...(outs.length ? outs : ['- この部品が呼ぶ部品: なし']));
    parts.push('', '## 守ること',
      `- 変更してよいのは、この部品のファイル（${p.files.length ? p.files.join(', ') : 'まだ決まっていないので、あなたが決める'}）だけ`,
      '- ほかの部品のファイルは読んで合わせてよいが、変更はしない。つながりのために必要な変更があれば、変更せずに notes に書く',
      '- 約束があいまいなときは、共通の約束 → すでにある相手の部品のコード の順に合わせる。どちらもなければ、決めた形を notes に書く',
      '- つながりの約束（名前・形）を守る。相手の部品がまだなければ、約束どおりの形を前提に書く',
      '- 可能ならテストを書いて動かす');
  }
  // 実測（docs/EVALUATION.md）で、確認のために起動したサーバが前景のまま戻らず、9回中3回止まった。
  parts.push('', '## 動かして確かめるとき',
    '- サーバなど終わらないプログラムを前景で起動しない。バックグラウンドで起動し、確かめ終わったら必ず止める（timeout などで時間を区切ってもよい）');
  parts.push('', RESULT_RULE);
  return parts.join('\n');
}

/** Claude Code の最終出力から KUMITATE_RESULT / KUMITATE_CHECK を取り出す */
export function parseResult(text) {
  const s = String(text || '');
  let result = null;
  const m = s.match(/KUMITATE_RESULT\s+(\{[^\n]*\})/);
  if (m) { try { result = JSON.parse(m[1]); } catch { result = null; } }
  const checks = [];
  for (const c of s.matchAll(/KUMITATE_CHECK\s+(\{[^\n]*\})/g)) { try { checks.push(JSON.parse(c[1])); } catch { /* 読めない行は飛ばす */ } }
  return { result, checks };
}

/**
 * 作業の前後の変更ファイルを見て、部品の担当からはみ出した変更を見つける。
 * allowed: この部品のファイル（空なら AI が決めたもの＝結果の files を担当に加える）
 */
export function findDrift(d, panelId, changedFiles, reportedFiles = []) {
  if (!panelId) return [];
  const p = d.panels.find(x => x.id === panelId);
  if (!p) return [];
  const owned = new Set(p.files.length ? p.files : reportedFiles);
  const others = new Map();
  for (const q of d.panels) if (q.id !== panelId) for (const f of q.files) others.set(f, q);
  const norm = f => f.replace(/\\/g, '/').replace(/^\.\//, '');
  const drift = [];
  for (const raw of changedFiles) {
    const f = norm(raw);
    if (owned.has(f) || f === 'kumitate.json') continue;
    if (/(^|\/)(test|tests|__tests__)\//.test(f) || /\.(test|spec)\.[a-z]+$/.test(f)) continue; // テストは許す
    const q = others.get(f);
    drift.push({ file: f, owner: q ? q.name : null, text: q ? `「${q.name}」のファイル ${f} を変更しました` : `どの部品にも入っていないファイル ${f} を変更しました` });
  }
  return drift;
}

/** 依存の順（矢印の元から先へ）に部品を並べる。循環があれば残りを後ろにつける */
export function buildOrder(d) {
  const indeg = new Map(d.panels.map(p => [p.id, 0]));
  for (const l of d.links) indeg.set(l.to, indeg.get(l.to) + 1);
  const q = d.panels.filter(p => indeg.get(p.id) === 0).map(p => p.id);
  const out = [];
  while (q.length) {
    const id = q.shift(); out.push(id);
    for (const l of d.links.filter(x => x.from === id)) { indeg.set(l.to, indeg.get(l.to) - 1); if (indeg.get(l.to) === 0) q.push(l.to); }
  }
  for (const p of d.panels) if (!out.includes(p.id)) out.push(p.id);
  return out;
}

export const EXAMPLE = normalize({
  title: 'やることリスト',
  summary: 'ブラウザでやることを追加・完了・削除できる小さなアプリ',
  stack: 'Node.js（追加のパッケージなし）、ブラウザの素の JavaScript',
  panels: [
    { id: 'P1', name: '画面', role: 'やることの一覧・追加の入力欄・完了と削除のボタンを表示する', files: ['public/index.html', 'public/app.js'], x: 40, y: 60 },
    { id: 'P2', name: 'API サーバ', role: 'GET /api/todos で一覧、POST で追加、PATCH で完了、DELETE で削除を受け付ける', files: ['server.js'], x: 480, y: 60 },
    { id: 'P3', name: '保存', role: 'やることを data/todos.json に読み書きする', files: ['store.js'], x: 920, y: 60 },
  ],
  links: [
    { from: 'P1', to: 'P2', label: 'fetch で JSON（{id, text, done}）' },
    { from: 'P2', to: 'P3', label: 'load() / save(todos) を呼ぶ' },
  ],
});

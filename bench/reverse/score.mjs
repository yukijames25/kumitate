// 「コードから作る」の図を、手で書いた正解（bench/reverse/keys/*.json）と比べる。AI の採点は使わない。
//   node bench/reverse/score.mjs <結果.json> <正解.json> <コードのフォルダ>
//
// 決めごと（測る前に決めた。変えたら docs/EVALUATION.md に書く）：
// - 部品は「ファイルの重なり」で正解の部品に対応づける（名前は見ない。分け方の細かさが違っても比べられるように）
//   - 正解の「必須」の部品とファイルが重なる   → 正しい
//   - 「あってもなくてもよい」部品（データ・設定・ビルドの出力・docs の下のスクリプト）とだけ重なる → 数えない
//   - 正解のどのファイルとも重ならない（README など）→ 正解にない部品（誤り）
// - つながり A→B は、正解の依存（ファイル f→g）のうち f が A、g が B に入っているものがあれば正しい
//   - 必須の依存があれば正しい。「あってもなくてもよい」依存だけなら数えない。どれもなければ「正解にないつながり」（誤り）
// - 再現率：必須の部品のうち、図のどれかの部品に入ったもの。必須のつながり（部品の組）のうち、図の矢印で表されたもの
//   - 2つの必須の部品が1つのパネルにまとめられると、その間のつながりは図に出せないので「見逃し」に数える（厳しめ）
// - 作り話：存在しないファイルを持つ部品、正解にない部品、正解にないつながり。目標は 0
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function score(design, key, projectDir) {
  const compOf = new Map();
  for (const c of key.components) for (const f of c.files) compOf.set(f, c);
  const panelFiles = new Map(design.panels.map(p => [p.id, new Set(p.files)]));

  const panels = { diagram: design.panels.length, correct: 0, optional: 0, notInKey: [], missingFile: [] };
  for (const p of design.panels) {
    const missing = p.files.filter(f => !fs.existsSync(path.join(projectDir, f)));
    if (missing.length) panels.missingFile.push({ panel: p.name, files: missing });
    const comps = p.files.map(f => compOf.get(f)).filter(Boolean);
    if (comps.some(c => c.required)) panels.correct++;
    else if (comps.length) panels.optional++;
    else panels.notInKey.push({ panel: p.name, files: p.files });
  }
  const required = key.components.filter(c => c.required);
  const found = required.filter(c => design.panels.some(p => p.files.some(f => c.files.includes(f))));
  panels.keyRequired = required.length;
  panels.recalled = found.length;
  panels.missed = required.filter(c => !found.includes(c)).map(c => c.name);
  panels.precision = ratio(panels.correct, panels.diagram - panels.optional);
  panels.recall = ratio(panels.recalled, panels.keyRequired);

  const links = { diagram: design.links.length, correct: 0, optional: 0, notInKey: [] };
  const name = id => design.panels.find(p => p.id === id)?.name || id;
  const covered = new Set();
  for (const l of design.links) {
    const A = panelFiles.get(l.from), B = panelFiles.get(l.to);
    const hits = key.deps.filter(d => A.has(d.from) && B.has(d.to));
    hits.forEach(d => covered.add(d));
    if (hits.some(d => d.required)) links.correct++;
    else if (hits.length) links.optional++;
    else links.notInKey.push({ from: name(l.from), to: name(l.to), label: l.label, evidence: (l.evidence || []).map(e => `${e.file}:${e.startLine}-${e.endLine} ${e.quote}`) });
  }
  const pairs = new Map();   // 必須のつながりを、部品の組でまとめる
  for (const d of key.deps.filter(x => x.required)) {
    const k = `${compOf.get(d.from).name} → ${compOf.get(d.to).name}`;
    pairs.set(k, (pairs.get(k) || false) || covered.has(d));
  }
  links.keyRequired = pairs.size;
  links.recalled = [...pairs.values()].filter(Boolean).length;
  links.missed = [...pairs].filter(([, v]) => !v).map(([k]) => k);
  links.precision = ratio(links.correct, links.diagram - links.optional);
  links.recall = ratio(links.recalled, links.keyRequired);

  const sourceFiles = [...compOf.keys()].filter(f => compOf.get(f).required);
  const coverage = ratio(sourceFiles.filter(f => design.panels.some(p => p.files.includes(f))).length, sourceFiles.length);
  const invented = panels.missingFile.length + panels.notInKey.length + links.notInKey.length;
  return { panels, links, coverage, invented, checker: design.reverse?.counts || null, unverified: (design.unverified || []).map(u => ({ kind: u.kind, what: u.name || u.text || `${u.fromName} → ${u.toName}`, reason: u.reason })) };
}
function ratio(a, b) { return b ? Math.round((a / b) * 1000) / 1000 : null; }

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [resultFile, keyFile, dir] = process.argv.slice(2);
  const r = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
  console.log(JSON.stringify(score(r.design, JSON.parse(fs.readFileSync(keyFile, 'utf8')), dir), null, 2));
}

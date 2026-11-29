#!/usr/bin/env node
// kumitate guard — Claude Code の PreToolUse フック。部品の担当外への書き込みを、書く前に止める。
// kumitate が Claude Code を起動するときに --settings で登録し、次の環境変数で範囲を渡す：
//   KUMITATE_PROJECT   プロジェクトのフォルダ（この外には書かせない）
//   KUMITATE_ALLOWED   JSON 配列。書いてよいファイル（空なら「ほかの部品のもの以外」は書いてよい）
//   KUMITATE_FORBIDDEN JSON 配列。ほかの部品のファイル（書いてはいけない）
// 止めるときは終了コード 2 と理由（標準エラー）を返す。Claude Code はその理由を読んで別のやり方を考える。
import path from 'node:path';

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

export function decide(input, env) {
  if (!WRITE_TOOLS.has(input?.tool_name)) return { ok: true };
  const project = path.resolve(env.KUMITATE_PROJECT || input.cwd || process.cwd());
  const target = input?.tool_input?.file_path || input?.tool_input?.notebook_path;
  if (!target) return { ok: true };
  const abs = path.resolve(input.cwd || project, target);
  const rel = path.relative(project, abs).replace(/\\/g, '/');
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return { ok: false, reason: `kumitate: ${target} はプロジェクトの外です。この部品の作業では書けません。` };
  }
  if (rel === 'kumitate.json') return { ok: false, reason: 'kumitate: 構成図（kumitate.json）は利用者が画面で直します。書き換えないでください。' };
  const isTest = /(^|\/)(tests?|__tests__)\//.test(rel) || /\.(test|spec)\.[a-z]+$/.test(rel);
  let allowed = [], forbidden = [];
  try { allowed = JSON.parse(env.KUMITATE_ALLOWED || '[]'); } catch { allowed = []; }
  try { forbidden = JSON.parse(env.KUMITATE_FORBIDDEN || '[]'); } catch { forbidden = []; }
  if (forbidden.includes(rel)) {
    return { ok: false, reason: `kumitate: ${rel} はほかの部品の担当です。変えずに、必要な変更を最後の KUMITATE_RESULT の notes に書いてください。` };
  }
  if (allowed.length && !allowed.includes(rel) && !isTest) {
    return { ok: false, reason: `kumitate: この部品が書いてよいのは ${allowed.join(', ')} とテストのファイルだけです（${rel} は担当外）。必要なら notes に書いてください。` };
  }
  return { ok: true };
}

if (process.argv[1] && /guard\.mjs$/.test(process.argv[1])) {
  let raw = '';
  process.stdin.on('data', c => { raw += c; });
  process.stdin.on('end', () => {
    let input = {};
    try { input = JSON.parse(raw || '{}'); } catch { process.exit(0); }
    const d = decide(input, process.env);
    if (!d.ok) { process.stderr.write(d.reason + '\n'); process.exit(2); }
    process.exit(0);
  });
}

// kumitate — 構成図を、人が読む設計書（Markdown）と、Spec Kit / Kiro の形式に書き出す。
import { STATUS, buildOrder } from './design.mjs';

const esc = s => String(s || '').replace(/\|/g, '\\|').replace(/\n/g, '<br>');
const slug = s => (String(s || 'app').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app');

function calleeFirst(d) {
  const order = [];
  const ids = d.panels.map(p => p.id);
  let guard = 0;
  while (order.length < ids.length && guard++ < 1000) {
    for (const id of ids) if (!order.includes(id) && (d.links.filter(l => l.from === id).every(l => order.includes(l.to)) || guard > 500)) order.push(id);
  }
  return order;
}

/** 出典1件を「ファイル:行（リンク）— 引用」にする。docs/design.md から見た相対リンクなので ../ を付ける */
export function evidenceLine(e) {
  const range = e.endLine && e.endLine !== e.startLine ? `${e.startLine}-${e.endLine}` : `${e.startLine}`;
  const anchor = e.endLine && e.endLine !== e.startLine ? `#L${e.startLine}-L${e.endLine}` : `#L${e.startLine}`;
  const quote = String(e.quote || '').replace(/\s+/g, ' ').trim().replace(/`/g, "'");
  return `[${e.file}:${range}](../${encodeURI(e.file)}${anchor})${quote ? ` — \`${quote.length > 160 ? quote.slice(0, 160) + '…' : quote}\`` : ''}`;
}
const UNVERIFIED_KIND = { panel: '部品', link: 'つながり', shared: '共通の約束', file: 'ファイル' };

/** 人が読む設計書 */
export function designDoc(d) {
  const name = id => d.panels.find(p => p.id === id)?.name || id;
  const L = [];
  L.push(`# ${d.title} 設計書`, '');
  if (d.summary) L.push(d.summary, '');
  L.push('> kumitate の構成図（kumitate.json）から書き出しました。直すときは構成図のほうを直して、書き出し直してください。', '');
  L.push('## 1. 概要', '', `| 項目 | 内容 |`, `|---|---|`, `| アプリ | ${esc(d.title)} |`, `| 目的 | ${esc(d.summary)} |`, `| 使う技術 | ${esc(d.stack)} |`, `| 部品の数 | ${d.panels.length} |`, '');
  L.push('## 2. 共通の約束（データの形・API）', '', d.shared.trim() ? '```\n' + d.shared.trim() + '\n```' : '（未記入）', '');
  const sharedEv = (d.sharedItems || []).filter(s => s.evidence?.length && d.shared.includes(s.text));
  if (sharedEv.length) { L.push('出典：', ''); for (const s of sharedEv) L.push(`- ${s.text}：${s.evidence.map(evidenceLine).join('、')}`); L.push(''); }
  L.push('## 3. 部品', '', '| ID | 部品 | 役割 | ファイル | 状態 |', '|---|---|---|---|---|');
  for (const p of d.panels) L.push(`| ${p.id} | ${esc(p.name)} | ${esc(p.role)} | ${esc(p.files.join(', ') || '未定')} | ${STATUS[p.status] || p.status} |`);
  L.push('', '## 4. つながり（呼ぶ側 → 呼ばれる側）', '', '| 呼ぶ側 | 呼ばれる側 | 約束 |', '|---|---|---|');
  for (const l of d.links) L.push(`| ${esc(name(l.from))} | ${esc(name(l.to))} | ${esc(l.label) || '（未記入）'} |`);
  if (d.links.some(l => l.evidence?.length)) {
    L.push('', 'つながりの出典（呼ぶ側のコードの、その行）：', '');
    for (const l of d.links) if (l.evidence?.length) L.push(`- ${name(l.from)} → ${name(l.to)}：${l.evidence.map(evidenceLine).join('、')}`);
  }
  L.push('', '## 5. 作る順（呼ばれる側から）', '', calleeFirst(d).map((id, i) => `${i + 1}. ${name(id)}`).join('\n'), '');
  L.push('## 6. 部品ごとの詳細', '');
  for (const p of d.panels) {
    L.push(`### ${p.id} ${p.name}`, '', `- 役割：${p.role || '（未記入）'}`, `- ファイル：${p.files.join(', ') || '未定'}`);
    const ins = d.links.filter(l => l.to === p.id), outs = d.links.filter(l => l.from === p.id);
    if (ins.length) L.push(`- 呼ばれる：${ins.map(l => `${name(l.from)}（${l.label || '未記入'}）`).join('、')}`);
    if (outs.length) L.push(`- 呼ぶ：${outs.map(l => `${name(l.to)}（${l.label || '未記入'}）`).join('、')}`);
    for (const e of p.evidence || []) L.push(`- 出典：${evidenceLine(e)}`);
    if (p.notes) L.push(`- メモ：${p.notes}`);
    if (p.lastRun?.notes) L.push(`- 前回の AI の作業：${p.lastRun.notes}`);
    L.push('');
  }
  if (d.usage) L.push('## 7. AI が使ったトークン', '', `${d.usage.runs} 回の作業で、入力 ${d.usage.input}・キャッシュ書き込み ${d.usage.cacheWrite}・キャッシュ読み込み ${d.usage.cacheRead}・出力 ${d.usage.output}。`, '');
  if (d.reverse?.counts) {
    const c = d.reverse.counts;
    L.push('## 8. 出典の照合（コードから作った図）', '',
      'この図は、今あるコードから kumitate が作りました。部品・つながり・共通の約束には、もとになったコードの場所（ファイルと行）と、その行の文字列を出典として付けています。出典は機械で照合しました（ファイルがある・行が範囲内・その行に引用がある・つながりは呼ぶ側の行が呼ばれる側を指している）。照合を通らなかったものは、図に入れていません。', '',
      '| | AI が出した数 | 照合を通った数 | 図に入れなかった数 |', '|---|---|---|---|',
      `| 部品 | ${c.panels.proposed} | ${c.panels.kept} | ${c.panels.dropped} |`,
      `| つながり | ${c.links.proposed} | ${c.links.kept} | ${c.links.dropped} |`,
      `| 共通の約束 | ${c.shared.proposed} | ${c.shared.kept} | ${c.shared.dropped} |`, '');
    const un = d.unverified || [];
    if (un.length) {
      L.push('照合できなかったもの（図には入っていません）：', '');
      for (const u of un) L.push(`- ${UNVERIFIED_KIND[u.kind] || u.kind}「${esc(u.name || u.text || `${u.fromName} → ${u.toName}`)}」：${esc(u.reason)}`);
      L.push('');
    }
  }
  return L.join('\n');
}

/** Kiro 形式（.kiro/specs/<name>/requirements.md, design.md, tasks.md） */
export function kiroSpec(d) {
  const dir = `.kiro/specs/${slug(d.title)}`;
  const req = [`# Requirements: ${d.title}`, '', d.summary || '', '', '## Requirements', ''];
  d.panels.forEach((p, i) => { req.push(`### Requirement ${i + 1}: ${p.name}`, '', `**User Story:** ${p.role || p.name}`, '', '#### Acceptance Criteria', '', `1. WHEN ${p.name} is used THEN it SHALL ${p.role || 'work as described'}`, ''); });
  const design = [`# Design: ${d.title}`, '', '## Overview', '', d.summary || '', '', `Stack: ${d.stack || '-'}`, '', '## Shared contracts', '', '```', d.shared || '-', '```', '', '## Components', ''];
  for (const p of d.panels) design.push(`### ${p.name} (${p.id})`, '', `- Role: ${p.role}`, `- Files: ${p.files.join(', ') || 'TBD'}`, '');
  design.push('## Interfaces (caller → callee)', '');
  for (const l of d.links) design.push(`- ${d.panels.find(p => p.id === l.from)?.name} → ${d.panels.find(p => p.id === l.to)?.name}: ${l.label || 'TBD'}`);
  const tasks = [`# Implementation Plan: ${d.title}`, ''];
  calleeFirst(d).forEach((id, i) => { const p = d.panels.find(x => x.id === id); tasks.push(`- [${p.status === 'done' ? 'x' : ' '}] ${i + 1}. Implement ${p.name} (${p.files.join(', ') || 'files TBD'})`, `  - ${p.role}`, `  - _Requirements: ${d.panels.indexOf(p) + 1}_`); });
  return { [`${dir}/requirements.md`]: req.join('\n'), [`${dir}/design.md`]: design.join('\n'), [`${dir}/tasks.md`]: tasks.join('\n') };
}

/** Spec Kit 形式（specs/<n>-<name>/spec.md, plan.md, tasks.md） */
export function specKit(d) {
  const dir = `specs/001-${slug(d.title)}`;
  const k = kiroSpec(d);
  const vals = Object.values(k);
  return {
    [`${dir}/spec.md`]: vals[0].replace(/^# Requirements:/, '# Feature Specification:'),
    [`${dir}/plan.md`]: vals[1].replace(/^# Design:/, '# Implementation Plan:'),
    [`${dir}/tasks.md`]: vals[2].replace(/^# Implementation Plan:/, '# Tasks:'),
  };
}

export function exportFiles(d, format) {
  if (format === 'doc') return { 'docs/design.md': designDoc(d) };
  if (format === 'kiro') return kiroSpec(d);
  if (format === 'speckit') return specKit(d);
  throw new Error('unknown format');
}
void buildOrder;

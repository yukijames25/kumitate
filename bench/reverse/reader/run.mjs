// 読み手のテスト：同じ6つの質問に、(a) kumitate の設計書（図の書き出し）だけ、(b) 同じくらいの長さの文章の説明だけ、を渡して答えさせる。
//   node bench/reverse/reader/run.mjs prose  <コードのフォルダ> <文字数> <出力.md>   … 比べる相手の「文章の説明」を Claude Code に書かせる（読むだけ）
//   node bench/reverse/reader/run.mjs answer <文書.md> <出力.json>                    … 新しい Claude Code に、文書だけを見せて答えさせる
// 答える側は、空の一時フォルダで起動する（コードを読めない）。質問は questions.json。採点は手で行う。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runClaudeJson } from '../../../src/reverse.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const [cmd, a, b, c] = process.argv.slice(2);
const claudeCmd = process.env.KUMITATE_CLAUDE_CMD ? JSON.parse(process.env.KUMITATE_CLAUDE_CMD) : ['claude'];

if (cmd === 'prose') {
  const prompt = [
    'このフォルダにあるコードを読み、このソフトの構成（どんな部品があり、どの部品がどの部品を呼ぶ・読み込むか）を、日本語の文章で説明してください。',
    `図・表・箇条書き・見出しは使わず、段落の文章だけで、およそ ${b} 文字にしてください。ファイルは変更しないでください。`,
    'kumitate.json と docs/design.md があっても読まないでください。',
    '説明の文章だけを出力してください（前置きや後書きは不要です）。',
  ].join('\n');
  const r = await runClaudeJson({ claudeCmd, cwd: path.resolve(a), prompt });
  if (!r.ok) { console.error(r.error); process.exit(1); }
  fs.writeFileSync(c, r.text.trim() + '\n');
  console.log(JSON.stringify({ chars: r.text.trim().length, usage: r.usage, model: r.model }));
} else if (cmd === 'answer') {
  const doc = fs.readFileSync(a, 'utf8');
  const qs = JSON.parse(fs.readFileSync(path.join(here, 'questions.json'), 'utf8')).questions;
  const prompt = [
    '次の文書は、あるソフトの構成の説明です。この文書だけを読んで、あとの質問に答えてください。',
    '文書に書かれていないことは、推測せずに「分からない」と答えてください。ファイルを読んだり、道具を使ったりしないでください。',
    '',
    '===== 文書 =====', doc.trim(), '===== 文書ここまで =====',
    '',
    '## 質問',
    ...qs.map(q => `${q.id}. ${q.q}`),
    '',
    '答えは、次の形の JSON だけを出力してください。',
    '{"Q1": "答え", "Q2": "答え", "Q3": "答え", "Q4": "答え", "Q5": "答え", "Q6": "答え"}',
  ].join('\n');
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'kumitate-reader-'));
  const r = await runClaudeJson({ claudeCmd, cwd: empty, prompt, tools: 'Read' });
  fs.rmSync(empty, { recursive: true, force: true });
  if (!r.ok) { console.error(r.error); process.exit(1); }
  let answers = null;
  try { answers = JSON.parse(r.text.slice(r.text.indexOf('{'), r.text.lastIndexOf('}') + 1)); } catch { /* 手で読む */ }
  fs.writeFileSync(b, JSON.stringify({ doc: path.basename(a), docChars: doc.trim().length, answers, text: r.text, usage: r.usage, model: r.model }, null, 2) + '\n');
  console.log(JSON.stringify({ answers, usage: r.usage }));
} else {
  console.error('prose <dir> <chars> <out.md> | answer <doc.md> <out.json>');
  process.exit(2);
}

// 本物の Claude Code で「コードから作る」を1回動かし、正解と比べて bench/reverse/results/<名前>-<回>.json に書く。
//   node bench/reverse/run.mjs <seminar|nanashi|miemie> <回> <コードのフォルダ> [--model sonnet]
// コードのフォルダは、元のリポジトリを一時フォルダにコピーしたもの（元は触らない）。kumitate.json・docs/design.md は置かないこと。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { reverse } from '../../src/reverse.mjs';
import { score } from './score.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const [name, rep, dir] = process.argv.slice(2);
const model = process.argv.includes('--model') ? process.argv[process.argv.indexOf('--model') + 1] : '';
const key = JSON.parse(fs.readFileSync(path.join(here, 'keys', `${name}.json`), 'utf8'));
const claudeCmd = process.env.KUMITATE_CLAUDE_CMD ? JSON.parse(process.env.KUMITATE_CLAUDE_CMD) : ['claude'];
const t0 = Date.now();
let out;
try {
  const design = await reverse(dir, { claudeCmd, model, keepRaw: true });
  out = { name, rep, at: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), model: design.reverse.model || model || 'default',
    usage: design.reverse.usage, score: score(design, key, dir), design, raw: design.raw };
} catch (e) {
  out = { name, rep, at: new Date().toISOString(), seconds: Math.round((Date.now() - t0) / 1000), error: String(e.message), usage: e.usage || null, text: e.text || '' };
}
fs.mkdirSync(path.join(here, 'results'), { recursive: true });
fs.writeFileSync(path.join(here, 'results', `${name}-${rep}.json`), JSON.stringify(out, null, 2) + '\n');
const s = out.score;
console.log(JSON.stringify(out.error ? { name, rep, error: out.error } : { name, rep, seconds: out.seconds, costUsd: out.usage?.costUsd,
  tokens: (out.usage.input + out.usage.cacheWrite + out.usage.cacheRead + out.usage.output),
  panels: `P ${s.panels.precision} R ${s.panels.recall}`, links: `P ${s.links.precision} R ${s.links.recall}`, invented: s.invented, checker: s.checker }));

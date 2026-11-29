// node bench/run.mjs <A|B|C> <repetition> [--model sonnet]
//   C = kumitate, recommended use: build all once, then fix one part resuming the same Claude Code session, with the write guard on
//   A = kumitate: one Claude Code run per part (callees first), each with the whole diagram + that part's contract
//   B = one long chat: the same information in one request, then the fix and repairs in the SAME conversation (--continue)
// Both get the same fix instruction and up to one repair turn if the acceptance test fails.
// Writes bench/results/<A|B>-<rep>.json with tokens per step, turns, seconds and acceptance results.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalize, buildPrompt, overview } from '../src/design.mjs';
import { usageOf } from '../src/usage.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const [cond, rep] = process.argv.slice(2);
const model = process.argv.includes('--model') ? process.argv[process.argv.indexOf('--model') + 1] : '';
const design = normalize(JSON.parse(fs.readFileSync(path.join(here, 'seminar.kumitate.json'), 'utf8')));
const FIX = 'GET /api/books に ?available=true を付けたら、貸出中でない本だけを返すようにしてください。';
const TOOLS = 'Read Write Edit Glob Grep Bash';
const work = fs.mkdtempSync(path.join(os.tmpdir(), `kumitate-bench-${cond}${rep}-`));
const claude = process.env.KUMITATE_CLAUDE_CMD ? JSON.parse(process.env.KUMITATE_CLAUDE_CMD) : ['claude'];

function runClaude(prompt, { cont = false, resume = '', guardFor = null } = {}) {
  return new Promise(resolve => {
    const argv = [...claude.slice(1), '-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits', '--allowedTools', TOOLS];
    if (cont) argv.push('--continue');
    if (resume) argv.push('--resume', resume);
    const env = { ...process.env };
    if (guardFor) {
      const p = design.panels.find(x => x.id === guardFor);
      Object.assign(env, { KUMITATE_PROJECT: work, KUMITATE_ALLOWED: JSON.stringify(p.files), KUMITATE_FORBIDDEN: JSON.stringify(design.panels.filter(x => x.id !== guardFor).flatMap(x => x.files)) });
      const sp = path.join(os.tmpdir(), `kumitate-bench-settings-${process.pid}.json`);
      fs.writeFileSync(sp, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Write|Edit|MultiEdit|NotebookEdit', hooks: [{ type: 'command', command: `"${process.execPath}" "${path.join(here, '..', 'src', 'guard.mjs')}"` }] }] } }));
      argv.push('--settings', sp);
    }
    if (model) argv.push('--model', model);
    const t0 = Date.now();
    const p = spawn(claude[0], argv, { cwd: work, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    p.stdin.write(prompt); p.stdin.end();
    let buf = '', usage = null, text = '', session = '';
    p.stdout.on('data', c => {
      buf += c; let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
        try { const e = JSON.parse(line); if (e.session_id) session = e.session_id; if (e.type === 'result') { usage = usageOf(e); text = String(e.result || ''); } } catch { /* ignore */ }
      }
    });
    p.on('close', () => resolve({ usage, session, seconds: (Date.now() - t0) / 1000, text: text.slice(-300) }));
  });
}
function acceptance(withFix) {
  try { return JSON.parse(execFileSync(process.execPath, [path.join(here, 'acceptance.mjs'), work, ...(withFix ? ['--fix'] : [])], { encoding: 'utf8', timeout: 60000 }).trim().split('\n').pop()); }
  catch (e) { return { passed: 0, total: 0, error: String(e.message).slice(0, 200) }; }
}
const failures = a => (a.results || []).filter(r => !r.ok).map(r => `- ${r.name}: ${r.detail}`).join('\n');

const steps = [];
const rules = '\n\n（このフォルダには、あなたが作るアプリ以外のものはありません。作り終えたら、node server.js で起動できることを確かめてください。）';
if (cond === 'A') {
  // 呼ばれる側から作る
  const order = []; const ids = design.panels.map(p => p.id);
  while (order.length < ids.length) for (const id of ids) if (!order.includes(id) && design.links.filter(l => l.from === id).every(l => order.includes(l.to))) order.push(id);
  for (const id of order) steps.push({ step: `build ${id}`, ...(await runClaude(buildPrompt(design, { mode: 'build', panelId: id }) + rules)) });
  steps.push({ step: 'fix P3', ...(await runClaude(buildPrompt(design, { mode: 'fix', panelId: 'P3', instruction: FIX }))) });
  let acc = acceptance(true);
  if (acc.passed < acc.total) {
    steps.push({ step: 'repair', ...(await runClaude(buildPrompt(design, { mode: 'fix', panelId: 'P3', instruction: `受け入れテストが次の点で失敗しました。直してください（必要ならほかの部品の問題を notes に書く）。\n${failures(acc)}` }))) });
    acc = acceptance(true);
  }
  finish(acc);
} else if (cond === 'C') {
  const first = await runClaude(buildPrompt(design, { mode: 'all' }) + rules);
  steps.push({ step: 'build all (kumitate)', ...first });
  const fix = await runClaude(buildPrompt(design, { mode: 'fix', panelId: 'P3', instruction: FIX }), { resume: first.session, guardFor: 'P3' });
  steps.push({ step: 'fix P3 (resume+guard)', ...fix });
  let acc = acceptance(true);
  if (acc.passed < acc.total) {
    steps.push({ step: 'repair', ...(await runClaude(buildPrompt(design, { mode: 'fix', panelId: 'P3', instruction: `受け入れテストが次の点で失敗しました。直してください（必要ならほかの部品の問題を notes に書く）。\n${failures(acc)}` }), { resume: fix.session || first.session, guardFor: 'P3' })) });
    acc = acceptance(true);
  }
  finish(acc);
} else {
  const brief = `次のアプリを作ってください。\n\n${overview(design)}${rules}`;
  steps.push({ step: 'build all', ...(await runClaude(brief)) });
  steps.push({ step: 'fix', ...(await runClaude(FIX, { cont: true })) });
  let acc = acceptance(true);
  if (acc.passed < acc.total) {
    steps.push({ step: 'repair', ...(await runClaude(`受け入れテストが次の点で失敗しました。直してください。\n${failures(acc)}`, { cont: true })) });
    acc = acceptance(true);
  }
  finish(acc);
}

function finish(acc) {
  const sum = k => steps.reduce((a, s) => a + (s.usage?.[k] || 0), 0);
  const total = { input: sum('input'), cacheWrite: sum('cacheWrite'), cacheRead: sum('cacheRead'), output: sum('output'), turns: sum('turns'), costUsd: sum('costUsd'),
    seconds: steps.reduce((a, s) => a + s.seconds, 0) };
  total.allTokens = total.input + total.cacheWrite + total.cacheRead + total.output;
  const out = { cond, rep, model: model || 'default', at: new Date().toISOString(), total, acceptance: { passed: acc.passed, total: acc.total, failed: (acc.results || []).filter(r => !r.ok).map(r => r.name) },
    repaired: steps.some(s => s.step === 'repair'), steps: steps.map(s => ({ step: s.step, usage: s.usage, seconds: Math.round(s.seconds) })) };
  fs.mkdirSync(path.join(here, 'results'), { recursive: true });
  fs.writeFileSync(path.join(here, 'results', `${cond}-${rep}.json`), JSON.stringify(out, null, 2));
  console.log(JSON.stringify({ cond, rep, allTokens: total.allTokens, costUsd: total.costUsd, turns: total.turns, accepted: `${acc.passed}/${acc.total}`, repaired: out.repaired }));
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* 起動したままのサーバなどがつかんでいれば残す */ }
}

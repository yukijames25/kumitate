#!/usr/bin/env node
// kumitate — 構成図をパネルで描き、そこから Claude Code にコードを書かせる・直させる。
//   node src/server.mjs [プロジェクトのフォルダ] [--port 4317] [--no-open]
// 画面は http://127.0.0.1:<port>/?t=<合言葉> で開く（この PC の中だけ。合言葉がない呼び出しは拒否）。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalize, emptyDesign, lint, buildPrompt, parseResult, findDrift, STATUS, EXAMPLE } from './design.mjs';
import { usageOf, addUsage } from './usage.mjs';
import { exportFiles } from './export.mjs';
import { reverse, READ_ONLY_TOOLS } from './reverse.mjs';
import os from 'node:os';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--port')));
const project = path.resolve(positional[0] || process.cwd());
const port = Number(opt('--port', process.env.KUMITATE_PORT || 4317));
const token = process.env.KUMITATE_TOKEN || crypto.randomBytes(16).toString('hex');
const designPath = path.join(project, 'kumitate.json');
const backupPath = path.join(project, 'kumitate.backup.json');
// テストでは偽の Claude を使う：KUMITATE_CLAUDE_CMD='["node","tests/fake-claude.mjs"]'
const claudeCmd = process.env.KUMITATE_CLAUDE_CMD ? JSON.parse(process.env.KUMITATE_CLAUDE_CMD) : ['claude'];

const SYSTEM = [
  'あなたは kumitate（構成図を描いてコードを作るツール）から呼ばれています。',
  '利用者は構成図（部品と矢印）で設計を決めています。設計図にない構造を勝手に足したり、担当外のファイルを変えたりしないでください。',
  '説明やメモは日本語で、短く書いてください。',
].join('\n');

if (!fs.existsSync(project)) fs.mkdirSync(project, { recursive: true });

function loadDesign() {
  try { return normalize(JSON.parse(fs.readFileSync(designPath, 'utf8'))); } catch { return emptyDesign(path.basename(project)); }
}
function saveDesign(d) {
  const nd = normalize(d);
  fs.writeFileSync(designPath, JSON.stringify(nd, null, 2) + '\n');
  return nd;
}

// --- 変更されたファイルを見つける（git がなくても動くよう、大きさと更新時刻で比べる） ---
const SKIP = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', 'dist', 'build', '.next']);
function snapshot(dir = project, base = project, out = new Map()) {
  if (out.size > 5000) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) snapshot(p, base, out);
    else if (e.isFile()) { const st = fs.statSync(p); out.set(path.relative(base, p).replace(/\\/g, '/'), `${st.size}:${st.mtimeMs}`); }
  }
  return out;
}
function changedBetween(a, b) {
  const files = [];
  for (const [k, v] of b) if (a.get(k) !== v) files.push(k);
  for (const k of a.keys()) if (!b.has(k)) files.push(k);
  return files.filter(f => f !== 'kumitate.json' && f !== 'kumitate.backup.json');
}

// --- AI の実行 ---
const runs = new Map();
function emit(run, ev) {
  run.events.push(ev);
  for (const res of run.clients) res.write(`data: ${JSON.stringify(ev)}\n\n`);
}
function summarizeTool(c) {
  const i = c.input || {};
  const target = i.file_path || i.path || i.pattern || i.command || '';
  return `${c.name}${target ? ' ' + String(target).replace(project, '.').slice(0, 120) : ''}`;
}

const MODELS = ['', 'opus', 'sonnet', 'haiku', 'fable'];
function startRun({ mode, panelId, instruction, allowBash, model, guard = true, resume = false }) {
  let design = loadDesign();
  const prompt = buildPrompt(design, { mode, panelId, instruction });
  const id = crypto.randomBytes(6).toString('hex');
  const run = { id, mode, panelId, events: [], clients: new Set(), done: false, proc: null };
  runs.set(id, run);
  const before = snapshot();
  if (panelId) { design.panels.find(p => p.id === panelId).status = 'running'; saveDesign(design); }
  else if (mode === 'all') { design.panels.forEach(p => { p.status = 'running'; }); saveDesign(design); }

  const tools = mode === 'check' ? 'Read Glob Grep' : `Read Write Edit Glob Grep${allowBash ? ' Bash' : ''}`;
  const argv = [...claudeCmd.slice(1), '-p', '--output-format', 'stream-json', '--verbose',
    '--permission-mode', mode === 'check' ? 'default' : 'acceptEdits', '--allowedTools', tools, '--append-system-prompt', SYSTEM];
  if (model && MODELS.includes(model)) argv.push('--model', model);
  // 前回の会話を続ける：同じ会話の続きなので、Claude Code がファイルを読み直す回数とトークンが減る
  if (resume && design.session?.id && /^[0-9a-f-]{20,}$/i.test(design.session.id)) { argv.push('--resume', design.session.id); run.resumed = design.session.id; }
  // 担当外への書き込みを、書く前に止める（Claude Code の PreToolUse フック）
  const env = { ...process.env, KUMITATE_PROJECT: project, KUMITATE_ALLOWED: '[]', KUMITATE_FORBIDDEN: '[]' };
  if (guard && mode !== 'check') {
    if (panelId) {
      const p = design.panels.find(x => x.id === panelId);
      env.KUMITATE_ALLOWED = JSON.stringify(p.files);
      env.KUMITATE_FORBIDDEN = JSON.stringify(design.panels.filter(x => x.id !== panelId).flatMap(x => x.files));
    }
    const settings = { hooks: { PreToolUse: [{ matcher: 'Write|Edit|MultiEdit|NotebookEdit',
      hooks: [{ type: 'command', command: `"${process.execPath}" "${path.join(here, 'guard.mjs')}"` }] }] } };
    const sp = path.join(os.tmpdir(), `kumitate-settings-${id}.json`);
    fs.writeFileSync(sp, JSON.stringify(settings));
    argv.push('--settings', sp);
    run.settingsFile = sp;
  }
  emit(run, { type: 'start', mode, panelId, tools, guard: !!run.settingsFile, resumed: !!run.resumed });
  let proc;
  try {
    proc = spawn(claudeCmd[0], argv, { cwd: project, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  } catch (e) {
    emit(run, { type: 'error', text: `Claude Code を起動できませんでした（${e.message}）。Claude Code が入っているか確かめてください。` });
    finish(run, design, null, before);
    return run;
  }
  run.proc = proc;
  proc.stdin.write(prompt); proc.stdin.end();
  let buf = '', finalText = '', loginProblem = false, stderr = '';
  proc.stdout.on('data', chunk => {
    buf += chunk.toString('utf8');
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!line) continue;
      let e; try { e = JSON.parse(line); } catch { continue; }
      if (e.type === 'system' && e.session_id) run.sessionId = e.session_id;
      if (e.type === 'assistant') {
        for (const c of e.message?.content || []) {
          if (c.type === 'text' && c.text.trim()) emit(run, { type: 'text', text: c.text.replace(/KUMITATE_(RESULT|CHECK)\s+\{[^\n]*\}/g, '').trim() });
          if (c.type === 'tool_use') emit(run, { type: 'tool', text: summarizeTool(c) });
        }
      } else if (e.type === 'result') {
        finalText = String(e.result || '');
        if (/Not logged in|Please run \/login|Invalid API key/i.test(finalText)) loginProblem = true;
        run.usage = usageOf(e);
        if (e.session_id) run.sessionId = e.session_id;
        emit(run, { type: 'result', ok: !e.is_error && !loginProblem, turns: e.num_turns, cost: e.total_cost_usd, usage: run.usage });
      }
    }
  });
  proc.stderr.on('data', c => { stderr += c.toString('utf8'); });
  proc.on('error', err => {
    emit(run, { type: 'error', text: `Claude Code を起動できませんでした（${err.code || err.message}）。ターミナルで「claude」が動くか確かめてください。` });
  });
  proc.on('close', () => {
    if (loginProblem) emit(run, { type: 'error', text: 'Claude Code にログインしていません。ターミナルで「claude」を起動し、/login でログインしてから、もう一度押してください。' });
    else if (!finalText && stderr.trim()) emit(run, { type: 'error', text: stderr.trim().slice(-400) });
    finish(run, loadDesign(), loginProblem ? null : finalText, before);
  });
  return run;
}

// --- コードから構成図を作る（読むだけ。出典を機械で照合し、通ったものだけを図にする） ---
const SYSTEM_REVERSE = [
  'あなたは kumitate（構成図を描いてコードを作るツール）から呼ばれています。',
  '今あるコードを読み、構成図を出典つきで書き出します。ファイルは変更しません。コードで確かめられないことは書きません。',
].join('\n');
function startReverse({ model }) {
  const old = loadDesign();
  const id = crypto.randomBytes(6).toString('hex');
  const run = { id, mode: 'reverse', panelId: null, events: [], clients: new Set(), done: false, proc: null };
  runs.set(id, run);
  const before = snapshot();
  emit(run, { type: 'start', mode: 'reverse', tools: READ_ONLY_TOOLS, guard: false, resumed: false });
  const end = (extra = {}) => {
    const changed = changedBetween(before, snapshot());
    const drift = changed.map(f => ({ file: f, text: `読むだけのはずが ${f} が変わりました` }));
    run.done = true;
    emit(run, { type: 'done', changed, drift, result: null, checks: [], design: loadDesign(), ...extra });
    for (const res of run.clients) res.end();
    run.clients.clear();
  };
  reverse(project, { claudeCmd, model: MODELS.includes(model) ? model : '', system: SYSTEM_REVERSE, prevUsage: old.usage, onSpawn: p => { run.proc = p; } })
    .then(design => {
      const u = design.reverse?.usage || null;
      emit(run, { type: 'result', ok: true, turns: u?.turns, cost: u?.costUsd, usage: u });
      if (old.panels.length) fs.writeFileSync(backupPath, JSON.stringify(old, null, 2) + '\n');   // 置き換える前の図を残す
      const saved = saveDesign(design);
      end({ reverse: { counts: saved.reverse?.counts || null, unverified: saved.unverified || [], backup: old.panels.length > 0 } });
    })
    .catch(e => {
      emit(run, { type: 'error', text: String(e.message || e) });
      if (e.usage) { const d = loadDesign(); d.usage = addUsage(d.usage, e.usage); saveDesign(d); }   // 失敗しても、使ったトークンは記録する
      end();
    });
  return run;
}

function finish(run, design, finalText, before) {
  const after = snapshot();
  const changed = changedBetween(before, after);
  const { result, checks } = parseResult(finalText || '');
  const now = new Date().toISOString();
  let drift = [];
  if (run.mode === 'check') {
    for (const c of checks) {
      const p = design.panels.find(x => x.id === c.panel);
      if (p) { p.status = c.ok ? 'done' : 'needsFix'; p.lastRun = { at: now, mode: 'check', notes: c.reason || '' }; }
    }
    if (changed.length) drift = changed.map(f => ({ file: f, text: `読むだけのはずが ${f} が変わりました` }));
  } else if (run.panelId) {
    const p = design.panels.find(x => x.id === run.panelId);
    drift = findDrift(design, run.panelId, changed, result?.files || []);
    if (p) {
      if (!p.files.length && result?.files?.length) {
        // ファイルが未定だった部品は、AI が作ったファイルのうち他の部品のものでないものを担当にする
        const others = new Set(design.panels.filter(q => q.id !== p.id).flatMap(q => q.files));
        p.files = result.files.map(f => f.replace(/\\/g, '/').replace(/^\.\//, '')).filter(f => !others.has(f));
      }
      p.status = finalText == null ? 'todo' : drift.length ? 'drift' : result?.status === 'done' ? 'done' : 'needsFix';
      p.lastRun = { at: now, mode: run.mode, usage: run.usage || null, notes: result?.notes || (finalText == null ? '実行できませんでした' : '結果の報告がありませんでした'), files: changed, drift };
    }
  } else if (run.mode === 'all') {
    for (const p of design.panels) {
      const touched = changed.filter(f => p.files.includes(f));
      p.status = finalText == null ? 'todo' : touched.length || !p.files.length ? (result?.status === 'done' ? 'done' : 'needsFix') : 'needsFix';
      p.lastRun = { at: now, mode: 'all', notes: result?.notes || '', files: touched, drift: [] };
    }
    const owned = new Set(design.panels.flatMap(p => p.files));
    drift = changed.filter(f => !owned.has(f) && !/(^|\/)(tests?|__tests__)\//.test(f) && !/\.(test|spec)\.[a-z]+$/.test(f))
      .map(f => ({ file: f, text: `どの部品にも入っていないファイル ${f} を作りました（設計図に足すか確かめてください）` }));
  }
  if (run.usage) design.usage = addUsage(design.usage, run.usage);
  if (run.sessionId && run.mode !== 'check') design.session = { id: run.sessionId, at: new Date().toISOString() };
  saveDesign(design);
  if (run.settingsFile) { try { fs.rmSync(run.settingsFile, { force: true }); } catch { /* ignore */ } }
  run.done = true;
  emit(run, { type: 'done', changed, drift, result, checks, design: loadDesign() });
  for (const res of run.clients) res.end();
  run.clients.clear();
}

// --- HTTP ---
function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = ''; req.on('data', c => { s += c; if (s.length > 2e6) reject(new Error('too large')); });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } });
  });
}
function authorized(req, url) {
  const host = String(req.headers.host || '');
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return false;           // DNS の付け替え対策
  const t = req.headers['x-kumitate-token'] || url.searchParams.get('t');
  return typeof t === 'string' && t.length === token.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(token));
}

export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (req.method === 'GET' && url.pathname === '/') {
      if (!authorized(req, url)) return send(res, 403, '合言葉が違います。kumitate を起動したときに表示された URL を開いてください。', 'text/plain; charset=utf-8');
      const html = fs.readFileSync(path.join(here, 'app.html'), 'utf8').replace('__KUMITATE_TOKEN__', token);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'self'; script-src 'unsafe-inline' 'self'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'" });
      return res.end(html);
    }
    if (!url.pathname.startsWith('/api/')) return send(res, 404, { error: 'not found' });
    if (!authorized(req, url)) return send(res, 403, { error: 'forbidden' });

    if (req.method === 'GET' && url.pathname === '/api/state') {
      const d = loadDesign();
      return send(res, 200, { design: d, lint: lint(d), project, statusNames: STATUS, running: [...runs.values()].filter(r => !r.done).map(r => ({ id: r.id, panelId: r.panelId, mode: r.mode })) });
    }
    if (req.method === 'PUT' && url.pathname === '/api/design') {
      const d = saveDesign(await readBody(req));
      return send(res, 200, { design: d, lint: lint(d) });
    }
    if (req.method === 'POST' && url.pathname === '/api/example') {
      const d = saveDesign(EXAMPLE);
      return send(res, 200, { design: d, lint: lint(d) });
    }
    if (req.method === 'POST' && url.pathname === '/api/export') {
      const b = await readBody(req);
      const files = exportFiles(loadDesign(), b.format);
      for (const [rel, text] of Object.entries(files)) {
        const abs = path.join(project, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, text + '\n');
      }
      return send(res, 200, { files: Object.keys(files) });
    }
    if (req.method === 'POST' && url.pathname === '/api/prompt') {
      const b = await readBody(req);
      return send(res, 200, { prompt: buildPrompt(loadDesign(), b) });
    }
    if (req.method === 'POST' && url.pathname === '/api/run') {
      const b = await readBody(req);
      if (!['build', 'fix', 'all', 'check'].includes(b.mode)) return send(res, 400, { error: 'bad mode' });
      if ([...runs.values()].some(r => !r.done)) return send(res, 409, { error: '別の作業が動いています。終わってから押してください。' });
      const run = startRun({ mode: b.mode, panelId: b.panelId || null, instruction: String(b.instruction || ''), allowBash: !!b.allowBash, model: String(b.model || ''), guard: b.guard !== false, resume: !!b.resume });
      return send(res, 200, { id: run.id });
    }
    if (req.method === 'POST' && url.pathname === '/api/reverse') {
      const b = await readBody(req);
      if ([...runs.values()].some(r => !r.done)) return send(res, 409, { error: '別の作業が動いています。終わってから押してください。' });
      return send(res, 200, { id: startReverse({ model: String(b.model || '') }).id });
    }
    let m;
    if (req.method === 'GET' && (m = url.pathname.match(/^\/api\/run\/([0-9a-f]+)\/events$/))) {
      const run = runs.get(m[1]);
      if (!run) return send(res, 404, { error: 'no run' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      for (const ev of run.events) res.write(`data: ${JSON.stringify(ev)}\n\n`);
      if (run.done) return res.end();
      run.clients.add(res);
      req.on('close', () => run.clients.delete(res));
      return;
    }
    if (req.method === 'POST' && (m = url.pathname.match(/^\/api\/run\/([0-9a-f]+)\/stop$/))) {
      const run = runs.get(m[1]);
      if (run?.proc && !run.done) { try { run.proc.kill(); } catch { /* もう終わっている */ } }
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'not found' });
  } catch (e) {
    return send(res, 500, { error: String(e.message || e) });
  }
});

if (process.env.KUMITATE_NO_LISTEN !== '1') {
  server.listen(port, '127.0.0.1', () => {
    const u = `http://127.0.0.1:${port}/?t=${token}`;
    console.log(`kumitate：${project} の構成図を開きます`);
    console.log(`  ${u}`);
    console.log('  （この PC の中だけで動きます。止めるときは Ctrl+C）');
    if (!args.includes('--no-open')) {
      try {
        if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', u], { detached: true, stdio: 'ignore', windowsHide: true });
        else if (process.platform === 'darwin') spawn('open', [u], { detached: true, stdio: 'ignore' });
        else spawn('xdg-open', [u], { detached: true, stdio: 'ignore' });
      } catch { /* 開けなければ URL を手で開く */ }
    }
  });
}
void execFileSync;

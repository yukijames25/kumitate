// A stand-in for `claude -p --output-format stream-json` used by the tests.
// Reads the prompt from stdin, writes files the way Claude Code would, and prints stream-json events.
// FAKE_MODE: ok (default) | drift (also edits another panel's file) | login (not logged in) | silent (no KUMITATE_RESULT)
import fs from 'node:fs';
import path from 'node:path';

const mode = process.env.FAKE_MODE || 'ok';
let prompt = '';
process.stdin.on('data', c => { prompt += c; });
process.stdin.on('end', () => {
  const out = e => process.stdout.write(JSON.stringify(e) + '\n');
  fs.writeFileSync(process.env.FAKE_ARGS_FILE, JSON.stringify({ argv: process.argv.slice(2), prompt }));
  // 「コードから作る」（--output-format json）：FAKE_REVERSE_FILE の中身を、Claude Code が出した構成図として返す
  if (/KUMITATE_REVERSE/.test(prompt)) {
    const usage = { input_tokens: 300, cache_creation_input_tokens: 2000, cache_read_input_tokens: 5000, output_tokens: 700 };
    if (mode === 'login') { process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login', num_turns: 1 })); return; }
    const body = process.env.FAKE_REVERSE_FILE ? fs.readFileSync(process.env.FAKE_REVERSE_FILE, 'utf8') : '{"panels": [], "links": [], "shared": []}';
    const text = mode === 'silent' ? 'コードを読みました。' : `コードを読みました。\n\nKUMITATE_REVERSE\n\`\`\`json\n${body}\n\`\`\``;
    process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 6, total_cost_usd: 0.02, usage,
      session_id: '11111111-2222-3333-4444-555555555555', modelUsage: { 'fake-model': {} } }) + '\n');
    return;
  }
  out({ type: 'system', subtype: 'init', session_id: '11111111-2222-3333-4444-555555555555' });
  if (mode === 'login') {
    out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Not logged in · Please run /login' }] } });
    out({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login', num_turns: 1 });
    return;
  }
  if (/KUMITATE_CHECK/.test(prompt) && /読むだけ/.test(prompt)) {
    const ids = [...new Set([...prompt.matchAll(/^- \[(P\d+)\]/gm)].map(m => m[1]))];
    const lines = ids.map((id, i) => `KUMITATE_CHECK ${JSON.stringify({ panel: id, ok: i !== 1, reason: i === 1 ? '保存の呼び方が設計と違う' : '設計どおり' })}`);
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'server.js' } }] } });
    out({ type: 'result', subtype: 'success', is_error: false, result: lines.join('\n'), num_turns: 3 });
    return;
  }
  let files = [];
  const m = prompt.match(/変更してよいのは、この部品のファイル（([^）]*)）だけ/);
  if (m && !/まだ決まっていない/.test(m[1])) files = m[1].split(/,\s*/);
  else if (/アプリ全体を作って/.test(prompt)) files = [...prompt.matchAll(/ファイル: ([^\n（]+)/g)].flatMap(x => x[1].split(/,\s*/)).filter(f => !/未定/.test(f));
  else files = ['src/generated.js'];
  for (const f of files) {
    const p = path.join(process.cwd(), f);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, `// written by fake claude for: ${f}\n`);
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: p } }] } });
  }
  if (mode === 'drift') {
    const p = path.join(process.cwd(), 'store.js');
    fs.writeFileSync(p, '// changed by the wrong panel\n');
    out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: p } }] } });
    files.push('store.js');
  }
  out({ type: 'assistant', message: { content: [{ type: 'text', text: '作りました。' }] } });
  const tail = mode === 'silent' ? '' : `\nKUMITATE_RESULT ${JSON.stringify({ files, status: 'done', notes: 'テストも通りました' })}`;
  out({ type: 'result', subtype: 'success', is_error: false, result: '作りました。' + tail, num_turns: 4, total_cost_usd: 0.01,
    usage: { input_tokens: 1200, cache_creation_input_tokens: 3000, cache_read_input_tokens: 9000, output_tokens: 800 } });
});

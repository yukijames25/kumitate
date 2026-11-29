// Claude Code の result イベント（stream-json）からトークンの使用量を取り出す
export function usageOf(e) {
  const u = e?.usage || {};
  const n = k => Number(u[k]) || 0;
  return { input: n('input_tokens'), cacheWrite: n('cache_creation_input_tokens'), cacheRead: n('cache_read_input_tokens'),
    output: n('output_tokens'), turns: Number(e?.num_turns) || 0, costUsd: Number(e?.total_cost_usd) || 0 };
}

export function addUsage(a, b) {
  const out = { ...(a || { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, turns: 0, costUsd: 0, runs: 0 }) };
  for (const k of ['input', 'cacheWrite', 'cacheRead', 'output', 'turns', 'costUsd']) out[k] = (out[k] || 0) + (b?.[k] || 0);
  out.runs = (out.runs || 0) + 1;
  return out;
}

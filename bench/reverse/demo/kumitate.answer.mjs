// デモ用の「Claude Code の答え」（kumitate 自身の構成図）。kumitate のコードを見て手で書いたもの。
// 行番号は手で持たず、引用（quote）を含む行を探して埋める（Claude Code が Grep で行を確かめるのと同じ）。
// そのため、コードを直して行がずれても答えは古くならない。引用そのものが消えたら、ここで止まって知らせる。
//   node bench/reverse/demo/kumitate.answer.mjs   … 答えを JSON で表示する
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export function kumitateAnswer(root = path.resolve(here, '..', '..', '..')) {
const ev = (file, quote) => {
  const lines = fs.readFileSync(path.join(root, file), 'utf8').split(/\r?\n/);
  const i = lines.findIndex(l => l.includes(quote));
  if (i < 0) throw new Error(`デモの答えの引用が ${file} に見つかりません：${quote}`);
  return { file, startLine: i + 1, endLine: i + 1, quote };
};
const P = (id, name, role, files, ...e) => ({ id, name, role, files, evidence: e });
const L = (from, to, label, ...e) => ({ from, to, label, evidence: e });
return {
  title: 'kumitate', summary: '構成図（部品と矢印）で設計し、部品ごとに Claude Code に作らせる・直させる・照らすローカルの道具', stack: 'Node.js（標準モジュールだけ）+ 素の HTML/JavaScript',
  panels: [
    P('P1', 'サーバ', '画面と API を出し、Claude Code を起動して結果を構成図に反映する', ['src/server.mjs'], ev('src/server.mjs', 'export const server = http.createServer(async (req, res) => {')),
    P('P2', '設計図の扱い', '構成図の正規化・点検・依頼文づくり・結果の読み取り', ['src/design.mjs'], ev('src/design.mjs', 'export function normalize(d) {'), ev('src/design.mjs', 'export function buildPrompt(d, { mode, panelId, instruction = \'\' }) {')),
    P('P3', '書き出し', '構成図から設計書（docs/design.md など）を作る', ['src/export.mjs'], ev('src/export.mjs', 'export function designDoc(d) {')),
    P('P4', 'コードから作る', '今あるコードを読ませ、出典を機械で照合して構成図にする', ['src/reverse.mjs'], ev('src/reverse.mjs', 'export async function reverse(projectDir, opts = {}) {'), ev('src/reverse.mjs', 'export function evidenceContext(projectDir) {')),
    P('P5', '書き込みの見張り', 'PreToolUse フックで、部品の担当外への書き込みを止める', ['src/guard.mjs'], ev('src/guard.mjs', 'export function decide(input, env) {')),
    P('P6', '使用量', 'Claude Code の結果からトークンと費用を数える', ['src/usage.mjs'], ev('src/usage.mjs', 'export function usageOf(e) {')),
    P('P7', '画面', '構成図を描き、ボタンから API を呼ぶ', ['src/app.html'], ev('src/app.html', 'function api(method, url, body) {')),
    P('P8', 'テスト', '偽の Claude Code でサーバと照合を確かめる', ['tests/run_tests.mjs', 'tests/fake-claude.mjs'], ev('tests/run_tests.mjs', "const fake = [process.execPath, path.join(here, 'fake-claude.mjs')];"), ev('tests/fake-claude.mjs', "if (/KUMITATE_REVERSE/.test(prompt)) {")),
    P('P9', '起動用', 'フォルダを落とすとサーバを起動する', ['kumitate.bat'], ev('kumitate.bat', String.raw`node "%~dp0src\server.mjs" "%TARGET%"`)),
  ],
  links: [
    L('P7', 'P1', 'POST /api/reverse・/api/run、GET /api/state', ev('src/app.html', "return api('POST', '/api/reverse'")),
    L('P1', 'P2', 'normalize・lint・buildPrompt・parseResult・findDrift', ev('src/server.mjs', "from './design.mjs';")),
    L('P1', 'P3', 'exportFiles(d, format)', ev('src/server.mjs', "import { exportFiles } from './export.mjs';")),
    L('P1', 'P4', 'reverse(project, opts) → 設計図', ev('src/server.mjs', "import { reverse, READ_ONLY_TOOLS } from './reverse.mjs';")),
    L('P1', 'P5', '--settings の PreToolUse フック（guard.mjs）', ev('src/server.mjs', "path.join(here, 'guard.mjs')")),
    L('P1', 'P6', 'usageOf・addUsage', ev('src/server.mjs', "import { usageOf, addUsage } from './usage.mjs';")),
    L('P4', 'P2', 'normalize(design)', ev('src/reverse.mjs', "import { normalize } from './design.mjs';")),
    L('P4', 'P6', 'usageOf・addUsage', ev('src/reverse.mjs', "import { usageOf, addUsage } from './usage.mjs';")),
    L('P3', 'P2', 'STATUS・buildOrder', ev('src/export.mjs', "import { STATUS, buildOrder } from './design.mjs';")),
    L('P8', 'P4', 'reverse・checkEvidence ほか', ev('tests/run_tests.mjs', "from '../src/reverse.mjs';")),
    L('P8', 'P5', 'decide(input, env)', ev('tests/run_tests.mjs', "import { decide } from '../src/guard.mjs';")),
    L('P8', 'P1', 'node src/server.mjs <dir> --no-open', ev('tests/run_tests.mjs', "path.join(root, 'src', 'server.mjs')")),
    L('P9', 'P1', String.raw`node src\server.mjs <フォルダ>`, ev('kumitate.bat', String.raw`node "%~dp0src\server.mjs" "%TARGET%"`)),
  ],
  shared: [
    { text: "Claude Code に渡す読むだけの道具：'Read Glob Grep'", evidence: [ev('src/reverse.mjs', "export const READ_ONLY_TOOLS = 'Read Glob Grep';")] },
    { text: 'API の合言葉：ヘッダ x-kumitate-token（または ?t=）', evidence: [ev('src/server.mjs', "const t = req.headers['x-kumitate-token'] || url.searchParams.get('t');")] },
    { text: '構成図は kumitate.json に保存する', evidence: [ev('src/server.mjs', "const designPath = path.join(project, 'kumitate.json');")] },
  ],
};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(kumitateAnswer(), null, 1));
}

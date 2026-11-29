# nanashi 設計書

名簿をもとに、文章の中の名前と番号を仮名（例：児童A・〔電話1〕）に置き換え、AI の回答を元に戻すオフラインのブラウザ道具

> kumitate の構成図（kumitate.json）から書き出しました。直すときは構成図のほうを直して、書き出し直してください。

## 1. 概要

| 項目 | 内容 |
|---|---|
| アプリ | nanashi |
| 目的 | 名簿をもとに、文章の中の名前と番号を仮名（例：児童A・〔電話1〕）に置き換え、AI の回答を元に戻すオフラインのブラウザ道具 |
| 使う技術 | 素の HTML + 素の JavaScript（Node.js でテストとビルド、Python でコーパス生成） |
| 部品の数 | 8 |

## 2. 共通の約束（データの形・API）

```
Nanashi の公開 API：parseRoster / buildVariants / mask / restore / leftovers / myNumberValid / toHira / toKata（ブラウザは window.Nanashi、Node は module.exports）
mask() の戻り値の形：{ text, map:[{label, originals, kind}], warnings, people:[{name,label}], family }
名簿の形：1行1人の「氏名,ふりがな,呼び名…」（タブ・カンマ・全角カンマ区切り。見出し行は飛ばす）
corpus.json の形：{ roster, labelWord, texts:[{text, mustNotRemain, mustRemain}] }
index.html に <script id="core">…</script> として core.js を丸ごと埋め込む（ビルド成果物であり、テストも同一性を確認する）
```

出典：

- Nanashi の公開 API：parseRoster / buildVariants / mask / restore / leftovers / myNumberValid / toHira / toKata（ブラウザは window.Nanashi、Node は module.exports）：[src/core.js:322-325](../src/core.js#L322-L325) — `var api = { parseRoster: parseRoster, buildVariants: buildVariants, mask: mask, restore: restore, leftovers: leftovers, myNumberValid: myNumberValid, toHira: to…`
- mask() の戻り値の形：{ text, map:[{label, originals, kind}], warnings, people:[{name,label}], family }：[src/core.js:244-250](../src/core.js#L244-L250) — `return { text: out, map: order.map(function (k) { return map[k]; }), warnings: warnings, people: people.map(function (p) { return { name: p.name, label: p.label…`
- 名簿の形：1行1人の「氏名,ふりがな,呼び名…」（タブ・カンマ・全角カンマ区切り。見出し行は飛ばす）：[src/core.js:36-42](../src/core.js#L36-L42) — `String(text || '').split(/\r?\n/).forEach(function (line) { var cols = line.split(/\t|,|，/).map(function (c) { return c.trim(); }).filter(function (c) { return …`
- corpus.json の形：{ roster, labelWord, texts:[{text, mustNotRemain, mustRemain}] }：[tests/make_corpus.py:71](../tests/make_corpus.py#L71) — `out = {"roster": ROSTER, "labelWord": "児童", "texts": [{"text": t, "mustNotRemain": a, "mustRemain": b} for t, a, b in T]}`
- index.html に <script id="core">…</script> として core.js を丸ごと埋め込む（ビルド成果物であり、テストも同一性を確認する）：[src/index.template.html:69-71](../src/index.template.html#L69-L71) — `<script id="core"> /*CORE*/ </script>`、[tests/run_tests.mjs:19-21](../tests/run_tests.mjs#L19-L21) — `const m = html.match(/<script id="core">([\s\S]*?)<\/script>/); const coreSrc = fs.readFileSync(path.join(root, 'src', 'core.js'), 'utf8'); check('index.html の …`

## 3. 部品

| ID | 部品 | 役割 | ファイル | 状態 |
|---|---|---|---|---|
| P1 | コアロジック | 名簿解析・マスク・復元・残留検査を行う純関数群（ブラウザと Node の両方で動く） | src/core.js | できた |
| P2 | ブラウザUI | 名簿・文章・AI回答を入力する画面と、ボタン操作でコアロジックを呼ぶ配線（テンプレートとビルド成果物） | src/index.template.html, index.html | できた |
| P3 | ビルド道具 | src/core.js を src/index.template.html の /*CORE*/ に埋め込み、1つの index.html を書き出す | tools/build.mjs | できた |
| P4 | コマンドライン道具 | ブラウザUIと同じコアを使って、mask と restore をファイル入出力で実行する CLI | tools/cli.mjs | できた |
| P5 | テストランナー | コーパスでマスクの漏れ・壊した語を数え、復元の往復と index.html が通信しないことを確かめる | tests/run_tests.mjs | できた |
| P6 | 外部データの採点道具 | 別の人が用意した roster.txt・textNN.txt・answer_key.json に対してマスク結果を採点する | tests/score_trial.mjs | できた |
| P7 | コーパス生成スクリプト | 架空の名簿・36文と「残してはいけない／残すべき」の対を書き、tests/corpus.json を作る | tests/make_corpus.py | できた |
| P8 | テストコーパスデータ | テストランナーが読み込む名簿・分類ラベル・評価用文章の集まり | tests/corpus.json | できた |

## 4. つながり（呼ぶ側 → 呼ばれる側）

| 呼ぶ側 | 呼ばれる側 | 約束 |
|---|---|---|
| ブラウザUI | コアロジック | Nanashi.parseRoster / Nanashi.mask / Nanashi.restore / Nanashi.leftovers を呼ぶ |
| ビルド道具 | コアロジック | src/core.js を読み込んで /*CORE*/ に埋め込む |
| ビルド道具 | ブラウザUI | src/index.template.html を読み、index.html を書き出す |
| コマンドライン道具 | コアロジック | require('../src/core.js') で N.mask / N.restore を呼ぶ |
| テストランナー | コアロジック | src/core.js を vm で読み込み、N.mask / N.restore / N.leftovers / N.myNumberValid を呼ぶ |
| テストランナー | ブラウザUI | index.html を読み、埋め込まれた <script id="core"> と CSP を検証する |
| テストランナー | テストコーパスデータ | corpus.json を読み、texts[].mustNotRemain / mustRemain で採点する |
| 外部データの採点道具 | コアロジック | require('../src/core.js') で N.mask / N.parseRoster / N.toHira を呼ぶ |
| コーパス生成スクリプト | テストコーパスデータ | tests/corpus.json を書き出す（{ roster, labelWord, texts }） |

つながりの出典（呼ぶ側のコードの、その行）：

- ブラウザUI → コアロジック：[src/index.template.html:79](../src/index.template.html#L79) — `var p = Nanashi.parseRoster($('roster').value);`、[src/index.template.html:86](../src/index.template.html#L86) — `var left = Nanashi.leftovers(last.text, $('roster').value);`
- ビルド道具 → コアロジック：[tools/build.mjs:7](../tools/build.mjs#L7) — `const core = fs.readFileSync(path.join(root, 'src', 'core.js'), 'utf8');`
- ビルド道具 → ブラウザUI：[tools/build.mjs:6-8](../tools/build.mjs#L6-L8) — `const tpl = fs.readFileSync(path.join(root, 'src', 'index.template.html'), 'utf8'); const core = fs.readFileSync(path.join(root, 'src', 'core.js'), 'utf8'); fs.…`
- コマンドライン道具 → コアロジック：[tools/cli.mjs:7](../tools/cli.mjs#L7) — `const N = require('../src/core.js');`、[tools/cli.mjs:12](../tools/cli.mjs#L12) — `const r = N.mask(text, roster, { labelWord: d || '児童' });`
- テストランナー → コアロジック：[tests/run_tests.mjs:20](../tests/run_tests.mjs#L20) — `const coreSrc = fs.readFileSync(path.join(root, 'src', 'core.js'), 'utf8');`、[tests/run_tests.mjs:72](../tests/run_tests.mjs#L72) — `check('マイナンバーのチェックデジットを検証する', N.myNumberValid('123456789018') && !N.myNumberValid('123456789012'));`
- テストランナー → ブラウザUI：[tests/run_tests.mjs:18-19](../tests/run_tests.mjs#L18-L19) — `const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8'); const m = html.match(/<script id="core">([\s\S]*?)<\/script>/);`
- テストランナー → テストコーパスデータ：[tests/run_tests.mjs:10](../tests/run_tests.mjs#L10) — `const corpus = JSON.parse(fs.readFileSync(path.join(here, 'corpus.json'), 'utf8'));`
- 外部データの採点道具 → コアロジック：[tests/score_trial.mjs:9](../tests/score_trial.mjs#L9) — `const N = require('../src/core.js');`
- コーパス生成スクリプト → テストコーパスデータ：[tests/make_corpus.py:72-74](../tests/make_corpus.py#L72-L74) — `p = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'corpus.json') with open(p, 'w', encoding='utf-8') as f: json.dump(out, f, ensure_ascii=False, inde…`

## 5. 作る順（呼ばれる側から）

1. コアロジック
2. ブラウザUI
3. ビルド道具
4. コマンドライン道具
5. 外部データの採点道具
6. テストコーパスデータ
7. テストランナー
8. コーパス生成スクリプト

## 6. 部品ごとの詳細

### P1 コアロジック

- 役割：名簿解析・マスク・復元・残留検査を行う純関数群（ブラウザと Node の両方で動く）
- ファイル：src/core.js
- 呼ばれる：ブラウザUI（Nanashi.parseRoster / Nanashi.mask / Nanashi.restore / Nanashi.leftovers を呼ぶ）、ビルド道具（src/core.js を読み込んで /*CORE*/ に埋め込む）、コマンドライン道具（require('../src/core.js') で N.mask / N.restore を呼ぶ）、テストランナー（src/core.js を vm で読み込み、N.mask / N.restore / N.leftovers / N.myNumberValid を呼ぶ）、外部データの採点道具（require('../src/core.js') で N.mask / N.parseRoster / N.toHira を呼ぶ）
- 出典：[src/core.js:163](../src/core.js#L163) — `function mask(text, rosterText, opts) {`
- 出典：[src/core.js:322-323](../src/core.js#L322-L323) — `var api = { parseRoster: parseRoster, buildVariants: buildVariants, mask: mask, restore: restore, leftovers: leftovers, myNumberValid: myNumberValid, toHira: to…`
- 前回の AI の作業：コードから作りました（出典 2 件を照合済み）

### P2 ブラウザUI

- 役割：名簿・文章・AI回答を入力する画面と、ボタン操作でコアロジックを呼ぶ配線（テンプレートとビルド成果物）
- ファイル：src/index.template.html, index.html
- 呼ばれる：ビルド道具（src/index.template.html を読み、index.html を書き出す）、テストランナー（index.html を読み、埋め込まれた <script id="core"> と CSP を検証する）
- 呼ぶ：コアロジック（Nanashi.parseRoster / Nanashi.mask / Nanashi.restore / Nanashi.leftovers を呼ぶ）
- 出典：[src/index.template.html:83-85](../src/index.template.html#L83-L85) — `$('doMask').addEventListener('click', function () { last = Nanashi.mask($('input').value, $('roster').value, { labelWord: $('labelWord').value, keepDates: $('ke…`
- 出典：[src/index.template.html:94-96](../src/index.template.html#L94-L96) — `$('doRestore').addEventListener('click', function () { if (!last) { $('restoreInfo').innerHTML = '<span class="warn">先に「名前を伏せる」を押してください。</span>'; return; } var …`
- 前回の AI の作業：コードから作りました（出典 2 件を照合済み）

### P3 ビルド道具

- 役割：src/core.js を src/index.template.html の /*CORE*/ に埋め込み、1つの index.html を書き出す
- ファイル：tools/build.mjs
- 呼ぶ：コアロジック（src/core.js を読み込んで /*CORE*/ に埋め込む）、ブラウザUI（src/index.template.html を読み、index.html を書き出す）
- 出典：[tools/build.mjs:6-8](../tools/build.mjs#L6-L8) — `const tpl = fs.readFileSync(path.join(root, 'src', 'index.template.html'), 'utf8'); const core = fs.readFileSync(path.join(root, 'src', 'core.js'), 'utf8'); fs.…`
- 前回の AI の作業：コードから作りました（出典 1 件を照合済み）

### P4 コマンドライン道具

- 役割：ブラウザUIと同じコアを使って、mask と restore をファイル入出力で実行する CLI
- ファイル：tools/cli.mjs
- 呼ぶ：コアロジック（require('../src/core.js') で N.mask / N.restore を呼ぶ）
- 出典：[tools/cli.mjs:7-9](../tools/cli.mjs#L7-L9) — `const N = require('../src/core.js'); const [cmd, a, b, c, d] = process.argv.slice(2); if (cmd === 'mask') {`
- 出典：[tools/cli.mjs:20-22](../tools/cli.mjs#L20-L22) — `} else if (cmd === 'restore') { const r = JSON.parse(fs.readFileSync(a, 'utf8')); const out = N.restore(fs.readFileSync(b, 'utf8'), r);`
- 前回の AI の作業：コードから作りました（出典 2 件を照合済み）

### P5 テストランナー

- 役割：コーパスでマスクの漏れ・壊した語を数え、復元の往復と index.html が通信しないことを確かめる
- ファイル：tests/run_tests.mjs
- 呼ぶ：コアロジック（src/core.js を vm で読み込み、N.mask / N.restore / N.leftovers / N.myNumberValid を呼ぶ）、ブラウザUI（index.html を読み、埋め込まれた <script id="core"> と CSP を検証する）、テストコーパスデータ（corpus.json を読み、texts[].mustNotRemain / mustRemain で採点する）
- 出典：[tests/run_tests.mjs:43-44](../tests/run_tests.mjs#L43-L44) — `console.log('1. 名簿を使った仮名化（${corpus.texts.length} 文）'); const nan = score(text => N.mask(text, corpus.roster, { labelWord: corpus.labelWord }).text);`
- 出典：[tests/run_tests.mjs:77-78](../tests/run_tests.mjs#L77-L78) — `check('index.html に通信を禁じる CSP（connect-src 等を none）がある', /http-equiv="Content-Security-Policy"[^>]*default-src 'none'/.test(html)); check('外部のスクリプト・画像・フォントを読み込まな…`
- 前回の AI の作業：コードから作りました（出典 2 件を照合済み）

### P6 外部データの採点道具

- 役割：別の人が用意した roster.txt・textNN.txt・answer_key.json に対してマスク結果を採点する
- ファイル：tests/score_trial.mjs
- 呼ぶ：コアロジック（require('../src/core.js') で N.mask / N.parseRoster / N.toHira を呼ぶ）
- 出典：[tests/score_trial.mjs:32](../tests/score_trial.mjs#L32) — `const out = N.mask(src, roster, {}).text;`
- 出典：[tests/score_trial.mjs:44-45](../tests/score_trial.mjs#L44-L45) — `console.log('文章 ${texts} 個 / 伏せるべき文字列 ${total}'); console.log('名簿の人の名前・番号が残った: ${leaksRoster.length}（${textsWithRosterLeak} 文章） ${leaksRoster.join(' / ')}');`
- 前回の AI の作業：コードから作りました（出典 2 件を照合済み）

### P7 コーパス生成スクリプト

- 役割：架空の名簿・36文と「残してはいけない／残すべき」の対を書き、tests/corpus.json を作る
- ファイル：tests/make_corpus.py
- 呼ぶ：テストコーパスデータ（tests/corpus.json を書き出す（{ roster, labelWord, texts }））
- 出典：[tests/make_corpus.py:71](../tests/make_corpus.py#L71) — `out = {"roster": ROSTER, "labelWord": "児童", "texts": [{"text": t, "mustNotRemain": a, "mustRemain": b} for t, a, b in T]}`
- 前回の AI の作業：コードから作りました（出典 1 件を照合済み）

### P8 テストコーパスデータ

- 役割：テストランナーが読み込む名簿・分類ラベル・評価用文章の集まり
- ファイル：tests/corpus.json
- 呼ばれる：テストランナー（corpus.json を読み、texts[].mustNotRemain / mustRemain で採点する）、コーパス生成スクリプト（tests/corpus.json を書き出す（{ roster, labelWord, texts }））
- 出典：[tests/corpus.json:3-4](../tests/corpus.json#L3-L4) — `"labelWord": "児童", "texts": [`
- 前回の AI の作業：コードから作りました（出典 1 件を照合済み）

## 7. AI が使ったトークン

1 回の作業で、入力 16・キャッシュ書き込み 42927・キャッシュ読み込み 570348・出力 18068。

## 8. 出典の照合（コードから作った図）

この図は、今あるコードから kumitate が作りました。部品・つながり・共通の約束には、もとになったコードの場所（ファイルと行）と、その行の文字列を出典として付けています。出典は機械で照合しました（ファイルがある・行が範囲内・その行に引用がある・つながりは呼ぶ側の行が呼ばれる側を指している）。照合を通らなかったものは、図に入れていません。

| | AI が出した数 | 照合を通った数 | 図に入れなかった数 |
|---|---|---|---|
| 部品 | 8 | 8 | 0 |
| つながり | 9 | 9 | 0 |
| 共通の約束 | 5 | 5 | 0 |


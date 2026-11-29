# 競合・需要の調べ（2026-11-29）

kumitate（パネルと矢印で構成を描き、部品ごとに Claude Code に作らせ、担当外の変更を「設計からのはみ出し」として出すツール）に、これ以上手をかける前の確認。続けない理由を優先して探した。

価格や数字は、調べた時点のページの表示。第三者の比較記事は数字が食い違うことが多いので、公式ページのものを優先した。

---

## 1. 似たものはあるか（飽和の確認）

見る観点は3つ。

- A：構成を**図として**自分で描けるか
- B：AI を**部品ごとの境界の中**にとどめるか（担当ファイルの制限）
- C：作ったあと、**設計からずれていないか**を確かめるか

### 1-1. 仕様駆動（文章の設計 → エージェント）

| 製品 | A 図で設計 | B 部品ごとの境界 | C ずれの確認 | 価格 | 出典 |
|---|---|---|---|---|---|
| AWS Kiro | ×（requirements.md / design.md / tasks.md の文章。design.md に図が入ることはある） | △（タスク単位で進むが、ファイルの制限はない） | △（hooks・steering） | Free 50 クレジット／Pro $20／Pro+ $40／Pro Max $100／Power $200。**学生は1年無料（132大学・18か国、月1,000クレジット）** | https://kiro.dev/pricing/ ・ https://kiro.dev/blog/students-2026/ ・ https://www.aboutamazon.com/news/aws/amazon-expands-free-kiro-access-students-universities |
| GitHub Spec Kit | ×（constitution → spec → plan → tasks の文章） | × | △（`/speckit.analyze` で仕様・計画・タスクの食い違いを調べる。コードとの照合ではない） | 無料・OSS。**GitHub スター 152,757**（2026-11-29 に gh api で確認） | https://github.github.com/spec-kit/ ・ https://devblogs.microsoft.com/blog/spec-driven-development-spec-kit ・ https://learn.microsoft.com/en-us/training/modules/spec-driven-development-github-spec-kit-enterprise-developers/3-examine-github-spec-kit |
| cc-sdd（gotalab、日本発） | ×（Kiro 形式の文章、日本語対応） | × | × | 無料・MIT。スター 3,783 | https://github.com/gotalab/cc-sdd ・ https://gigazine.net/news/20251108-cc-sdd/ ・ https://qiita.com/tomada/items/6a04114fc41d0b86ffee |
| Cursor（plan mode・rules） | △（plan に Mermaid 図が入る。2.2〜、CLI は 2026-02-18） | ×（rules は文脈で、強制ではない） | × | Pro 約 $20〜（記事ごとに食い違う） | https://cursor.com/blog/plan-mode ・ https://forum.cursor.com/t/cursor-2-2-plan-mode-improvements/145827 ・ https://cursor.com/changelog/cli-feb-18-2026 |
| Claude Code（plan mode・subagents・hooks・permissions） | × | **○（PreToolUse フックや permission のパス指定で、担当外への書き込みを「止められる」）** | × | Pro $20/月〜（無料プランでは使えない） | https://code.claude.com/docs/en/hooks-guide ・ https://code.claude.com/docs/en/permissions ・ https://code.claude.com/docs/en/setup |
| Windsurf → Devin Desktop（2026-06 改名）／Devin | × | × | × | $20/月〜 | https://devin.ai/blog/windsurf-2-0 ・ https://dev.to/hassann/devin-vs-cursor-in-2026-windsurf-is-now-devin-desktop-ajo |
| Factory（Droids） | ×（チケット・仕様から作る） | × | × | 企業向け | https://www.factory.ai/news/ga |
| Copilot Workspace → Copilot coding agent | ×（Workspace は 2025-05-30 で終了） | × | × | Copilot 有料プラン | https://githubnext.com/projects/copilot-workspace |

### 1-2. 図・キャンバス × コーディングエージェント（いちばん近い）

| 製品 | A | B | C | 価格 | 出典 |
|---|---|---|---|---|---|
| **OpenFlowKit 2**（2026-10-13 公開） | ○（描く・Mermaid/D2/Structurizr・AI） | × | **○（CLI が CI で図とコードのずれを調べる）**。向きは主に「コード → 図」。Claude Code が MCP で図を直接書き換える | 無料・MIT | https://www.producthunt.com/posts/openflowkit-2 |
| **SpecRabbit**（2026） | **○（型つきのノードグラフ。エンドポイントに認証レベルが必須、などの入力の強制）** | × | × | 無料（2プロジェクト・15ノード） | https://www.producthunt.com/products/specrabbit |
| Solarch（2026） | ○ | × | ×（一方向の書き出し。上書きの問題あり） | 無料 | https://www.producthunt.com/products/solarch |
| Product Pillars（2026） | ○（図＝Mermaid、MCP で Claude Code が読み書き） | × | × | 無料から | https://www.producthunt.com/products/product-pillars |
| Builder.io visual-plan / visual-recap（2026-06-24） | ○（型つき MDX の計画。API の形・データモデルの欄を埋めさせる） | △ | **○（recap を計画に重ねてずれを出す）** | スキルは OSS | https://www.builder.io/blog/claude-code-plan |
| FlowPlan | △（エージェントの計画を依存グラフのカードで見せる。カードごとに対象ファイル） | × | × | 不明 | https://bariskau.github.io/flowplan |
| Miro MCP（2026-02-02） | ○（ボードを Claude Code・Kiro・Copilot などが読む） | × | × | Miro のプラン。9月末までに 1,600 万回の呼び出し、57% がボード → コード | https://miro.com/newsroom/miro-launches-mcp-server-to-connect-visual-collaboration-with-ai-coding/ ・ https://miro.com/blog/miro-mcp-server/ |
| Eraser（MCP・スキル） | ○（diagram-as-code） | ×（「エージェントが書く前に確かめるルールと参照パターン」をうたう） | × | MCP は無料（AI クレジットはプランどおり） | https://docs.eraser.io/docs/mcp ・ https://www.eraser.io/ |
| tldraw（make real・Cursor 用 MCP App 2026-03-03） | ○（画面のスケッチ → 試作） | × | × | SDK | https://tldraw.dev/docs/ai |
| Workbench AI（2026-02-17）・Whiteboard・MockFlow | ○（Claude が図を描く） | × | × | — | https://www.producthunt.com/products/workbench-ai/launches ・ https://mockflow.com/whiteboard-for-claude-code/ |
| Visual Paradigm | ○（UML。AI は図を作る側） | × | ×（コード生成は従来の非 AI 機能） | 有料 | https://www.visual-paradigm.com/features/uml-diagram-generator/ |

### 1-3. アプリビルダー（設計は見せない）

Lovable・Bolt・v0・Replit Agent・Figma Make は、どれも「言葉 → アプリ」で、構成図を描く段がない。A・B・C はいずれも ×。Lovable は学生 50% 引き、Bolt は無料枠が大きい（月約 100 万トークン）、Figma Make はクレジット制（アプリを一から作ると約 75 クレジット以上）。
- https://dev.to/devtoolpicks/lovable-vs-bolt-vs-replit-vs-v0-in-2026-best-vibe-coding-tool-for-solo-developers-d88
- https://help.figma.com/hc/en-us/articles/33459875669015

### 1-4. ビジュアルなエージェントビルダー（別物）

Langflow・Flowise・n8n・Dify は、ノードをつないで **AI エージェントや業務の流れ** を作るもので、アプリのコード構成を設計するものではない。競合ではないが、「ノードをつなぐ画面」という見た目が似ているので、説明のときに混同されやすい。

### 1-5. 日本の取り組み

- 富士通「Fujitsu Application Transform」（2026-03-30）：COBOL などのソースから設計書を作る（向きが逆、レガシー刷新）。https://cloud.watch.impress.co.jp/docs/news/2097465.html
- NTTデータ「クリーンモダナイゼーション」（2026-11-17）：基幹システムを設計から Java に作り直す。https://www.sbbit.jp/article/cont1/188488
- フューチャー：設計情報を構造化して蓄積し、AI 駆動開発に使う（2026-06）。ジャスミンソフト Wagby 11：設計情報から業務アプリを作るローコード（2026-11）。https://cloud.watch.impress.co.jp/docs/news/2155850.html
- 整合性駆動開発（CoDD）：設計書・コード・テストの依存をグラフで持ち、変更の影響を調べる手法の紹介（2026-07）。https://www.issoh.co.jp/tech/details/14278/

どれも企業のSI向けか、文章の設計書が中心。**学生・小さなチーム向けに「図で設計 → 部品ごとに AI に作らせる」日本語のツールは見つからなかった。**

### 1-6. まとめ

- 「図や構造化した仕様を AI に渡す」は**すでに混んでいる**（Spec Kit・Kiro・Miro MCP・Eraser・OpenFlowKit・SpecRabbit・Builder.io など、2026年に急増）。大手は無料か、学生無料（Kiro）。
- 「図とコードのずれを確かめる」も、OpenFlowKit（CI）と Builder.io（recap）が始めている。
- 見つからなかったのは、**「矢印＝部品どうしの約束」と「部品＝担当ファイル」を一枚の図で持ち、部品ごとに作らせ、担当外の変更をその場で出す**組み合わせ。ただし B の仕組み自体は、Claude Code のフックやパスの権限で誰でも作れる（scope-guard というスキルもある：https://github.com/grxkun/scope-guard）。

---

## 2. 困っている人はいるか（需要）

### 2-1. 「頼んでいないファイルまで変える」は実在する

anthropics/claude-code の GitHub issue（2026-11-29 に gh api で確認。**すべて closed、リアクション 0、コメント 2〜6**）：

| # | 日付 | 内容 |
|---|---|---|
| 14093 | 2025-12-15 | 1行の変更のつもりが、関係ないコードまで変える |
| 23067 | 2026-02-04 | 作業範囲の外のファイルを変え、動いていた学習済みモデルを壊した |
| 41620 | 2026-03-31 | 関係ないファイルへの無断の変更 |
| 61888 | 2026-05-23 | 機能要望：関係ない変更を防ぐ「厳密な範囲モード」 |
| 64473 | 2026-06-01 | 画面だけの作業でバックエンドのファイルを変えた（手動承認にしていたのに） |
| 83531 | 2026-08-03 | 頼んでいない変更で動いていたページが落ちた |

https://github.com/anthropics/claude-code/issues/61888 など（番号を差し替え）。

「Claude Code が関係ないファイルを変えるのを止めるには」という英語の解説記事が多数ある（検索の需要はある）：
- https://dev.to/builtbyzac/claude-code-scope-drift-why-it-happens-and-how-to-stop-it-4049
- https://pub.towardsai.net/claude-code-changed-too-much-keep-the-fix-cut-the-extras-021f5aaf650a

**読み方**：困りごとは本物だが、一つ一つの声は小さい（賛同 0）。「強い痛み」というより「よくある不満」。そして多くの人の解決は「プロンプトで対象ファイルを書く」「CLAUDE.md にルール」「git diff を見る」で済ませている。

### 2-2. 「設計からずれる」「層のあいだの約束を落とす」

- arXiv 2604.04990（2026-04）：エージェントはフレームワーク選びや配線など、設計の判断を数秒でしているのに、誰も設計として見直していない。https://arxiv.org/html/2604.04990v1
- arXiv 2604.16323（2026-04）：エージェントの行動が設計の意図から離れていく（agentic entropy）。機械が読める設計の「種」に縛ることを提案。https://arxiv.org/html/2604.16323v2
- Thoughtworks Technology Radar（2026-04-15）：「LLM による設計のずれの削減」を技法として掲載。https://www.thoughtworks.com/en-in/radar/techniques/architecture-drift-reduction-with-llms
- DEV：LLM は層ごとに局所最適にして、層のあいだの隠れた約束を落とす。https://dev.to/shinpr/design-integration-checkpoints-before-letting-llms-code-edo
- Zenn：AI は設計意図や命名規則を毎回は思い出さず、あいまいな指示の解釈はセッションごとに変わる。https://zenn.dev/aki_think/articles/22890575e59f91

### 2-3. 初心者・学生が設計でつまずく

- DBox（CHI 2025）：汎用の AI の助けは、学習者の分解のしかたとかみ合わず、自分で解く力を妨げる。https://arxiv.org/html/2502.19133v1
- CS1 での問題分解の評価（2025-11、ACE 2026）：生成 AI で大量のコードが書けるようになったので、分解の力を別に評価する必要。https://arxiv.org/html/2511.05764v1
- ICCE 2025：構造のない AI 利用は依存を生み、構造のある利用なら理解と両立しうる。https://library.apsce.net/index.php/ICCE/article/download/5679/5611/6851
- 九州大学の Claude Code 演習（クラスメソッド、2026-04・2026-08）：約60名でもチューターが不可欠。カレントディレクトリがわからずつまずく人が多い。フレームワークは Next.js + pnpm に固定した。https://dev.classmethod.jp/articles/2026-04-28_kyushu-university-claude-code-handson/ ・ https://dev.classmethod.jp/articles/2026-08_claude-code-product-workshop-kit/

**読み方**：「初心者は分解・設計が苦手で、AI はそれを助けるより飛ばさせる」という教育側の問題意識はある。ただし、それを**学生自身が道具として求めている**証拠は見つからなかった（求めているのは教員側）。

---

## 3. 続けない理由

### 3-1. 基盤を持つ側が同じことをする

- Claude Code はすでにフック・パスの権限・plan mode・subagents を持つ。「この部品のファイルだけ」を**止める**仕組みは公式機能で作れる（kumitate は事後に**知らせる**だけで、止めてはいない）。
- 「厳密な範囲モード」の要望（#61888）が公式に入れば、B の価値はほぼ消える。
- Kiro は spec → タスクの流れを持ち、学生に1年無料。図の画面を足すのは AWS にとって小さな仕事。
- Cursor の plan にはすでに Mermaid 図が出る。plan を図で編集できるようにする方向は自然。
- Miro・Eraser・tldraw は「図 → エージェント」を MCP で始めている。

### 3-2. ローカル CLI に乗る保守の重さ

- Claude Code のネイティブ版は**裏で自動更新される**（https://code.claude.com/docs/en/setup）。`claude -p` の出力（stream-json）やフラグは、changelog で小さく変わり続けている（例：`--json-schema` の扱いが v2.1.205 で変わり、文書に書かれていなかった。https://claudeissues.com/issue/75875-docs-json-schema-flag-docs-omit-v2-1-205-fix-for-invalid-schema-silent-fallback）。利用者の PC で、ある朝から動かなくなる危険が常にある。
- モデル名の選択肢（Fable・Opus・Sonnet・Haiku）も入れ替わる。
- Claude Code だけに依存しているので、Codex・Kiro・Cursor の利用者には届かない。

### 3-3. 学生が使えるか

- **Claude Code は無料プランでは使えない**。Pro $20/月から（https://code.claude.com/docs/en/setup ・ https://www.anthropic.com/pricing）。個人向けの学生割引はない。大学の Claude for Education があれば別。
- 一方、Kiro は学生1年無料、Bolt・Replit には無料枠がある。**学生にとって「無料で使える方」が先に来る。**
- Claude Code 本体はもう Node.js がいらない（ネイティブ版）。**kumitate は Node.js 18 以上を別に入れる必要がある**ので、むしろ入口が一段増えている。九州大学の例のとおり、ターミナルとフォルダの段でつまずく。
- 「図で設計する」ことは初心者には難しい作業そのもの。設計が苦手な人に「まず設計を描いて」と言うと、最初の一枚で止まる恐れがある（例の読み込みでどこまで補えるかは未確認）。

### 3-4. お金になるか

- 近いものはほぼ無料（OSS か、大手の無料枠）。SpecRabbit・Solarch・Product Pillars も無料で、Product Hunt での反応は小さい（SpecRabbit は 3 票）。「図 → エージェント」単体に払う人は、まだ見えない。
- 学生は払わない。払うとしたら大学・ゼミ（教材・演習の支援）か、研修会社。

---

## 4. 判断

**続ける。ただし絞る。「副業の SaaS」としては、今の形では続けない。**

### 理由（強い順）

1. **隣は混んでいて、大手は無料。** Spec Kit（スター 15 万）、Kiro（学生1年無料）、Miro MCP、OpenFlowKit（ずれの確認つき・無料）がすでにある。「図を AI に渡す」だけでは差にならない。
2. **学生がそのままでは使えない。** Claude Code に $20/月、加えて Node.js とターミナル。払うのも準備するのも学生本人には重い。届くとしたら、教員がまとめて準備するゼミ・演習。
3. **中心の仕組みは基盤側がすぐ作れる。** 担当外のファイルを止める仕組みは Claude Code のフックで一日で作れ、公式の「範囲モード」が入れば価値が消える。さらに `claude -p` の自動更新についていく保守がずっとかかる。

### いちばん守れる違い

**「矢印＝部品どうしの約束、部品＝担当ファイル」を一枚の図（git で差分の取れる kumitate.json）に持ち、部品ごとに作らせて、約束と担当からはみ出したところを、初心者にわかる日本語で見せること。** つまり「AI に作らせる道具」ではなく、**「設計の考え方を、AI に作らせながら身につける教材」**としての位置。大手のツールは速く作ることを目指していて、初心者に「どこが設計からずれたか」を教える方向には来にくい。

### 絞り方（案）

1. 対象を「ゼミ・演習の教員」にする。学生ではなく、教員が配る演習キット（例の図・課題・採点の観点）として出す。お金を取るならここ（研修・教材）。
2. 境界は「事後に知らせる」だけでなく、フック／権限で「止める」側にも対応する。「知らせる」は教材としての説明に使う。
3. 依存を薄くする：kumitate.json を Spec Kit・Kiro の形式にも書き出せるようにする（Kiro の学生無料を使えるように）。Claude Code 固有の部分は小さく保つ。
4. 作り込む前に、ゼミ1つで実際に使ってもらい、「最初の一枚の図が描けるか」「はみ出しの表示で学生が何を学んだか」を確かめる。これが取れなければ止める。

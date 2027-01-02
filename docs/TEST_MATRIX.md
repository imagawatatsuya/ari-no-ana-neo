# 連動開発のテスト対応表

本体 = ari-no-ana-neo、単体 = ari-preview-editor。各パスとコマンドは指定リポジトリのルート基準。単体の責務・手動確認は隣接する [保守ガイド](../../ari-preview-editor/docs/MAINTENANCE.md)、共有範囲と比較手順は [同期ガイド](SYNC_EDITOR.md) を参照。別配置では対象版の同じパスを開く。

## 変更から検査を選ぶ

両方の作業状態・対象SHA・差分を確認し、該当行の正本、呼び出し元、テストから読む。複数行なら検査の和集合を重複なく実行。共有変更は必ず7も含める。影響不明なら関連スイート全体、境界を絞れなければ両方の完全検査へ。右端は全行共通の公開条件への追加分。

[開発環境](DEVELOPMENT.md) に従い依存とブラウザを準備。隔離コピー、空のブラウザプロファイル、合成原稿を使う。実環境の設定・秘密・保存原稿を持ち込まない。本体の通常E2Eでは `ARI_EDITOR_OUT` を**未設定**にする（指定すると下書き・掲載記事の比較が単体比較に切り替わる）。`online` もローカルの模擬通信。

| 分野 | 正本 → 関連・影響 | 最初の検査（無印は本体） | 拡大条件と既存検査 | 公開前に確認 |
|---|---|---|---|---|
| 1 日本語組版 | `shared/editorIndentation.ts`、`components/ArticleLayout.tsx`、`styles/article-layout.css` → `services/jisageAdapter.ts`、`assets/fonts/`、親CSS、`lib/manuscriptCount.ts` | `node --import tsx --test tests.jisage-adapter.test.mjs`。版面は `npx playwright test quotation-layout.spec.ts` | 改行・分割・書体は `tests.manuscript-format.test.mjs`、`e2e/fragment-reading.spec.ts`、`e2e/manuscript-format.spec.ts`、注釈なら2 | 読書・旧版・投稿・管理下書き・掲載再編集・単体で折返しと文字座標を比較 |
| 2 脚注・傍注・注釈 | `components/FootnoteRenderer.tsx`、`styles/footnote-renderer.css` → `components/AnnotationTools.tsx`、`lib/textFragmenter.ts`、記事とプレビュー | 解析は `node --import tsx --test tests.grouped-notes.test.mjs`。復帰は `npx playwright test note-return.spec.ts`。下記の症状別検査も参照 | 傍注は `e2e/margin.spec.ts`、移動・強調は `e2e/note-navigation.spec.ts`、`e2e/note-highlight.spec.ts`、編集は `e2e/annotation-tools.spec.ts` と3 | 同期ガイド「注釈の操作を変更するとき」全項目。番号の遮蔽、行送り、タッチ領域、復帰を確認 |
| 3 編集・プレビュー・校正 | `components/ManuscriptEditor.tsx` と同名CSS、`lib/manuscriptLint.ts`、`lib/formatLint.ts`、`lib/noteCorrection.ts` → `components/NearbyPreview.tsx`、`components/usePreviewReturn.ts`。単体の分割・案内・設定は単体 `app/page.tsx`、`app/globals.css` | `node --import tsx --test tests.correction-lint.test.mjs`。復帰は `npx playwright test preview-return.spec.ts`。単体UIは下記の例 | 編集位置・修正は `e2e/correction-preview.spec.ts`、`e2e/proofreading-cycle.spec.ts`、`e2e/annotation-proofreading.spec.ts`。単体UIは7、保存に及べば4 | 入力即時反映、選択・スクロール・フォーカス復帰、ガイド到達、単体保守ガイドの「変更時の確認」全項目 |
| 4 保存・原稿入出力 | `lib/manuscriptFile.ts`、`components/ManuscriptFile.tsx` → 投稿 `components/PostForm.tsx`、`components/usePostDraft.ts`、管理 `lib/draftStorage.ts`、単体保存・一時編集は単体 `app/page.tsx` | `node --import tsx --test tests/manuscriptFile.test.mjs`、`npx playwright test manuscript-file.spec.ts` | 自動保存・破損・別タブ・通信断は `e2e/storage-isolation.spec.ts`、`e2e/draft-safety.spec.ts`、`e2e/draft-faults.spec.ts`、`e2e/online.spec.ts`、単体は7 | [原稿形式](MANUSCRIPT_FORMAT.md) と同期ガイドのJSON往復、TXT新規・差替・取消、通常保存と一時編集の分離、失敗時の原稿保持 |
| 5 管理機能・版管理 | `lib/authorProfile.ts`、`components/AuthorProfile.tsx`、`components/AdminDashboard.tsx`、`components/AdminDrafts.tsx`、`lib/draftCopies.ts`、`lib/draftResume.ts`、`lib/adminRecovery.ts`、`components/EditionAdmin.tsx`、`adminOps.ts`、`services/adminArticles.ts` → `components/Editions.tsx`、`supabase/migrations/` | `node --import tsx --test tests.admin-ops.test.mjs tests.editions.test.mjs`、`npx playwright test --project online -g "版の履歴|作者のX|管理者プレビュー|原稿の自動復旧と施錠|original administrator"` | 管理UIは `e2e/admin-*.spec.ts`、退避・復元は `tests.draft-recovery.test.mjs` と4、権限・RPCは6 | [下書き](ADMIN_DRAFTS.md)・[版管理](EDITIONS.md) の競合、結果不明時の照合、復元、非表示・旧版の閲覧制限 |
| 6 DB・認証・セキュリティ | `supabase/migrations/`、`services/supabaseClient.ts`、`scripts/security-policy.mjs`、`public/_headers` → `components/ProtectedView.tsx`、`lib/adminDraftCrypto.ts`、`scripts/check-security.mjs` | `node --import tsx --test tests.security.test.mjs tests.database.test.mjs`、`npx playwright test security.spec.ts` | 認証・可視性は `e2e/online.spec.ts`、互換性は `tests.supabase-compatibility.test.mjs`、復旧は `tests.rehearsal.test.mjs` と4・5 | 新規・旧DB移行、RLS・権限・セッション、CSP、バックアップと隔離復元。下記の運用検査も必須 |
| 7 同期 | 本体の共有実装 → 単体 `sync-editor.mjs` の `files` と変換、`public/editor-source.json`、`verify-sync-patch.sh`。本体 `scripts/check-editor-sync.mjs` とCIが比較版を固定 | 単体 `node sync-editor.mjs --check`。反映確認と操作比較は下記 | 対象・依存・変換変更は許可リスト、パッチ制限、CIと検査スクリプトの固定先を照合。`e2e/online.spec.ts` 経由で `e2e/draft-layout.ts` を実行 | 同期元、生成物、比較した両SHA、配信候補を照合。版面・操作・保存の全比較 |

### 印刷向けPDF

共有生成処理と注釈解析、閲覧・プレビューのボタン、書体を変更するときは分野1・2・4・7を確認する。生成内容と長注は `node --import tsx --test tests.journal-pdf.test.mjs`、実ダウンロードと通信は `npx playwright test e2e/journal-pdf.spec.ts --project chromium --project webkit`。単体版の同期検査とビルドも行う。版面は合成原稿のPDFを全頁目視する。詳細は [学術論文PDF](JOURNAL_PDF.md) を参照。

比較版では文字サイズ、禁則、強調書体、ボタン押下後の書体取得も検査する。公開時には強調書体を単体版へ手動同期し、両版の完全な公開検査を行う。

## 同期と症状別の絞り込み

1. 単体の `--check` はローカルの許可対象・ハッシュ・固定依存などの整合性検査。最新版の証明にはならない。対象本体の先端を別途特定し、クリーンな単体の使い捨てコピーで `node sync-editor.mjs --check` → `node sync-editor.mjs ../ari-no-ana-neo` → `node sync-editor.mjs --check` → `git status --short` と `git diff --stat`。各段階の成功と差分を確認する。同期は指定した本体のコミット済みHEADを読む。未コミット修正は未検証。改行・参照型・import・配置を変換するため単純コピーや手修正は禁止。候補生成で差分が出れば元の単体は未反映。共有内容が同じなら記録SHAは古くてもよい。
2. 検査した単体で `npm run lint` と `npm run build`。本体で環境変数 `ARI_EDITOR_OUT` にその `out` の絶対パスを設定し、`npx playwright test --project online -g "単体エディタ"`。専用シェルで実行し、終了後に設定を残さない。通常E2Eとは別に行う。
3. 開発中は次のように絞れる。いずれも本体ルート。単体分だけ手順2の環境を使う。

- 長文ポップアップは `npx playwright test -g "長い脚注を読んでから番号を押せる"`（通常の読書・投稿）と `npx playwright test --project online -g "単体エディタ 長い脚注"`。`e2e/footnote-hit.ts` が両端・中央のヒット判定、末尾スクロール、Esc、再表示中の実クリック、復帰を検査する。
- 作品の固定バーは `npx playwright test reader-toolbar.spec.ts fragment-reading.spec.ts note-return.spec.ts`。幅320〜1920px、幅320pxで32・36・40・48pxの文字拡大と0・2・3pxの文字間隔（本文の横溢れと各ボタンの収まり）、しおりなしの320×256pxでの本文表示とフォーカス移動、通常文字サイズの一段表示、三桁の版番号、入力対象の大きさ、スクロール中の「戻る」の位置、設定を閉じた後の復帰、長い脚注・しおりの遮蔽を検査する。しおり再開は幅960px以下で下部専用領域、広い画面で上部バーに収まり、追従中の長い傍注・脚注・文字拡大・再開・解除で遮蔽がないことを確認する。分野1・2・5・6・7にも従い、非表示・失権時にバーと履歴を残さない。変更前後は[閲覧バーの測定手順](DEVELOPMENT.md#閲覧バーの測定手順)で比較する。
- 広い画面の傍注は `npx playwright test note-return.spec.ts -g "傍注の復帰"` と単体の対応試験。参照元が見えるときは末尾の復帰ボタンを非表示、長い傍注のスクロール途中で参照元が画面外なら表示、再び見えれば非表示、フォーカス中の維持・元位置復帰を確認する。
- 「本文へ」直前の余白は `npx playwright test note-return.spec.ts -g "本文へを表示しても"`。375×667を含む6幅で表示前後の最終行差1px以内、横溢れなし、タッチ時の高さ44px以上と復帰を確認する。
- 単体の初回案内なら `npx playwright test --project online -g "単体エディタ 初回案内"`。320・1366pxで案内、ダイアログ、フォーカス、空原稿の保護を確認する。

- 複製は `npx playwright test --project online -g "原稿の自動復旧と施錠 copy"` の12件で、応答消失・追記・未到達・内容不一致、再読み込み・送信中のタブ終了・別タブ競合・記録失敗を検査する。作成ID、更新先と版、元原稿への自動保存停止、端末記録の暗号化と成功後の削除を確認する。

- 端末間の複製は `npx playwright test --project online -g "下書きの端末間複製"` の18件（`e2e/draft-copy-devices.ts`）。独立プロファイルとサイトデータ消去後の再ログイン、未到達、同時作成と内容不一致、ごみ箱、公開済み、意図した追加、一覧の通信断、同じ版番号での再作成を確認する。旧版の8件は別端末、消去後の改題、同名別原稿、ごみ箱、公開済み、破損、未保存の追記、新旧混在を扱う。`tests.draft-recovery.test.mjs` では管理者・元原稿ごとに決まる100件分の候補IDの互換性を検査する。既存IDを見失わないよう `lib/draftCopies.ts` の名前空間、入力順、UUIDの生成規則を維持する。

- 管理者下書きの初回保存からの再試行は `npx playwright test --project online -g "原稿の自動復旧と施錠 retry"`。全14件で書き込み回数、更新元の版、原稿保持を確認する。初回の応答消失・追記・競合・未作成に加え、連続した応答消失、更新の未到達、別の暗号文、確認済み原稿の消失、作成・更新が遅れて確定して競合応答も失われた場合を含む。

- 公開閲覧と管理者権限の境界は分野5・6。正本は `App.tsx`、`services/supabaseClient.ts`、`services/supabase/novelQueries.ts`、`lib/cache/visibility.ts`、`components/Editions.tsx`。一覧は `features/novels/useNovelList.ts`、初期経路は `router.ts` と `index.tsx` も確認する。`npx playwright test --project online -g "公開通信"` で `e2e/online.spec.ts` から読み込む `e2e/public-access.ts` の10件を実行。公開キーと管理者トークンの使い分け、認証の遅延・更新、失権、30秒・60秒確認、切断、旧版のBFCache復帰、別タブ通知、入力保持を確認する。変更時は通常のオンライン全件と両ブラウザの検査、[通信計測](DEVELOPMENT.md#公開閲覧の通信計測)まで行う。

- 遷移・保存通知は分野3〜7。本体の通常設定で `npx playwright test --project online -g "短時間の遷移|遅い再確認|一般投稿 連続入力|自動保存の応答待ち"`。単体の新しい保存表示を含むビルドでは手順2に加えて `ARI_EDITOR_FEEDBACK=1` を同じ専用シェルで設定し、`-g "単体エディタ"` の比較全件に「単体エディタ 連続入力の保存通知」が含まれることを確認する。旧固定版との通常比較は維持する。[計測方法](DEVELOPMENT.md#遷移と保存の通知)も参照。

- フッタ・見出し・フォーカスは分野2〜7。本体で `npx playwright test --project online -g "遷移中のフッタ|再確認中は感想|遅い再確認|管理画面の主見出し"`、両ブラウザで `npx playwright test app.spec.ts note-labels.spec.ts -g "設定 / ヘルプ|脚注のクリック判定中"`。脚注からすぐ戻った場合はクリック判定の終了後も元の番号にフォーカスが残ることを確認する。
- 単体の新しい見出しとスキップリンク、脚注の復帰修正を含む版は、手順2の専用シェルで `ARI_EDITOR_FEEDBACK=1` と `ARI_EDITOR_FOCUS=1` を併用し、単体比較に「見出しと本文への移動・プレビュー復帰」と「脚注から素早く戻るときのフォーカス」が含まれることを確認する。固定版には存在しない機能を要求しない。実際の発話は[手動確認](DEVELOPMENT.md#画面遷移と読み上げ)で検査する。

## 公開条件（全分野共通）

- 両リポジトリで対象コミットの完全なPR CIを必須とする。本体 `.github/workflows/ci.yml` は Linux・Windows の `npm ci`、`npm audit --audit-level=moderate`、`npm test`、`npm run build`、`node scripts/check-release.mjs`、Chromium・WebKit導入と `npm run test:e2e`、Linux PRの固定単体版への毎回のHEAD同期・検査・ビルド・比較まで確認する。
- 単体 `.github/workflows/check.yml` はLinuxでパッチの許可・拒否、依存導入・監査、同期検査、Lint、ビルド、本体との全比較。自動同期時の `.github/workflows/sync-from-neo.yml` の候補検査・先端再確認と、配信時の `.github/workflows/main.yml` の再検査も維持する。同期差分なし、配信成功、監視結果だけでは完全CIを代替できない。
- PRの固定版や相手の既定ブランチ、配信時の再取得先は候補とずれ得る。実際に検査された両SHAと対象を照合し、対象ペアでの全比較も必須。異なるコミットの成功、未実行、対象0件、予期しないスキップ・中断は合格にしない。想定スキップも条件と件数を確認し、未確認なら公開を止める。
- CI外でも [同期ガイド](SYNC_EDITOR.md)・単体保守ガイドの必須確認を維持。PC・スマホ（iPhone 8相当375×667を含む）、ライト・ダーク、Chromium・WebKitで両アプリの組版と操作を目視・実操作で比較。キーボード、タッチ、読み上げ用の名前、フォーカス、コントラスト、拡大時の欠け、原稿保全も確認する。画面幅の模擬と実機の結果を区別する。
- [運用](OPERATIONS.md)・[セキュリティ](SECURITY.md)・[移行](SUPABASE_MIGRATIONS.md)・[復旧](ADMIN_RECOVERY.md) の既存手順を維持。ステージングの適用確認SQL、バックアップ・復元確認、本体 `.github/workflows/deploy.yml` の再検査・一覧RPC・セキュリティ検査、配信後の対象版・応答・保護ヘッダー確認は各段階で行う。外部操作は許可時のみ。ローカル結果で代替しない。

## 結果と保守

- まず対象名と期待件数を確認する。Playwrightは同じ条件の `--list` で列挙できる。実行は既存の `--reporter=list` やNode標準出力を使う。成功時は対象・環境・実行数・結果と要調査の警告だけを渡す。失敗時はテスト名、期待値と実測値、判明した原因（不明なら未確定）、必要な周辺行だけを抜き出す。
- 出力を絞るときは隔離した一時ログに両ストリームを保存し、直後に終了コードを退避する（PowerShellなら `$rc = $LASTEXITCODE`）。件数・スキップ・警告を照合し、子シェルの末尾で `exit $rc`。抽出処理の成功で上書きしない。機密・原稿は記録しない。
- 全文読込・長いログの貼付・不要な画像・重複委任を避ける。必要な目視と実操作は残す。異なる仮説を2つ検証して解決しなければ、再現条件・反証・未確定点をまとめて再診断する。独立レビューはグローバル規則に従い、外部通信・変更を許さず、追加情報も必要な安全な抜粋に限る。
- 正本・同期範囲・テスト名・コマンド・CI・手動要件が変わる場合、同じ変更でこの表と該当ガイドの参照を更新する。単体側の変更でも本体側の更新を対にし、パス・選択件数・実行結果を確認する。

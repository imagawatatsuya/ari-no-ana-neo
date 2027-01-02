# エディタ同期（ari-no-ana-neo → ari-preview-editor）

本番リポジトリ [ari-no-ana-neo](https://github.com/imagawatatsuya/ari-no-ana-neo) を**表示ロジックの正本**とし、執筆用ツール [ari-preview-editor](https://github.com/imagawatatsuya/ari-preview-editor) が必要なファイルを取得する。

`ari-preview-editor` は執筆中の本文を左右分割で確認する専用ツールで、ブラウザ下書き保存、文字数・原稿用紙換算、本番相当プレビューを提供する。Supabaseへの投稿、認証、DB更新は行わない。投稿payloadの正本は本リポジトリの `components/PostForm.tsx` とする。

## 同期方式

[同期ワークフロー](https://github.com/imagawatatsuya/ari-preview-editor/blob/main/.github/workflows/sync-from-neo.yml) が本体の既定ブランチからファイルを取得する。同期対象はプログラムと表示用の素材だけで、利用者の原稿は転送されない。

- workflow: `ari-preview-editor/.github/workflows/sync-from-neo.yml`
- 定期実行は毎時17分の予定。定期実行時は共有対象と package.json に変更がなければ依存関係のインストールを省略する。
- 手動実行: workflow_dispatch
- 認証: preview-editor 自身の `GITHUB_TOKEN` のみ
- `PREVIEW_EDITOR_SYNC_TOKEN` などのクロスリポジトリPATは不要

これによりPATの期限切れで同期が停止する問題をなくす。

## 同期されるファイル

| 本番（正） | 執筆ツール |
|---|---|
| `components/ManuscriptFile.tsx`、`lib/manuscriptFile.ts` | 同名（原稿の読み込み・書き出し） |
| components/ArticleLayout.tsx | 同名（字下げの参照先を調整） |
| components/NearbyPreview.tsx、components/PreviewReturnButton.tsx | 同名 |
| styles/article-layout.css、lib/manuscriptCount.ts | 同名 |
| `components/AnnotationTools.tsx` | `components/AnnotationTools.tsx` |
| `components/ManuscriptEditor.tsx` | `components/ManuscriptEditor.tsx` |
| `components/ManuscriptEditor.css` | `components/ManuscriptEditor.css` |
| `components/usePreviewReturn.ts` | `components/usePreviewReturn.ts` |
| `components/FootnoteRenderer.tsx` | `components/FootnoteRenderer.tsx` |
| `styles/footnote-renderer.css` | `styles/footnote-renderer.css` |
| `shared/editorIndentation.ts` | `lib/editorIndentation.ts` |
| `lib/manuscriptLint.ts` | `lib/manuscriptLint.ts` |
| `lib/noteCorrection.ts` | `lib/noteCorrection.ts` |
| `lib/formatLint.ts` | `lib/formatLint.ts` |
| `assets/fonts/` の ari-novel-dashes、noto-serif-jp-dashes の2書体 | 同じパス |
| `public/licenses/OFL-Noto-Serif-JP.txt` | `public/licenses/OFL-Noto-Serif-JP.txt` |
| `shared/journalPdf.ts`、`public/fonts/journal-serif.woff`、`public/fonts/journal-serif-medium.woff` | `lib/journalPdf.ts`、同じ書体パス |

PDF生成には両版で同じ固定版の PDFKit と Fontkit を使う。ボタンと取得処理は各アプリの固有UIに置く。書体の初回追加や変更は同期差分の容量制限を超えるため、単体版の手動PRで反映する。

React 19 に合わせ、同期時に `AnnotationTools.tsx` と `ManuscriptEditor.tsx` のテキストエリアの参照型に `null` を加える。同期先の `sync-editor.mjs` が取得とステージを同じ許可リストで管理する。改行と参照型を調整した各ファイルの SHA-256、字下げライブラリの固定版、取り込み元コミットを `public/editor-source.json` に記録する。表示用ファイルに差分がないときは元コミットの記録を維持する。

同期時と Pages のビルド前に `node sync-editor.mjs --check` を実行する。未許可の依存やハッシュの不一致で停止した場合は、既存の公開版を保ったまま差分を調べる。静的検査だけでは任意の通信を防げないため、本体側でも共有コードの変更をレビューする。

同期されないものは preview-editor 独自領域として管理する。

- `app/page.tsx`（左右分割UI・自動保存・執筆支援）
- `lib/editorText.ts` の再公開用インターフェース
- Next.js / Tailwind / Pages設定

## 日常の運用

```text
本体で編集・点検・組版の共通処理を変更して検証
  ↓
main にマージ
  ↓
ari-preview-editor が定期取得
  ↓
ビルド成功後、差分があれば bot がコミット
  ↓
preview-editor の Pages デプロイ
```

緊急に反映したい場合は preview-editor の Actions から **Sync editor assets from ari-no-ana-neo** を手動実行する。差分がなければ同期ジョブの配信はスキップされる。差分があるときは Pages への配信結果も確認し、同じサンプル原稿で注釈、校正候補、組版を比較する。

## 版面と操作の照合

本体の Linux PR 検査では毎回、固定版の単体エディタに検査対象の本体 HEAD を同期し、ビルドして比較する。PR 内の共有差分が空でも、固定版に未反映の変更がすでに main に入っている場合がある。エディタ側でも PR と Pages 配信前に本体 main の同じ試験を実行する。共有ファイルを増やすときはエディタ側の許可リストと本体 CI の固定版を一緒に更新する。

手元では本体から ARI_EDITOR_OUT にエディタのビルド出力 out の絶対パスを指定し、`npx playwright test --project online -g 単体エディタ` を実行する。公開サンプル2本の文字位置、390px・1366px の版面、本文と注釈の再編集、原稿の保存と競合を隔離ブラウザで確認する。

## 字下げ

本番の `services/jisageAdapter.ts` は `shared/editorIndentation.ts` を再公開するだけにし、実装本体を同期可能な共有ファイルに置く。preview-editor も同じファイルと同じ固定版 `jisage-core` を使うため、字下げ結果を一致させる。

## 注意

preview-editor 側の同期対象ファイルを直接編集しても、次回同期で本番側の内容に戻る。修正は原則として `ari-no-ana-neo` 側で行う。

## 操作と保存の同期確認

単体エディタの同期候補は、取得した本体の同一コミットで検証する。書き込みジョブに渡すのは許可済みファイルの差分と参照コミットのみ。検証失敗、先端の変更、差分の上限超過では反映しない。手動変更では両PRの組み合わせを固定し、公開後は editor-source.json の共有ファイルのハッシュと配信ジョブのコミットを照合する。共有内容が同じ場合、参照コミットは本体の最新コミットと異なることがある。

スマホの書式開閉、設定の位置保持、キーボード復帰、原稿の退避と競合は隔離環境の合成データで確認する。JSONとTXTの入出力は両方で確認する。自動保存の保存先はそれぞれ独立している。投稿・公開・認証は本体だけで扱う。

## 公開前に確認する範囲

共有対象は組版・注釈・記法・Lint・校正復帰・フォーカス・ガイドです。アカウント、投稿、管理、版履歴は本体だけが扱います。原稿ファイルの入出力は共通です。左右分割や単体版の一時編集は単体側で管理します。用途によって案内文を分けます。

1. 共有ファイルの変更は本体で確定し、単体側の同期スクリプトで取り込みます。PRでは本体から単体のコミットを指定して照合します。
2. 組版変更時は公開記事を基準に、過去版、投稿、管理者下書き、掲載記事の再編集、単体プレビューの文字座標を比較します。親要素のCSSも検査対象です。
3. 操作変更時はキーボード、タッチ、校正位置、使い方と記法ガイドへの到達を確認します。合成原稿と公開サンプルだけを使い、管理原稿のトレース・画像・通信内容は残しません。
4. ファイル入出力は、公開サンプルに複数行の作者メッセージを添えて単体版から投稿欄へJSONで渡し、再度書き出して確認します。単体版の本文のみ表示は本体で公開版になります。別作品のTXTでは作者情報の初期化、本文差し替えでは保持、キャンセルでは原稿が変わらないことを確認します。

### 注釈の操作を変更するとき

- 読書画面、投稿プレビュー、単体版で長い脚注を開き、番号の両端と中央が実際にクリックを受け取れるか確認します。説明を末尾までスクロールし、Escで閉じた後、再表示したまま番号を押し、文末へ移動して元の番号へ戻ります。強制クリックは使いません。
- 「本文へ」の表示前後で説明の最終行の位置を比較します。タッチ時は操作領域の高さも確認します。
- 共通の操作試験は `e2e/footnote-hit.ts`、行送りと復帰の試験は `e2e/note-return.spec.ts` にあります。単体版との比較は上記の同期手順で実行します。

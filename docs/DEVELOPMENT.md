# 開発環境

この文書は `ari-no-ana-neo` の開発者向けです。一般的な使い方は [README.md](../README.md) を参照してください。

## 技術構成

- React 18
- TypeScript 5.5
- Vite 7.3
- Node.js 22.12以上
- Supabase
  - PostgreSQL
  - Auth
  - Row Level Security
- Playwright
- PGlite
- Cloudflare Workers Static Assets / GitHub Pages

## ローカル開発

### 1. リポジトリを取得

```bash
git clone https://github.com/imagawatatsuya/ari-no-ana-neo.git
cd ari-no-ana-neo
```

### 2. 依存関係をインストール

```bash
npm ci
```

### 3. 接続先を決めて起動する

最初に画面を試すなら `npm run dev:ryuseigai` で起動し、[ローカルのトップ](http://127.0.0.1:5190/)を開きます。このモードは本番の接続設定を読み込みません。[管理操作を試す手順](OPERATIONS.md#流星垓のローカル開発)も参照してください。

通常の開発は `npm run dev` で起動し、端末に表示されたURLを開きます。接続先は起動前に確認します。

- **ローカル保存**　`VITE_SUPABASE_URL` と `VITE_SUPABASE_ANON_KEY` を両方未設定にします。保存先はブラウザです。オンライン環境の通信障害時に自動でこのモードへ移ることはありません。
- **オンライン検証**　[設定例](../.env.example)を参考に、開発用プロジェクトのURLと公開キーを `.env.local` に設定します。既存ファイルを上書きせず、例示用の文字列を残さないでください。ローカル起動でも接続先のDBに書き込めます。

`VITE_` 変数は配信コードに含まれ得ます。秘密キーや本番管理者パスワードは指定しません。`VITE_ADMIN_PASSWORD` はオフラインの動作確認専用です。管理者の暗号化下書き、校正反映、権限の検証にはオンライン用のテスト環境を使います。

## Supabaseの初期設定

新規環境では次の順で設定します。

1. Supabaseプロジェクトを作成
2. `supabase_schema_v2.sql` をSQL Editorで実行
3. [新規DBの移行順](SUPABASE_MIGRATIONS.md)に従い、公開制御と校正機能まで適用
4. Supabase Authに管理者ユーザーを作成
5. 管理者ユーザーIDを `admin_users` に登録

既存DBへ変更を適用する場合は [SUPABASE_MIGRATIONS.md](SUPABASE_MIGRATIONS.md) を参照してください。

## テスト

基本確認:

```bash
npm test
npm run build
npm audit --audit-level=moderate
```

E2E:

```bash
npx playwright install chromium webkit
npm run test:e2e
```

CIではLinux / Windowsの両方で検証します。

主な確認対象:

- 単体テスト
- DBロジック
- TypeScript / Viteビルド
- Chromium E2E
- WebKit E2E
- 依存関係監査

E2Eはテスト用環境を使い、本番DBへ投稿しません。

## 画面遷移と読み上げ

Appleの[VoiceOver指針](https://developer.apple.com/design/human-interface-guidelines/voiceover)と[支援技術でのテスト](https://developer.apple.com/documentation/uikit/supporting-voiceover-in-your-app)、W3Cの[ページ切り替え時のフォーカス例](https://www.w3.org/WAI/ARIA/apg/patterns/menubar/examples/menubar-navigation/)と[状態メッセージ](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html)を参照する。

- 本体では読み込み中の要素に `data-route-pending` を付けて main 直下に置く。待機中はフッタと区切り線を表示しない。本文の取得・公開確認・保護DOMの切り離しは遅らせない。
- 新しい経路でのみ主見出しへ移動する。戻り先の作品行、入力欄、モーダルなどに既にフォーカスがあるときは優先する。再確認中の感想フォームは切り離し、同じコントロールが再接続された場合だけ復帰する。タイトルや原稿を保護領域外の読み上げ通知に複製しない。
- [試験手順](TEST_MATRIX.md)の `ROUTE` は375×667、模擬API 150msで表示準備前にフッタが見えた経路と、作品・投稿の主見出し数とフォーカス先を記録する。`EDITOR` は単体の主見出しとスキップリンクの個数。いずれも発話の測定ではない。
- 実機ではVoiceOverの見出しローターとスクリーンカーテンを使う。作品を開く、感想へ移動する、設定を閉じる、元の行へ戻る、投稿エラーを直す、単体で本文へ移動してプレビューから戻る、の順で操作し、読まれる名前・順序・エラーの説明と保存中の割り込みを確認する。

## 遷移と保存の通知

待機案内は表示中に300ms続いた場合だけ出す。初期HTMLは `scripts/fast-home-bootstrap.js`、React側は `components/DelayedNotice.tsx`、単体の初期表示は `app/globals.css`。保護対象の切り離し、操作の禁止、エラーや復旧案内は待たせない。一般投稿と単体は保存完了後500msの連続入力をまとめ、最新入力の保存を確認した場合のみ完了を表示する。保存や離脱判定には表示用の状態を使わない。

[対応表](TEST_MATRIX.md)の通知試験を空のプロファイルで実行する。比較時は同じテストを変更前後に適用し、`--repeat-each 3 --reporter=list` を付ける。通常の online は Chromium。WebKit でも隔離コピーの online の browserName だけを変更して同じ試験を行う。

- `TRANSITIONS` は375×667、模擬API 50msの一覧→作品→模擬タブ復帰→戻る→投稿で、描画フレームに現れた途中表示の種類とAPI履歴を記録する。応答を止める別試験で、待機案内より先に本文が消え、非表示確定後も戻らないことを確認する。
- `SAVE` は白紙に160ms間隔で6文字入力した際の保存欄の文言変更回数。書き込み回数や支援技術の発話回数ではない。保存開始と完了が各1回で、再読み込み後に全文が残ることを確認する。

## 公開閲覧の通信計測

オンラインの公開一覧・作品・感想・公開版履歴は `publicReader` で取得する。ログイン中もセッションを参照せず、公開キーとRLSを使う。旧版・履歴・差分は別の文書で開き、認証クライアントを起動しない。作品ページや管理画面を直接開いたときはトップの一覧を取得しない。

一覧と投稿画面の管理者用リンクは案内専用。管理画面に入るときには本人と権限を改めて確認する。公開作品の取得で該当行がない場合に限り、ログイン中の本人の権限を確認し、確認に使ったトークンで非表示作品を取得する。通信障害時に管理者読取へ切り替えない。非表示作品は公開用の進行中リクエストと共有しない。

公開状態は表示中に30秒ごと、管理者権限は管理画面で60秒ごとに確認する。復帰時のフォーカス・可視化・BFCache通知が重なった場合はまとめる。別タブからの変更通知は独立して処理し、前の応答を破棄する。認証更新で公開一覧や本文を再取得しない。管理者下書きの鍵確認と暗号化退避は独立して維持する。

隔離コピーの専用シェルで `ARI_EDITOR_OUT` を未設定にし、`ARI_PUBLIC_COST=1` を設定して `npx playwright test --project online -g "公開通信計測" --reporter=list` を実行する。通常の検査では計測フラグを外す。変更前後は同じ計測ファイルとブラウザを使い、他の検査と並行させない。

- 空の Chromium プロファイルで匿名・管理者の7条件を各3回測る。模擬APIの遅延は通常50ms、権限照会200ms。ログイン操作自体は含めない。
- `COST` の順はセッションの有無、パス、ナビゲーション開始から対象要素の表示までのミリ秒、初期API名、模擬タブ復帰後850msのAPI名。末尾の `*` は合成ユーザーのトークン付き。時刻は3回の中央値を用いる。トップはReactの作品リンク、本文と旧版は作品名、管理画面はログアウトボタンが対象。
- 比較の主指標はAPIの種類・回数と権限の境界。表示時間は端末負荷に左右され、実際の回線での速度や無料枠の残量を示すものではない。

## ルーティング

History APIベースです。

主なURL:

- `/`
- `/read/:id`
- `/ryuseigai`
- `/ryuseigai/read/:id`
- `/post`
- `/admin`
- `/page/:n`

旧hash形式は互換変換します。

本番のCloudflare Workersは作品の直リンクにアプリのHTMLを返します。切り戻し用のGitHub Pagesでは直リンクを `public/404.html` からアプリへ引き渡します。

## デプロイ

詳細な運用、切り戻し、必須チェックは [OPERATIONS.md](OPERATIONS.md) を参照してください。

正式URLは次です。

```text
https://ari.denmei.org/
```

canonical、OG URL、sitemap、robotsのSitemap URLもこのURLを正とします。

## preview-editorとの関係

`ari-no-ana-neo` が表示ロジックの正本です。

preview-editorへ共有する主なもの:

- 本文と注釈の表示・入力支援・プレビューからの復帰
- 照応と書式の点検、校正候補と取り消し
- 日本語組版CSS
- 字下げポリシー
- 組版用フォント

同期仕様は [SYNC_EDITOR.md](SYNC_EDITOR.md) を参照してください。

投稿機能や認証機能はpreview-editorへ持ち込みません。利用者は共通の原稿JSONで全項目を移すか、TXTや貼り付けで本文だけを渡します。自動転送はしません。共有の入出力処理を変更するときは、両画面の読み込み条件と作者情報の扱いも確認してください。

## READMEの方針

ルートREADMEは利用者向け取扱説明書として保ちます。

以下はREADMEへ蓄積せず、適切な `docs/` 文書またはIssue / PRへ分離します。

- 開発履歴
- 作業メモ
- 一時的な不具合の記録
- CI失敗の経緯
- PR単位の変更説明
- 未整理のTODO

## 運営方針と機能の境界

「2chアリの穴」の文化を引き継ぐ個人運営の文章サイト。管理者の原稿保管・校正・発表を優先する。匿名投稿は完成原稿の投函口とし、記法、組版、Lint、プレビューからの位置指定編集を共通にする。一般投稿に複数原稿管理、会員制度、編集URL、削除パスワード、公開後の修正猶予を設けない。競合や送信不明時には原稿の保全を優先する。

## 保存範囲

執筆の原本は手元に置きます。公開版は読者への説明のために記録し、下書きは既存の暗号化保存と復旧の範囲に留めます。投稿と単体編集は端末内各1件です。自動統合・入力ごとの世代追加・外部同期は行いません。保存に失敗したときは画面の入力を残し、状態を誤って成功と表示しないことを優先します。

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

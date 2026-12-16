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

### 3. 環境変数を用意

```bash
cp .env.example .env.local
```

必要に応じて次を設定します。

```env
VITE_SUPABASE_URL=your_supabase_project_url
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
```

Supabase未使用のローカル運用で管理画面用パスワードを使う場合のみ、必要に応じて `VITE_ADMIN_PASSWORD` を設定します。

機密情報はリポジトリへコミットしないでください。

### 4. 開発サーバーを起動

```bash
npm run dev
```

通常は http://localhost:5173 で確認できます。

## Supabaseの初期設定

新規環境では次の順で設定します。

1. Supabaseプロジェクトを作成
2. `supabase_schema_v2.sql` をSQL Editorで実行
3. 必要なmigrationを適用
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

GitHub Pagesのdeep linkは `public/404.html` からアプリへ引き渡します。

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

- FootnoteRenderer
- 日本語組版CSS
- 字下げポリシー
- 組版用フォント

同期仕様は [SYNC_EDITOR.md](SYNC_EDITOR.md) を参照してください。

投稿機能や認証機能はpreview-editorへ持ち込みません。完成原稿の受け渡しは手動コピーが仕様です。

## READMEの方針

ルートREADMEは利用者向け取扱説明書として保ちます。

以下はREADMEへ蓄積せず、適切な `docs/` 文書またはIssue / PRへ分離します。

- 開発履歴
- 作業メモ
- 一時的な不具合の記録
- CI失敗の経緯
- PR単位の変更説明
- 未整理のTODO

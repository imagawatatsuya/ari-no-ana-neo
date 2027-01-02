# 検証・リリース・復旧

## 流星垓のローカル開発

1. リポジトリで `npm ci` を実行し、`npm run dev:ryuseigai` で起動する。Codex やローカルブラウザから [流星垓の一覧](http://127.0.0.1:5190/ryuseigai) を開く。
2. [サンプルの旧URL](http://127.0.0.1:5190/read/ryuseigai-dev-sample) を開き、[流星垓の作品URL](http://127.0.0.1:5190/ryuseigai/read/ryuseigai-dev-sample) に移動して本文が読めること、感想フォームや反応数が表示されないことを確認する。
3. 移動操作の確認には [管理画面](http://127.0.0.1:5190/admin) を開き、ローカル専用パスワード `ryuseigai-local-only` でログインする。通常のサンプル作品を流星垓へ移して、一覧と直リンクを確認できる。

サーバーは `127.0.0.1:5190` で待ち受け、`.env.local` や環境変数から本番の Supabase 設定を読み込まない。試した操作は、このURLを開いたブラウザの保存領域に残る。初期状態を再現するには新しいブラウザプロファイルかシークレットウィンドウを使う。

ホスト型の ChatGPT からこのPCのローカルURLにはアクセスできない。Cloudflare の配信ヘッダーやWAF、Supabase の権限は、配信環境の応答とDBテストで確認する。

## リリース前

1. Node.js 22.12以上で `npm ci`。`npm test`、`npm run build`、`npm run test:e2e`、`npm audit --audit-level=moderate` を通す。ブラウザ未導入時は `npx playwright install chromium webkit`。
2. DBは本番相当のステージングで [移行手順](SUPABASE_MIGRATIONS.md) と適用確認SQLを実行する。本番適用前にDBバックアップと取得時刻を記録する。
3. PRのCIで Linux / Windows の検証を確認してからマージする。`deploy.yml` は同じCIを再利用し、成功した場合のみ本番へデプロイする。
   デプロイ前には公開キーを使って実際の一覧RPCを1件だけ読み取る。DNS・接続・認証・RPCのいずれかが失敗した場合もデプロイを止める。この一覧検査では作品投稿や閲覧数加算は行わない。
   続けて `scripts/check-security.mjs` から `editorial_schema_ready_v21()` を呼び、内部の `security_health()` でRLS・権限・ポリシー・トリガー等と適用履歴を検査し、基準不一致・未適用でも公開を止める。復元確認とHTTPヘッダー設定は [セキュリティ運用](SECURITY.md)を参照。
4. 公開後は対象コミットの配信成功、トップ、投稿画面の入力とプレビュー、作品URL、保護ヘッダーを確認する。通常閲覧は閲覧数を加算し得る。投稿、未採点感想、管理者の校正・競合・復元、非表示作品のアクセス拒否は隔離環境の架空作品で検証する。

## 本番配信と切り戻し

- `wrangler.jsonc` は `dist/` を静的配信する。作品URLを直接開くと `index.html` が返る。`public/_headers` で埋め込みを禁止し、`workers.dev` の検証用URLを検索対象から外す。既存の GitHub Pages 向け `404.html` は切り戻し用に保持する。
- 検証環境は、公開APIとDBの基準チェックを実行し、`npm run build` のあと `npx wrangler deploy` で公開する。CLI が表示する `workers.dev` のURLでトップ・作品URLの再読み込み・投稿・管理ログイン・保護ヘッダーを確認する。運用版と同じ Supabase に接続するので、書き込み確認は専用テスト作品に限る。
- GitHub の本番自動デプロイにはリポジトリ変数 `CLOUDFLARE_ACCOUNT_ID` と、`cloudflare-workers` 環境のシークレット `CLOUDFLARE_API_TOKEN` を使う。トークンは対象 Worker の編集に絞り、環境のデプロイ対象ブランチを `main` に設定する。リポジトリ変数 `ARI_DEPLOY_TARGET=workers` で CI の公開先が切り替わる。未設定時は GitHub Pages に公開する。
- 本番は Workers のカスタムドメイン `ari.denmei.org` で配信する。Pages へ切り戻す場合は、現在のDNSとドメイン割り当てを控え、代替先のビルド、DB互換性、独自ドメイン、証明書、保護ヘッダーを先に確認する。配信先変数の変更だけではDNSは切り替わらない。
- `Check production site` は公開トップの HTTPS 応答と Supabase の作品一覧取得を別ジョブで確認する。GitHub Actions から手動で実行でき、既定ブランチでは約30分ごとに実行される。障害通知は GitHub の Actions 通知設定に従う。

## GitHubのマージ制御

リポジトリの Settings → Rules → Rulesets で `main` を対象に、PR必須・必須ステータスチェックを設定する。最初のPRでCIを実行後、`Validate (ubuntu-latest)` と `Validate (windows-latest)` を実際のチェック一覧から選ぶ。チェック名はActions画面で確認する。ワークフローファイルだけではリポジトリのマージ制限は設定されない。

## DB移行と制約

- 新しい公開制御は **DBマイグレーション適用後** に有効になる。アプリのデプロイだけではRLSは変わらない。
- 接続元はAPIの信頼されたリバースプロキシが `X-Forwarded-For` に追加した末尾のIPを使う。自前ホスティングや追加プロキシでは、末尾が利用者IPであり外部から任意指定できないことを確認する。内部プロキシIPが末尾なら、その構成に合わせて信頼境界を変更してから適用する。
- 接続元IPのSHA-256ハッシュ・投稿種別・最終投稿時刻だけを非公開テーブルに保持する。成功した投稿時に1日超の記録を削除するため、無投稿期間は期限超の記録が残る。生のIPは保存しないが、ハッシュも接続元情報として管理する。
- 同じIP（共有回線を含む）は作品投稿・感想投稿それぞれ60秒で1件。プロキシ情報なしは認証ユーザー単位、匿名は共通バケットで制限する。ブラウザの保存領域を消してもDB制限は解除されない。
- `service_role` とSQL管理操作は頻度制限を受けない。キーをブラウザや公開リポジトリに配置しない。
- 通常作品の感想は未採点（`null`）または5段階（−2〜2）。流星垓へ移した作品は公開で読める。過去の反応は保全し、一般への感想表示、新規感想・採点、閲覧数の加算を停止する。

## 障害時

`TypeError: Failed to fetch` や `ERR_NAME_NOT_RESOLVED` の場合は、まずSupabase Dashboardのプロジェクト状態とURLのDNSを確認する。無料プロジェクトが停止中ならResumeし、DNSとAPIの復旧を待つ。再開後は本番ページを再読み込みし、「前回取得した一覧」の表示が消えて最新一覧が表示されることを確認する。接続先をダミーデータに切り替えて復旧扱いにしない。

ローカルでも、URLと公開APIキーを環境変数に設定して `node scripts/check-supabase.mjs` を実行できる。`.env.local` に設定済みなら `node --env-file=.env.local scripts/check-supabase.mjs`。キーの値をログやコミットに含めない。

1. GitHub Actionsの失敗ログと添付された `test-results` を確認する。CI失敗時はデプロイされない。
2. フロントエンドの不具合は原因コミットをrevertしたPRで戻し、CI経由で再デプロイする。古いHTMLだけを手動コピーしない。
3. DBの投稿制限に不具合がある場合、まずSQL Editorで `revoke insert on public.novels, public.comments from anon, authenticated;` を実行して投稿を停止する。SELECTの公開制御は維持したまま原因を修正し、ステージングのDBテスト後に `grant insert on public.novels, public.comments to anon, authenticated;` で再開する。停止中はアプリに投稿失敗が表示される。
4. 非表示作品を公開する旧RLSへ戻さない。破壊的なデータ復旧が必要な場合は対象・バックアップ時刻・影響範囲を確認してから別途実施する。

## 根拠資料

- [Supabase: APIの保護と接続元IP](https://supabase.com/docs/guides/api/securing-your-api)
- [Supabase: RLS](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Supabase: NXDOMAINの原因と停止プロジェクトの確認](https://supabase.com/docs/guides/troubleshooting/nxdomain-error-connecting-to-a-supabase-project)
- [Vite 7移行とNode.js要件](https://v7.vite.dev/guide/migration)

## 公開取り下げと通信障害

個人情報など緊急の申告は対象URLと状況を確認し、まず非表示にして匿名の閲覧経路から消えたことを確認します。流星垓は公開のままです。ゴミ箱は感想を含めて保管し、復元後も非表示です。保管自体に問題があれば通常の管理画面で処理せず、対象と控えの範囲、保管の必要性を確認して別途判断します。

一括操作は100件まで。通信切断時は同じタブで「再送せず操作結果を確認」を押します。記録がなくても未実行とは限りません。時間を置いて再照会し、現在の一覧も確認します。タブを閉じた場合は「操作履歴」で自分の操作を10操作ずつ確認します。一括操作は展開して対象ごとの変更前後を確認できます。旧形式の操作後は「記録なし」と表示します。履歴の時点から別の更新があり得るので自動で巻き戻しません。

## 公開版の容量を確認する

通常の保守時に SQL Editor で次の集計のみを実行し、前回からの増加分とダッシュボードの使用量を確認します。削除した版の番号は再利用しません。

```sql
select count(*) filter (where manuscript is not null) as retained,
       count(*) filter (where restricted and manuscript is not null) as restricted,
       pg_total_relation_size('private.editions') as edition_bytes,
       pg_database_size(current_database()) as database_bytes
from private.editions;
```

逼迫時も旧版の一括削除・有料化・版記録の停止を自動化しません。更新が失敗したら手元の原稿を維持し、履歴と最新本文を確認します。復元は隔離DBで行い、旧データを現在の制約に合わせて書き直しません。

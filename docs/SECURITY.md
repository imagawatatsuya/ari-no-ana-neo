# セキュリティ設定と確認

管理画面に入れない場合は[管理者IDの確認とパスワードの手動復旧](ADMIN_RECOVERY.md)を参照。公開サイトにはパスワード再設定フォームを設けない。

## 端末と公開結果の保護

校正の退避と管理者下書きは別々のIndexedDBに暗号化して保存します。公開結果が未確定の操作記録は暗号化してlocalStorageに保持します。管理者ID・操作番号や更新時刻などの識別情報は端末に残ります。共用端末での管理作業は避けてください。一般投稿は保存版ごとのUUIDを記事IDとし、応答が不明なときは通常の公開範囲にある同一内容だけを成功として扱います。保存停止中の新規入力の再送識別は画面を閉じるまでです。

## 本番DB

一般投稿の下書きは保存がオンの場合、ブラウザの IndexedDB に平文で残る。旧 localStorage の原稿は検証して移行する。移行できない旧データやダウンロードしたテキストも平文なので共用端末に注意する。管理者の「自分の原稿」は専用の解除用パスフレーズで暗号化し、端末の IndexedDB にも復旧用の暗号文を退避する。ブラウザのサイトデータの消去で端末内の原稿は失われる。校正前のバックアップは反映ごとに指定したパスフレーズで復号する。どちらも解錠中の画面や同じ権限で操作できる端末の保護は別途必要になる。

- 管理者は Auth と `admin_users` で確認する。下書きと校正のRPCは有効なセッションを確認し、所有者単位でアクセスを制限する。校正反映と復元には直近5分以内のパスワード認証を求める。
- 校正の反映は `admin_correct_novel` を使う。旧編集APIと公開済み下書きからの直接更新は拒否する。DBは暗号文を復号できないため、正しい内容を復元できるかは別途検証する。
- 作品、感想、管理者登録、Authの対応、下書き4表、校正バックアップ、スキーマ、権限、移行履歴を保全する。[復旧手順](ADMIN_RECOVERY.md)の対象範囲を確認し、保管先はリポジトリ外でアクセスを制限する。
- `scripts/verify-app-backup.mjs` は列定義等を含む所定形式の作品・感想・管理者登録を隔離DBで検証する。下書きや校正バックアップを含む全体の復旧判定には使えない。復元失敗時の例外には行データが含まれ得る。実データをCI、共有ログ、チャット、Gitに出さない。
- 旧データには現行の文字数上限を超える行があり得る。`NOT VALID` 制約も更新時には適用される。自動切り詰めや削除を行わず、対象を保全して個別に判断する。

## DB設定の変更検知

`20261022_security_attestation.sql` は、RLS、テーブルACL、ポリシー、制約、トリガーの有効状態、保護用関数の定義・ACL、privateスキーマのACLを指紋化し、非公開の基準テーブルに保存する。公開RPC `security_health()` は適用履歴と現在の指紋が一致する場合だけbooleanのtrueを返す。作品データ、管理者ID、ポリシーや指紋の内容を公開しない。

デプロイは疎通確認後に `node scripts/check-security.mjs` から `editorial_schema_ready_v16()` を呼ぶ。RPC未適用、ネットワーク障害、応答不正、基準との差異では失敗して公開を止める。公開キーだけを使い、秘密キーをフロントエンドへ渡さない。

基準は再実行で上書きしない。意図したスキーマ変更でも不一致になるため、変更内容をレビュー・検証したマイグレーションで基準を更新する。警告を消す目的で基準を削除・再作成しない。この検査はDB所有者による悪意ある改変への独立した防御ではなく、設定漏れや設定変更の検出である。

## ブラウザと配信

ViteがHTML先頭にCSPを挿入する。製品ビルドのスクリプトは同一オリジンだけ、API通信はビルド時に指定したSupabaseオリジンだけを許可する。先行表示の有効時は[専用スクリプト](FAST-HOME-PREVIEW.md)のハッシュも許可する。その他のインラインスクリプト、eval、object、外部フレーム、フォームのブラウザ直接送信は許可しない。Reactの位置指定に必要なインラインstyleは許可する。フォントは独立ファイルとして配信し、dataフォントを許可しない。

`frame-ancestors` はmetaでは機能しないため、配信側のHTTPヘッダーで設定する。既存Cloudflareゾーンの対象ホストだけにResponse Header Transform Ruleを適用する定義は `deploy/cloudflare-response-headers.json`。ヘッダーのCSPは `frame-ancestors 'none'` のみで、HTMLのCSPと同時に適用される。X-Frame-Options、nosniff、Referrer-Policy、Permissions-Policyも設定する。

Cloudflareのプロキシが無効なDNSレコードではTransform Ruleは反映されない。プロキシ化する場合は既存の証明書・SSLモード・他のルールを先に確認し、ホストを `ari.denmei.org` に限定する。TLS検証を弱めず、他ホストのルールやキャッシュ設定を変更しない。新規契約や有料プランが必要なら先に構成と料金を提示する。

Workers 静的配信のヘッダーは `public/_headers` を参照する。DNSや配信先の切り替え時は、実際の応答で埋め込み禁止、nosniff、Referrer-Policy、Permissions-Policy、HTTPSを再確認する。

同じホスト限定ルールでRUMを抑止し、プロキシ化に伴うCloudflare解析スクリプトの新規挿入を止めた。CSPのスクリプト許可先を増やさずに配信する。

流星垓の一覧と作品の応答に `X-Robots-Tag: noindex, nosnippet` を付ける。通常の検索クローラーにはこの指定を読み取れるようにし、AI向けの `robots.txt` では流星垓を除外する。Cloudflare のカスタムルール `deploy/cloudflare-ryuseigai-ai-block.json` を `denmei.org` に適用すると、`ari.denmei.org` の流星垓パスへの識別可能なAIクローラーのアクセスを拒否できる。作品は引き続き公開APIで取得可能なため、識別できないクローラーや公開APIからの取得は防げない。

公開後はHTTPSでレスポンスヘッダー、トップ・作品の直接URL、管理ログイン・投稿・フォントを確認する。CSPのインライン実行と未許可接続の遮断はChromium/WebKitのE2Eで検証する。

参考: [Supabase APIの保護](https://supabase.com/docs/guides/api/securing-your-api)、[Cloudflare Response Header Transform Rules](https://developers.cloudflare.com/rules/transform/response-header-modification/)。

## 管理操作の記録

管理者情報の直接読み取りには有効な本人のセッションを要求します。管理操作の照会は同じ管理者に限り、本文や感想を返しません。タブの sessionStorage には確認待ちの操作番号のみを管理者別に保持します。実作品をブラウザ試験のログ、トレース、スクリーンショットに含めないでください。

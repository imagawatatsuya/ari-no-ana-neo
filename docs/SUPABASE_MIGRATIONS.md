# Supabase マイグレーション

## 作業前に確認すること

対象プロジェクトを照合し、[保全範囲](SECURITY.md)に沿ってバックアップを取得します。隔離環境で復元し、既存の作品・感想・下書き・校正バックアップの照合が済んでから本番の変更に進みます。実データやSQL実行結果を共有ログに残さないでください。

## 適用順序と適用履歴

- **空の新規DB**　[基本スキーマ](../supabase_schema_v2.sql) → 一覧の1 → 5から21までを順に適用します。基本スキーマには字下げ列、作者メッセージ列、未採点対応が含まれます。基本スキーマだけの状態で公開しないでください。
- **既存DB**　基本スキーマを再実行せず、列、関数、制約と適用履歴を照合します。旧形式の1〜4は必要なものだけ適用します。5以降は `private.app_migrations` の履歴と照合し、未適用分だけを番号順に実行します。同じ日付の5と6の順序に注意してください。
- **4の再実行は禁止**　旧形式の0点を未採点に変換します。現在の0点は「普通」です。適用済みか判断できない場合は、`comments.vote` のNULL許容、一覧RPCの `vote_count` と過去の移行記録を確認します。

SQLは [supabase/migrations](../supabase/migrations) にあります。対象のSQLを一つずつ実行し、結果を確認してから次へ進みます。

1. `20260730_list_public_novels.sql`
2. `20260812_author_indent_mode.sql`
3. `20260813_author_message.sql`
4. `20260821_comment_vote_nullable.sql`
5. `20261022_public_access_hardening.sql`
6. `20261022_security_attestation.sql`
7. `20261121055457_ryuseigai_read_only.sql`
8. `20261222000000_admin_drafts.sql`
9. `20261223000000_safe_admin_mutations.sql`
10. `20261225000000_safe_corrections.sql`
11. `20261226000000_publication_lint.sql`
12. `20261227000000_require_correction_backup.sql`
13. `20261228000000_canonical_notes.sql`
14. `20261229000000_compatible_edits.sql`
15. `20261230000000_editorial_guardrails.sql`
16. `20261231000000_publishing_safety.sql`
17. `20270101000000_receipt_integrity.sql`

18. `20270102000000_managed_manuscripts.sql`
19. 20270103000000_public_editions.sql
20. 20270104000000_author_profiles.sql
21. 20270105000000_copy_guard.sql

21は下書きの複製を更新する際、行ロック中に直前の暗号化ラベルも照合します。既存の行は変更しません。適用前後の暗号化控えを --previous と --migration v20-v21 で照合し、--latest で復元を確認します。

20の前後で暗号化控えを取得し、`--previous` と `--migration v19-v20` で照合します。新列 x_handle は全件 NULL で、既存版の本文・名義を変更しません。予約名の既存作品数・版数の警告を記録し、該当時は公開前に管理者が確認してください。暗号化下書きはDB上で検索できないため公開時に名義を確認します。旧画面からの書き込みを止め、同じ保守時間内に画面を更新します。`--latest` と下記の検査を通してください。

19の直前に18の取得SQLで暗号化控えを保全。適用後は最新の取得SQLと --previous および --migration v18-v19 で照合してください。公開中の作品だけを記録開始版として登録します。

18の前に旧取得SQLでバックアップを保全します。Vaultを確認し、scripts/provision-manuscripts.sql.in の __PUBLIC_KEY__ を保管済みのバックアップ公開鍵で置換して、初回だけ18の notify 直前に挿入します。適用直後に新しい取得SQLで保存し、--previous と --migration v17-v18 で照合します。旧下書きは本文・題名・全版を隔離端末で復号、再暗号化し照合します。所有者、版、元の各暗号文の一致を条件に旧暗号文を legacy_copies に保存し、同じトランザクションで切り替えます。再取得後に --latest で復号まで検証してください。旧校正控えは個別に復元できます。旧クライアントでの書き込みを停止するため、同じ保守時間内に画面を更新します。

## 配信前の確認

8で暗号化下書き、9で管理操作、10で校正バックアップ、11で公開時の点検、12で旧更新経路の拒否を有効にします。13で旧注釈の新規公開と空の書式を拒否します。14で既存記事の校正と長文の上限判定を更新します。本文の上限は同一トランザクション内で制約からトリガーに移します。15で版番号、ゴミ箱、管理一覧の取得と操作履歴を追加します。移行前に旧版の暗号化バックアップを隔離復元してください。移行後は新しい取得用SQLで操作履歴も保存します。16は管理セッションを照合し、操作番号の再利用を拒否します。管理者本人の操作履歴を読み取る関数も追加します。17は操作後の版と状態、一括件数を保存します。旧記録の新しい列は空欄のまま維持します。10〜17で既存記事の本文は変更しません。12以降、旧画面からの更新は拒否されるため、画面も同じ保守時間内に配信します。

```sql
select version from private.app_migrations order by version;
select public.security_health() as security_ok,
       public.correction_schema_ready() as correction_ok,
       public.editorial_schema_ready_v21() as editorial_ok;
```

**15までの適用履歴と三つのtrueを確認します。** 11にも同名の準備確認関数があるため、真偽値だけで13の適用を判断できません。履歴が不足する場合や基準が一致しない場合は配信を止め、差分を調べます。基準の上書きや移行の再実行で解消しないでください。

隔離環境では架空原稿で匿名・別管理者の拒否、下書きの保存と初回公開、照応エラーの拒否、校正の競合と復元、旧経路からの更新拒否を確認します。切り戻しでは暗号文を保持し、画面とDBの互換性を確認します。[運用手順](OPERATIONS.md)も参照してください。

## 公開範囲・投稿制約（必須）

`supabase/migrations/20261022_public_access_hardening.sql` は公開範囲と投稿制約を設定する。

- 匿名・一般ユーザーは非表示作品とその感想をSELECTできず、非表示作品に投稿もできない。
- `admin_users` 登録済みの管理者は非表示作品・感想も読める。ログインしただけの一般ユーザーには管理権限を付与しない。
- 直接API投稿にも60秒制限・投稿先に応じた採点値チェック・サーバー時刻が適用される。
- 閲覧数RPCは非表示作品を更新しない。
- 作品・感想・管理者テーブルのRLSを明示的に有効化し、旧DBで欠けていた管理者の更新・削除ポリシーと閲覧数RPCも作成する。
- 旧DBに欠けている文字数制約は `NOT VALID` で追加する。既存の本文・感想は変更せず、新規投稿と更新には制約を適用する。既存データを確認後、必要に応じて `VALIDATE CONSTRAINT` を別途実行する。

適用後、`supabase/verify-hardening.sql` をSQL Editorで実行し、3テーブルのRLS有効・適用履歴・restrictiveな表示ポリシー・トリガー、匿名からの非表示件数0と非公開テーブルへの権限falseを確認する。管理者・一般ユーザーと直接APIによる確認はステージングの専用作品で行う。ローカルDBテストは新規構築・v2からの移行・本番監査で確認した旧構成からの移行でこれらを検証する。

旧DBの列型や権限の差は [旧構成のテスト用スキーマ](../tests/fixtures/legacy-production-schema.sql) で再現する。

プロキシの信頼境界、共有回線の制限、障害時の投稿停止・復旧は [運用手順](OPERATIONS.md) を参照。

## 一覧取得 RPC（必須）

ファイル: `supabase/migrations/20260730_list_public_novels.sql`

作品一覧を1クエリで取得する `list_public_novels` 関数とインデックスを追加する。未適用の場合、アプリは自動的にフォールバッククエリ（複数回の DB アクセス）を使う。

### 適用確認

SQL Editor で次を実行する:

```sql
select count(*) from public.list_public_novels(0, 1, null, false);
```

- エラーなく件数が返ることを確認する。空のDBでは0件でよい
- `Could not find the function` と出る場合は未適用

### アプリ側の挙動

| 状態 | 挙動 |
|---|---|
| RPC あり | `list_public_novels` を1回呼ぶ（高速） |
| RPC なし | novels + comments を別々に取得（フォールバック） |

フォールバックでも動作はするが、作品数が増えると一覧表示が遅くなる。

## 投稿者字下げ意図（必須）

ファイル: `supabase/migrations/20260812_author_indent_mode.sql`

`novels.author_indent_mode` 列を追加する。既存投稿は `raw`（原文どおり）として扱い、本文は変更しない。新規投稿をSupabaseモードで受け付ける前に適用する。未適用の旧DBでも投稿は互換リトライで継続できるが、`jisage` の投稿者設定は保存されず、画面に警告が出る。

```sql
select column_name, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name = 'novels'
  and column_name = 'author_indent_mode';
```

`column_default` が `'raw'::text` などになっていれば適用済み。

## 作者からのメッセージ列

ファイル: `supabase/migrations/20260813_author_message.sql`

作品ページ下部の「作者からのメッセージ」を、副題（既存の `description` 列）や作者名とは別に保存するための `novels.author_message` 列を追加する。既存作品の `description` は副題として保持し、作者名を作者メッセージへ移行しない。

新規投稿・管理画面編集をオンラインモードで使う前に、本番Supabaseプロジェクトへ適用する。
- ローカル開発（オフラインモード）では Supabase 不要

## 未採点とポイント集計（必須）

ファイル: `supabase/migrations/20260821_comment_vote_nullable.sql`

感想の「採点しない」を `vote = null` として保存し、ポイントの合計・平均・投票数から除外する。旧UIでは「採点しない」が `0` だったため、既存の `vote = 0` は null へ移行する。あわせて `list_public_novels` が `vote_count`（採点した票数）を返すように更新する。

新規の未採点感想をオンラインで受け付ける前に適用する。未適用の場合、未採点の insert は RLS / NOT NULL で失敗する。

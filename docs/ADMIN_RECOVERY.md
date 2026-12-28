# 管理者IDの確認とパスワードの手動復旧

## 本番の認証方針

Supabase Dashboard の Authentication → Sign In / Providers で照合する設定。アプリのデプロイや DB の `security_health()` では検査されないため、プロジェクト移行時にも照合する。

| 設定 | 状態 |
|---|---|
| Allow new users to sign up | オフ |
| Email → Enable magic links and email OTP | オフ |
| Email → Enable email provider、Confirm email、Secure email change | オン |
| Allow anonymous sign-ins、Allow manual linking、電話・外部プロバイダー | オフ |
| Passkeys、OAuth Server | オフ |
| パスワード復旧メール | 残す。Send Email フックによる一括停止はしない |

管理者はメールアドレスとパスワードでログインし、`public.admin_users` で権限を確認する。一般投稿は Supabase Auth の匿名ユーザーを作らずに行う。設定を戻す必要があれば、上記の変更した項目だけを個別に戻して再読込する。パスワード紛失時に登録を再開する必要はない。

**復旧メールの要求経路は残っている。** メール OTP 停止で復旧まで無効になったとは扱わない。標準メールサービスには[宛先制限](https://supabase.com/docs/guides/auth/auth-smtp)がある。公開サイトに再設定フォームはない。Site URL とリダイレクト先が適切か確認する。復旧リンクを開いたり、リンクを転送したりしない。ローカルで別のアプリが受信するおそれがある。

## 1. 管理者を特定する

Supabase の管理アカウントとサイト管理者は別。信頼できる端末から Dashboard にログインし、本番の Project Ref をデプロイ先の Supabase URL と照合する。Dashboard 自体に入れない場合は先にそのアカウントを復旧する。平時に多要素認証と予備の認証手段を用意しておく。

SQL Editor で次の読み取りだけを実行する。結果は共有・保存しない。

```sql
select a.user_id, u.email, u.email_confirmed_at
from public.admin_users a
left join auth.users u on u.id = a.user_id;
```

1件だけで、本人の確認済みメールであることを Authentication → Users と突き合わせる。0件、複数、不一致、未確認なら中止する。IDだけを忘れた場合はここで終了。ユーザーの削除・再作成、権限追加、`auth.users` の直接更新は行わない。

## 2. 紛失時だけ既存ユーザーのパスワードを更新する

運営者本人が実施する。新しい固有の長いパスワードをパスワードマネージャーで生成・保管する。Project Settings → API Keys で復旧専用の一時的な [Secret key](https://supabase.com/docs/guides/api/api-keys) を作成する。これはプロジェクト全体の強い権限を持つ。既存キーと区別できる名前を付け、終了時に必ずこのキーだけを削除する。

録画・ログ取得・クリップボード同期のない信頼できる端末で `pwsh -NoProfile` を起動する。以下を値の書き換えなしで実行し、プロンプトで入力する。秘密を SQL、コマンド行、ファイル、VITE 変数、チャットには書かない。Dashboard で確認した英数字の Project Ref と管理者 UUID を使う。

```powershell
& {
    $ErrorActionPreference = 'Stop'
    $ref = Read-Host 'Project Ref'
    if ($ref -cnotmatch '^[a-z0-9]{20}$') { throw 'Invalid project ref' }
    $uid = [guid](Read-Host 'Verified admin UUID')
    $base = "https://$ref.supabase.co"
    if ((Read-Host "Confirm $base and $uid by typing YES") -cne 'YES') { return }
    $key = (Read-Host 'Temporary secret key' -MaskInput).Trim()
    if ($key -cnotmatch '^sb_secret_[A-Za-z0-9_-]+$') { throw 'Use Copy API key on the temporary key row' }
    $request = @{
        Headers = @{ apikey = $key }
        UserAgent = "AriAdminRecovery/1.0 PowerShell/$($PSVersionTable.PSVersion)"
        MaximumRedirection = 0
        TimeoutSec = 20
    }
    $admins = Invoke-RestMethod @request -Uri "$base/rest/v1/admin_users?select=user_id"
    if (@($admins).Count -ne 1 -or $admins[0].user_id -ne $uid.ToString()) {
        throw 'Admin mismatch'
    }
    $password = Read-Host 'New password' -MaskInput
    if ($password.Length -lt 16 -or $password -cne (Read-Host 'Repeat password' -MaskInput)) {
        throw 'Check password length or confirmation'
    }
    $json = @{ password = $password } | ConvertTo-Json -Compress
    $result = Invoke-RestMethod @request -Method Put -Uri "$base/auth/v1/admin/users/$uid" -ContentType 'application/json; charset=utf-8' -Body $json
    if ($result.id -ne $uid.ToString()) { throw 'Verify result in Dashboard' }
    Write-Output 'Updated existing user'
}
```

上記は PowerShell 7.2 以降で [Auth Admin のパスワード更新](https://supabase.com/docs/reference/javascript/auth-admin-updateuserbyid)を呼ぶ。16文字はこの手順での下限。通信失敗やタイムアウト時は更新済みの可能性があるので、再実行する前に下記の確認を行う。権限エラー時も RLS やテーブル権限を緩めない。

管理者照合時の HTTP 401 はパスワード更新前の失敗。対象行の「Copy API key」で値をコピーしたか確認する。Supabase はブラウザと判定したリクエストで Secret key を拒否するため、上の手順は PowerShell の既定値（環境によっては Mozilla で始まる）を使わず、実際の管理用クライアント名を明示している。ブラウザ内で実行しない。

## 3. 後始末と確認

1. **成功・中止・失敗のいずれでも**、Dashboard で作成した一時キーを削除し、一覧から消えたことを確認する。クリップボードを消去し、専用の PowerShell を終了する。入力のマスクはプロセス内の平文を保護しない。
2. 新しいプライベートウィンドウで [管理画面](https://ari.denmei.org/admin) にメールと新パスワードで入り、管理機能が表示されることを確認する。ログアウト後に管理機能が使えないことも確認する。
3. 漏洩の疑いがある場合は既存セッションも失効させ、Auth ログと管理操作を調べる。発行済みアクセストークンは期限まで使える可能性がある。記録には作業日時・成否・キー削除確認だけを残す。

## 暗号化原稿と校正データの復旧

DB のバックアップには `draft_internal` の drafts、revisions、operations、key_checks、correction_backups を含めます。公開作品と管理者登録、Auth のユーザー ID 対応、移行履歴と権限設定も保全してください。取得物はリポジトリ外のアクセス制限された保存先に置きます。

隔離環境に復元し、件数と暗号文の一致、所有者の対応、`security_health()`、匿名アクセス拒否を確認します。専用テスト原稿で解除と履歴復元を確認してから復旧を判断してください。旧形式は作成時のパスフレーズを保管します。v18ではバックアップ秘密鍵で keyring.wrapped を復号し所有者とダイジェストを照合します。Vaultを失った場合は隔離環境で元の鍵を復元し secret_id を照合または再設定してください。新しい鍵の生成では旧原稿を復旧できません。実原稿や認証情報をログに出力しないでください。
暗号化原稿の検証用には SQL Editor で `docs/export-encrypted-drafts.sql` を実行し、結果の JSON オブジェクトをアクセス制限されたファイルに保存します。`node scripts/verify-draft-backup.mjs <ファイル>` で隔離 DB に復元し、行と参照を検証できます。 下書き4表と校正前の correction_backups が対象です。旧4表のみの出力は不完全として停止します。認証IDと作品の照合は別途必要です。

### 旧保管物を保全する場合

Windows で旧保管物が残っている場合は、PowerShell 7 でリポジトリのルートから `./scripts/preserve-backup.ps1` を実行します。暗号文は `%LOCALAPPDATA%/AriSnapshots`、鍵は `%LOCALAPPDATA%/AriRecoveryKeys` の同じ世代名に複製し、アクセス権とファイルの一致を確認します。旧ファイルは削除しません。

同じユーザーで動くソフトは両方を読み取れます。端末故障やフルアクセスからの保護には、別の信頼できる環境で復旧可能な鍵の保全と、切り離せる媒体への退避が必要です。DPAPI で保護した鍵だけを他の端末にコピーしても復号できません。

### 暗号化された全記事スナップショットの照合

Windows の元の保管ユーザーで、信頼できる作業コピーのルートから次を実行します。

~~~powershell
node --import tsx scripts/verify-protected-snapshot.mjs <DPAPI保護済み鍵ファイルのパス> <暗号文のパス>
~~~

この検証はサイト運営用の OpenPGP スナップショット専用です。作品・感想・管理者、暗号化下書き4表、校正履歴、管理者と認証IDの対応、適用履歴、セキュリティ検査結果を含めます。隔離したメモリ内DBでは旧記事を保持するために一部の文字数制約を外し、移行前後を照合します。本番の制約は変更しません。認証パスワードやセッション、外部サービスの設定を復元する機能はありません。

現行版で必要な移行履歴12件の不足、所有者の不一致、原稿の版を超える履歴は検証失敗になります。旧世代も削除せず保持してください。退会済みの管理者などにより照合できない場合も、自動修正せず原本と記録を確認します。

隔離環境に同一時点の作品・感想・管理者のJSONと暗号化下書き5表のJSONが既にある場合は、リポジトリ外に置き、次の検証も行えます。実データの平文ファイルをこの検証のために新規作成しないでください。

~~~powershell
node scripts/verify-recovery.mjs <作品等のJSON> <暗号化原稿JSON>
~~~

旧本番の列構成を使い、組み込みの移行SQLをメモリ内DBに適用します。行の欠落や重複、権限、所有者の対応を照合します。実Authやパスフレーズでの解除、取得前に欠落した行は別途確認が必要です。開発時は架空データだけの `node --import tsx --test tests.rehearsal.test.mjs` を使います。

### 別の端末に復旧鍵を隔離する準備

保管先が用意できるまでは旧鍵と全世代を残します。同じPC上のフォルダー分けだけでは、フルアクセス権限のあるプログラムから保護できません。以下は新しい世代用です。旧鍵で保存した世代には引き続き旧鍵が必要です。

1. 信頼できる環境で依存関係を準備し、`node scripts/build-recovery-kit.mjs <リポジトリ外の空フォルダー>` を実行します。出力した `ari-recovery.html` の出所と一致を確認し、信頼できる別端末でネット接続・同期を切って開きます。
2. 専用の長いパスフレーズを2回入力し「鍵を作って復号を試す」を押します。秘密鍵とパスフレーズは別々に保管します。保存した秘密鍵で確認し、指紋を照合します。開発PCへ戻すのは取得用SQLだけです。秘密鍵をチャットやSQL Editorに貼らないでください。
3. SQL内の公開鍵と指紋を照合し、対象プロジェクトのSQL Editorで実行します。`encrypted_backup` 一列だけであることを確認し、JSONでコピーします。`$generation` に世代フォルダーの絶対パスを設定し、以下のPowerShellでアクセス制限済みの空の世代フォルダーに保存します。ファイルは上書きしません。

~~~powershell
$rows = @(Get-Clipboard -Raw | ConvertFrom-Json)
if ($rows.Count -ne 1 -or !$rows[0].encrypted_backup) { throw '取得結果を確認してください' }
$bytes = [Convert]::FromBase64String($rows[0].encrypted_backup)
$out = [IO.File]::Open((Join-Path $generation 'snapshot.pgp'), 'CreateNew', 'Write')
try { $out.Write($bytes, 0, $bytes.Length) } finally { $out.Dispose() }
Set-Clipboard -Value ''
~~~

4. 取得後は `node scripts/snapshot-inventory.mjs $generation --register` で台帳を一度だけ作り、台帳の控えを別媒体で保護します。以後は同じコマンドから `--register` を外して欠落・変更を調べます。台帳まで差し替えられる環境では控えとの比較が必要です。
5. 隔離先で秘密鍵と暗号文を選び、復号と件数を確認します。信頼できる隔離環境で上記の復元試験も行います。新鍵の場合は鍵ファイルに秘密鍵のascを指定し、暗号文のパスの直後に `--portable` を付け、パスフレーズを安全な入力元から標準入力に渡します。コマンド引数には書きません。復号だけでは復元試験は完了しません。

移行前・復元確認済みの世代を保全し、日次7世代、週次4世代、月次6世代を目安に別媒体にも保管します。自動削除は行いません。件数の急減、欠落、指紋の違い、照合失敗時には移行を止め、旧世代を保全して原因を調べます。画面を旧版に戻す場合もDB・鍵・暗号文は保持し、実データを上書きしないでください。

## 復旧確認の読み方

1. 世代フォルダーと別媒体の控えが揃っているか確認します。
2. 暗号文を登録済み台帳と照合します。
3. 隔離端末で復号します。第2形式では取得時刻、世代ID、全体のハッシュ、各表の件数も暗号文の内側で照合します。旧形式は旧鍵で読めますが、世代確認は未完了です。
4. 上記の検証コマンドで隔離DBへ復元し、列と各行を照合します。同じ鍵で検証済みの前回分がある場合は末尾に `--previous <前回の暗号文のパス>` を追加します。`comparison:false` は前回比較をしていないことを表します。
5. 所有者、履歴、権限まで確認します。通常は保管時の履歴（v14〜v17）を検証します。現行版の確認には `--latest` を付けます。移行直後には `--previous <移行直前の暗号文> --migration v15-v16` のように予定した移行を指定します。対応する移行は `v14-v15`、`v15-v16`、`v16-v17` です。同じ版同士や予定外の履歴は不合格です。保管時の履歴検査と、最新スキーマ上での隔離復元を両方行います。閲覧数と移行履歴の追加を除き、追加・消失・変更を検出したら停止します。`differences` は表ごとの集計です。通常の世代比較でも変更は自動承認しません。正当な校正や下書き更新かを操作履歴と照合してください。`decreases` に表名が出た場合は、正当な削除か欠落かを確認するまで新旧両方を保全します。旧形式、件数減少、履歴不整合は成功扱いにしません。
6. 実環境の認証、セッション、外部設定、復旧後の操作は別途確認します。`liveRecovery:false` は実環境での復旧が未確認という意味です。検証コマンドは実環境に書き込みません。

内部ハッシュは作成者の証明には使えません。台帳と前回の控えを独立して保管してください。鍵の隔離が済むまでは旧鍵と旧世代を移動・削除しないでください。

# ドキュメント一覧

`docs/` は開発・保守・運用のための恒久的な資料を置く場所です。

一般利用者向けの説明はルート [README.md](../README.md) を参照してください。

## 開発を始める

- [原稿の組版](MANUSCRIPT_FORMAT.md)
  新しい書式と既存原稿の互換性。

- [DEVELOPMENT.md](DEVELOPMENT.md)  
  ローカル環境、Supabase初期設定、テスト、ルーティング、デプロイ概要。

## 運用

- [OPERATIONS.md](OPERATIONS.md)  
  本番デプロイ、必須チェック、Cloudflare Workers / GitHub Pages、障害時の切り戻し。

- [SUPABASE_MIGRATIONS.md](SUPABASE_MIGRATIONS.md)  
  Supabase DBのmigration適用手順。

## セキュリティ

- [ADMIN_RECOVERY.md](ADMIN_RECOVERY.md)
  本番の認証経路、管理者IDの確認、パスワードの手動復旧。

- [SECURITY.md](SECURITY.md)  
  認証、RLS、管理機能、公開データの扱いなどのセキュリティ方針。

## 表示・組版

- [INDENTATION_SPEC.md](INDENTATION_SPEC.md)  
  投稿者の字下げ指定、読者表示設定、手動空白の扱い。

- [FAST-HOME-PREVIEW.md](FAST-HOME-PREVIEW.md)  
  公開トップを先行表示する仕組みと無効化方法。

- [SYNC_EDITOR.md](SYNC_EDITOR.md)  
  `ari-preview-editor` と共有するレンダラー・CSS・字下げポリシーの同期仕様。

- [MARGIN_NOTE_PLAN.md](MARGIN_NOTE_PLAN.md)  
  傍注機能のPC組版、スマホの行間表示、脚注との役割分担、preview-editor連携、受入基準。

## ルートにある補足資料

- [../ezdog-typography.md](../ezdog-typography.md)  
  日本語組版CSSの背景・ノウハウ。

## 文書の置き場所

### READMEに書く

- このソフトが何か
- 利用者が何をできるか
- 基本操作
- 利用時の注意
- 詳細文書への入口

### docsに書く

- 恒久的な技術仕様
- 開発環境
- 運用手順
- セキュリティ方針
- DB migration
- 他リポジトリとの連携仕様

### README / docsに残さない

次のような履歴情報はIssue、PR、Git履歴で管理します。

- 今回の改修内容
- 作業途中の判断メモ
- 一時的な障害調査
- 解決済みCIエラーの経緯
- 日付付きの作業記録
- 雑多な将来TODO

READMEとdocsは「現在どう使うか」「現在どう保守するか」を読むための資料として維持します。

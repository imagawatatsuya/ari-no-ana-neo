# エディタ同期（ari-no-ana-neo → ari-preview-editor）

本番リポジトリ [ari-no-ana-neo](https://github.com/imagawatatsuya/ari-no-ana-neo) を**表示ロジックの正本**とし、執筆用ツール [ari-preview-editor](https://github.com/imagawatatsuya/ari-preview-editor) が必要なファイルを取得する。

`ari-preview-editor` は執筆中の本文を左右分割で確認する専用ツールで、ブラウザ下書き保存、文字数・原稿用紙換算、本番相当プレビューを提供する。Supabaseへの投稿、認証、DB更新は行わない。投稿payloadの正本は本リポジトリの `components/PostForm.tsx` とする。

## 同期方式

同期は **preview-editor 側からの pull** で行う。

- workflow: `ari-preview-editor/.github/workflows/sync-from-neo.yml`
- 定期実行: 毎時17分
- 手動実行: workflow_dispatch
- 認証: preview-editor 自身の `GITHUB_TOKEN` のみ
- `PREVIEW_EDITOR_SYNC_TOKEN` などのクロスリポジトリPATは不要

これによりPATの期限切れで同期が停止する問題をなくす。

## 同期されるファイル

| 本番（正） | 執筆ツール |
|---|---|
| `components/FootnoteRenderer.tsx` | `components/FootnoteRenderer.tsx` |
| `styles/footnote-renderer.css` | `styles/footnote-renderer.css` |
| `shared/editorIndentation.ts` | `lib/editorIndentation.ts` |
| `lib/manuscriptLint.ts` | `lib/manuscriptLint.ts` |
| `lib/noteCorrection.ts` | `lib/noteCorrection.ts` |
| `lib/formatLint.ts` | `lib/formatLint.ts` |
| `assets/fonts/*.woff2` | `assets/fonts/*.woff2` |
| `public/licenses/OFL-Noto-Serif-JP.txt` | `public/licenses/OFL-Noto-Serif-JP.txt` |

同期されないものは preview-editor 独自領域として管理する。

- `app/page.tsx`（左右分割UI・自動保存・執筆支援）
- `lib/editorText.ts` の文字数・原稿用紙換算
- Next.js / Tailwind / Pages設定

## 日常の運用

```text
ari-no-ana-neo でレンダラー・組版CSS・字下げ規則を変更
  ↓
main にマージ
  ↓
ari-preview-editor が定期取得
  ↓
差分があれば bot commit
  ↓
preview-editor の Pages デプロイ
```

緊急に反映したい場合は preview-editor の Actions から **Sync editor assets from ari-no-ana-neo** を手動実行する。

## 字下げ

本番の `services/jisageAdapter.ts` は `shared/editorIndentation.ts` を再公開するだけにし、実装本体を同期可能な共有ファイルに置く。preview-editor も同じファイルと同じ固定版 `jisage-core` を使うため、字下げ結果を一致させる。

## 注意

preview-editor 側の同期対象ファイルを直接編集しても、次回同期で本番側の内容に戻る。修正は原則として `ari-no-ana-neo` 側で行う。

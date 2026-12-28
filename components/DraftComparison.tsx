import type { DraftFields } from '../lib/adminDraftCrypto';

export function Comparison({ local, server, base }: { base?:DraftFields; local: DraftFields; server?: DraftFields }) {
  return <div className="draft-compare">{[local, server, base].map((draft, index) => draft && <div key={index}>
    <strong>{index===2 ? '編集元の保存版' : index ? 'サーバーの原稿' : '手元の原稿'}</strong>
    <pre>{[draft.title, draft.description, draft.author, draft.authorMessage, draft.authorIndentMode, draft.body].join('\n')}</pre>
  </div>)}</div>;
}

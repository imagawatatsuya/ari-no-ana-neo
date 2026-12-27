import type { LocalDraft, PostDraft } from './draftStorage';

const keys = ['title','description','authorMessage','name','body'] as const;
const record = (x: unknown): x is Record<string,unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Never repair in place. Extract only known textual fields, without trimming or linting.
export function classifyDrafts(rows: unknown[]) {
  const items: LocalDraft[] = [];
  const damaged: (PostDraft | null)[] = [];
  for (const row of rows) {
    if (!record(row) || !record(row.fields)) { damaged.push(null); continue; }
    const f = row.fields;
    const mode = f.authorIndentMode;
    const known = mode === 'raw' || mode === 'jisage' || mode === 'none';
    const fields = Object.fromEntries(keys.map(k => [k,typeof f[k] === 'string' ? f[k] : ''])) as PostDraft;
    fields.authorIndentMode = known ? mode : 'none';
    if (known && keys.every(k => typeof f[k] === 'string') && Object.keys(f).length === 6 &&
        (Object.prototype.hasOwnProperty.call(row,"sending") ? typeof row.sending === "string" && uuid.test(row.sending) && Object.keys(row).length === 5 : Object.keys(row).length === 4) && typeof row.id === 'string' &&
        (row.id==='single' || uuid.test(row.id) || /^legacy-[a-f0-9]{64}$/.test(row.id)) &&
        typeof row.version === 'string' && uuid.test(row.version) &&
        typeof row.updated === 'number' && Number.isSafeInteger(row.updated) &&
        row.updated > 0 && row.updated <= 8640000000000000) {
      items.push({id:row.id,version:row.version,updated:row.updated,...(typeof row.sending==="string" ? {sending:row.sending}:{}),fields});
    } else damaged.push(keys.some(k => fields[k]) ? fields : null);
  }
  return {items:items.sort((a,b)=>b.updated-a.updated),damaged};
}

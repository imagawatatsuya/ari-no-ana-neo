import { noteFields, noteReferences } from '../components/FootnoteRenderer';

export type NoteDiagnostic = {
  rule: string;
  kind: '脚注' | '傍注';
  message: string;
  start: number;
  end: number;
  target: string;
  name: string;
  definition?: { start: number; end: number };
};

// Offsets use the original textarea value. No manuscript text leaves the caller.
export function lintNotes(source: string): NoteDiagnostic[] {
  const fields = noteFields(source);
  const refs = noteReferences(source.slice(0, fields[0]?.start ?? source.length));
  const issues: NoteDiagnostic[] = [];
  const used = new Set<string>();
  const firstFields = new Map<string, typeof fields[number]>();
  for (const field of fields) if (!firstFields.has(field.key)) firstFields.set(field.key, field);
  for (const ref of refs) {
    const field = firstFields.get(ref.key);
    const kind: NoteDiagnostic['kind'] = ref.key.startsWith('@') ? '傍注' : '脚注';
    const name = ref.key.slice(1);
    used.add(ref.key);
    const common = { kind, target: ref.hasTarget ? ref.label : '', name,
      start: ref.start, end: ref.end, definition: field };
    if (!ref.hasTarget) issues.push({ ...common, rule: 'NOTE_TARGET', message: '本文の対象語を確認してください。' });
    else if (ref.label !== name) issues.push({ ...common, rule: 'NOTE_MATCH', message: '本文の対象語と説明欄名が一致しません。' });
    if (!field) issues.push({ ...common, rule: 'NOTE_MISSING', message: '対応する説明欄がありません。' });
  }
  fields.forEach((field, i) => {
    const kind: NoteDiagnostic['kind'] = field.key.startsWith('@') ? '傍注' : '脚注';
    const name = field.key.slice(1);
    const common = { kind, name, target: '', start: field.start, end: field.end, definition: field };
    if (firstFields.get(field.key) !== field)
      issues.push({ ...common, rule: 'NOTE_DUPLICATE', message: '説明欄が重複しています。' });
    if (!source.slice(field.end, fields[i + 1]?.start ?? source.length).trim())
      issues.push({ ...common, rule: 'NOTE_EMPTY', message: '説明文が空です。' });
    if (!used.has(field.key))
      issues.push({ ...common, rule: 'NOTE_UNUSED', message: '本文から参照されていません。' });
  });
  return issues;
}

// Compare reference multiplicities without relying on offsets, which move
// when prose is inserted or paragraphs are reordered.
export function changedNoteReferences(before: string, after: string): string[] {
  const counts = (source: string) => {
    const fields = noteFields(source);
    const result = new Map<string, number>();
    for (const ref of noteReferences(source.slice(0, fields[0]?.start ?? source.length))) {
      const key = JSON.stringify([ref.key, ref.label]);
      result.set(key, (result.get(key) ?? 0) + 1);
    }
    return result;
  };
  const old = counts(before), next = counts(after);
  return [...old.keys()].filter(key => (next.get(key) ?? 0) < old.get(key)!);
}

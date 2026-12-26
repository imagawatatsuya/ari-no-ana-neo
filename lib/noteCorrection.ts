import { noteFields, noteReferences } from '../components/FootnoteRenderer';
import { lintNotes } from './manuscriptLint';

export type Correction = { start: number; end: number; replacement: string };

// Produce a proposal only. The caller must show the diff before applying it.
export function proposeNoteCorrection(source: string, start: number): Correction[] | null {
  const fields = noteFields(source);
  const refs = noteReferences(source.slice(0, fields[0]?.start ?? source.length));
  const ref = refs.find(r => r.start === start);
  if (!ref?.hasTarget || !ref.label || /[\[\]［］\r\n]/u.test(ref.label)) return null;
  const matches = fields.filter(f => f.key === ref.key);
  const key = ref.key[0] + ref.label;
  if (matches.length !== 1 || (key !== ref.key && fields.some(f => f.key === key))) return null;
  const related = refs.filter(r => r.key === ref.key);
  if (related.some(r => !r.hasTarget || r.label !== ref.label)) return null;
  const edits: Correction[] = [];
  for (const r of related) {
    const original = source.slice(r.start, r.end);
    const marker = original.match(/[\[［][@＠^＾][^\[\]［］\r\n]*[\]］]$/u);
    if (marker) {
      if (marker[0].length > 3) edits.push({ start: r.end - marker[0].length, end: r.end, replacement: '[' + key[0] + ']' });
    } else if (/^[\[［]~/u.test(original) && key === ref.key && !/[｜|《》]/u.test(original.slice(original.indexOf('|')+1))) {
      edits.push({ start: r.start, end: r.end, replacement: '｜' + ref.label + '[@]' });
    } else return null;
  }
  if (key !== ref.key || source[matches[0].start + 1] === '~')
    edits.push({ start: matches[0].start, end: matches[0].end, replacement: '[' + key + ']: ' });
  return edits.length ? edits : null;
}

export function applyCorrections(source: string, edits: Correction[]): string {
  let result = source, boundary = source.length;
  for (const edit of [...edits].sort((a,b) => b.start-a.start)) {
    if (edit.start < 0 || edit.end > boundary || edit.end < edit.start) throw new Error('invalid_edit');
    result = result.slice(0,edit.start) + edit.replacement + result.slice(edit.end);
    boundary = edit.start;
  }
  return result;
}

export function correctionPreview(source: string, start: number) {
  const edits = proposeNoteCorrection(source, start);
  if (!edits) return null;
  const after = applyCorrections(source, edits);
  const signature = (i: ReturnType<typeof lintNotes>[number]) => JSON.stringify([i.rule, i.kind, i.target, i.name]);
  const remaining = new Map<string, number>();
  for (const i of lintNotes(source)) remaining.set(signature(i), (remaining.get(signature(i)) ?? 0) + 1);
  for (const i of lintNotes(after)) {
    const key = signature(i), count = remaining.get(key) ?? 0;
    if (!count) return null;
    remaining.set(key, count - 1);
  }
  return { edits, after };
}

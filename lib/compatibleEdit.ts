import { lintNotes } from './manuscriptLint';
import { lintFormat } from './formatLint';

export function bodyLimit(original: string) {
  return original.length <= 100000 ? 100000 : Math.max(100000, Array.from(original).length);
}

function structure(source: string) {
  const text = source.replace(/\r\n?/g, '\n');
  const start = text.search(/^[\[［][@＠^＾~][^\[\]［］\r\n]*[\]］][:：]/mu);
  const body = start < 0 ? text : text.slice(0,start);
  return JSON.stringify([start < 0 ? '' : text.slice(start), body.match(/(?:[｜|][^｜|《》\[\]［］\r\n]+(?:《[^｜|《》\r\n]+》)?|[\[［](?![@＠^＾~])[^\[\]［］\r\n]*[\]］]|[^｜|《》\[\]［］\r\n、。！？　 \t]{1,24})?[\[［][@＠^＾~][^\[\]［］\r\n]*[\]］]|[\[［][@＠^＾~][^\[\]［］\r\n]*|［＃[^］\r\n]*］?/gu)]);
}

// Preserve marker order and whether the gaps contain text (including citation adjacency).
const markup = (text: string) => JSON.stringify(text.split(/(［＃[^］\r\n]{1,24}］)/gu)
  .map((part,i) => i % 2 ? part : !!part.trim()));
const validNotes = (text: string) => !lintNotes(text).some(i => i.severity === 'エラー');

// Only for existing editorial changes. New publications always use publicationErrors.
export function compatibleEdit(before: string, after: string) {
  if (!after.trim() || (after.length > 100000 && Array.from(after).length > bodyLimit(before))) return false;
  if (before === after) return true;
  if (lintFormat(after).length && (!lintFormat(before).length || markup(before) !== markup(after))) return false;
  return validNotes(after) || (!validNotes(before) && structure(before) === structure(after));
}

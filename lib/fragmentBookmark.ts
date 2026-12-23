import { annotationSummary, FORMAT_HEADER } from '../components/FootnoteRenderer';
import type { TextFragment } from './textFragmenterV1';

export const normalizeFragmentText = (text: string): string =>
  annotationSummary(FORMAT_HEADER + '\n' + text).replace(/\s/gu, '');

// Search the entire reading sequence, including matches crossing a boundary.
// Repeated passages must never silently move a reader to a different location.
export function findBookmarkFragment(fragments: TextFragment[], excerpt: string): number | null {
  const needle = normalizeFragmentText(excerpt);
  if (!needle) return null;
  const pieces = fragments.filter(p => p.type === 'fragment').map(p => normalizeFragmentText(p.text));
  const whole = pieces.join('');
  const position = whole.indexOf(needle);
  if (position < 0 || whole.indexOf(needle, position + 1) >= 0) return null;
  let offset = 0;
  for (let i = 0; i < pieces.length; i++) {
    offset += pieces[i].length;
    if (position < offset) return i + 1;
  }
  return null;
}

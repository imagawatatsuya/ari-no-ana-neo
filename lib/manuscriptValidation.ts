import { lintNotes } from './manuscriptLint';
import { lintFormat } from './formatLint';

// Publication checks never modify the manuscript. Drafts may retain errors.
export function publicationErrors(body: string) {
  return [...lintNotes(body), ...lintFormat(body)].filter(issue => issue.severity === 'エラー')
    .sort((a, b) => a.start - b.start);
}

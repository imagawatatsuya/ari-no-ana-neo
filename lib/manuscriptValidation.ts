import { manuscriptIssues } from './manuscriptLint';

export function publicationErrors(body: string) {
  return manuscriptIssues(body).filter(issue => issue.severity === 'エラー');
}

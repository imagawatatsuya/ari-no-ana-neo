import { manuscriptIssues } from './manuscriptLint';
import { correctionPreview } from './noteCorrection';

export function auditArticle(body: string) {
  const issues = manuscriptIssues(body);
  const errors = issues.filter(i => i.severity === 'エラー');
  const legacy = issues.find(i => i.rule === 'NOTE_LEGACY');
  const category = !issues.length ? 'A 正常'
    : issues.some(i => ['NOTE_RANGE','NOTE_BRACKET','NOTE_DUPLICATE','NOTE_NAME','FORMAT_PAIR'].includes(i.rule)) ? 'D 構造確認'
    : legacy && issues.every(i => i.rule === 'NOTE_LEGACY' || i.rule === 'NOTE_LEGACY_FIELD')
      && correctionPreview(body, legacy.start) ? 'B 移行候補' : 'C 要確認';
  return { category, count: issues.length, errors: errors.length,
    kinds: [...new Set(issues.map(i => i.kind))], first: issues[0]?.message };
}

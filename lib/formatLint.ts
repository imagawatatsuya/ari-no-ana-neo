import { formatHeaderLength, formatKinds, type FormatKind } from '../components/FootnoteRenderer';
import type { NoteDiagnostic } from './manuscriptLint';

export function lintFormat(source: string): NoteDiagnostic[] {
  const header = formatHeaderLength(source);
  if (!header) return [];
  const issues: NoteDiagnostic[] = [];
  const stack: { kind: FormatKind; start: number; end: number }[] = [];
  const warn = (start: number, end: number, message: string) =>
    issues.push({ rule: 'FORMAT_PAIR', severity: 'エラー', kind: '書式', target: '', name: '', start, end, message });
  for (const match of source.slice(header).matchAll(/［＃([^］\r\n]{1,24})］/gu)) {
    const raw = match[1], closing = raw.endsWith('終わり');
    const kind = (closing ? raw.slice(0,-3) : raw) as FormatKind;
    if (!(formatKinds as readonly string[]).includes(kind)) continue;
    const start = header + match.index!, end = start + match[0].length;
    if (!closing) {
      if (stack.length >= 8) warn(start,end,'書式の入れ子が深すぎます。');
      else stack.push({kind,start,end});
    } else if (stack[stack.length - 1]?.kind !== kind) warn(start,end,'書式の終了記号が対応していません。');
    else {
      const open = stack.pop()!;
      if (!source.slice(open.end,start).trim()) warn(open.start,end,'書式の内容が空です。');
      if (kind === 'ari:出典' && !source.slice(0,open.start).trimEnd().endsWith('［＃ari:引用終わり］'))
        warn(open.start,end,'出典と直前の引用の対応を確認してください。');
    }
  }
  for (const open of stack) warn(open.start,open.end,'書式の終了記号がありません。');
  return issues;
}

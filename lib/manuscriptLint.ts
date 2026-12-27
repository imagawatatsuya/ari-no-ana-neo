import { lintFormat } from './formatLint';
import { manuscriptLists, noteFields, noteReferences } from '../components/FootnoteRenderer';

export type NoteDiagnostic = {
  rule: string;
  severity: 'エラー' | '要確認' | '警告';
  kind: '脚注' | '傍注' | '書式';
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
  const body = source.slice(0, fields[0]?.start ?? source.length);
  const refs = noteReferences(body, true);
  const issues: NoteDiagnostic[] = [];
  const used = new Set<string>();
  const firstFields = new Map<string, typeof fields[number]>();
  for (const field of fields) if (!firstFields.has(field.key)) firstFields.set(field.key, field);
  for (const ref of refs) {
    const field = firstFields.get(ref.key);
    const kind: NoteDiagnostic['kind'] = ref.key.startsWith('@') ? '傍注' : '脚注';
    const name = ref.key.slice(1);
    if (!name) {
      issues.push({ kind, name, target: '', start: ref.start, end: ref.end,
        severity: 'エラー', rule: 'NOTE_RANGE', message: '対象語の範囲やルビの記法を確認してください。' });
      continue;
    }
    used.add(ref.key);
    const common = { kind, target: ref.hasTarget ? ref.label : '', name,
      start: ref.start, end: ref.end, definition: field };
    if (!ref.hasTarget) issues.push({ ...common, severity: 'エラー', rule: 'NOTE_TARGET', message: '本文で対象語を選び、注釈を付け直してください。' });
    else if (ref.label !== name) issues.push({ ...common, severity: 'エラー', rule: 'NOTE_MATCH', message: '本文の対象語と説明欄名が一致しません。' });
    else if (!/[\[［][@＠^＾][\]］]$/u.test(body.slice(ref.start, ref.end)))
      issues.push({ ...common, severity: 'エラー', rule: 'NOTE_LEGACY', message: '旧記法です。本文の対象語から見出しを決める記法に移行してください。' });
    if (!field) issues.push({ ...common, severity: 'エラー', rule: 'NOTE_MISSING', message: '対応する説明欄がありません。' });
  }
  fields.forEach((field, i) => {
    const kind: NoteDiagnostic['kind'] = field.key.startsWith('@') ? '傍注' : '脚注';
    const name = field.key.slice(1);
    const common = { kind, name, target: '', start: field.start, end: field.end, definition: field };
    if (!name) {
      issues.push({ ...common, severity: 'エラー', rule: 'NOTE_NAME', message: '説明欄の名前が空です。' });
      return;
    }
    if (source[field.start + 1] === '~')
      issues.push({ ...common, severity: 'エラー', rule: 'NOTE_LEGACY_FIELD', message: '傍注の説明欄を [@対象語]: に変更してください。' });
    if (firstFields.get(field.key) !== field)
      issues.push({ ...common, severity: 'エラー', rule: 'NOTE_DUPLICATE', message: '説明欄が重複しています。' });
    if (!source.slice(field.end, fields[i + 1]?.start ?? source.length).trim())
      issues.push({ ...common, severity: 'エラー', rule: 'NOTE_EMPTY', message: '説明文が空です。' });
    if (!used.has(field.key))
      issues.push({ ...common, severity: '警告', rule: 'NOTE_UNUSED', message: '本文から参照されていません。' });
  });
  for (const match of body.matchAll(/[\[［]~[^\[\]［］\r\n]*[\]］]/gu)) {
    if (!/^[\[［]~[^\s\]|:］]+(?:\|[^\]\n］]+)?[\]］]$/u.test(match[0]))
      issues.push({ kind: '傍注', name: '', target: '', start: match.index!, end: match.index! + match[0].length,
        severity: 'エラー', rule: 'NOTE_RANGE', message: '旧傍注の対象語を確認してください。' });
  }
  // The renderer skips incomplete markers. Keep literal brackets outside note syntax.
  for (const match of body.matchAll(/[\[［]([@＠^＾~])[^\[\]［］\r\n]*(?=$|[\r\n\[［])/gu)) {
    issues.push({ kind: /[\^＾]/u.test(match[1]) ? '脚注' : '傍注', name: '', target: '',
      start: match.index!, end: match.index! + match[0].length,
      severity: 'エラー', rule: 'NOTE_BRACKET', message: '注釈の閉じ括弧を確認してください。' });
  }
  return issues.sort((a, b) => a.start - b.start);
}

function relationships(source: string) {
  const fields = noteFields(source);
  const body = source.slice(0, fields[0]?.start ?? source.length);
  const refs = noteReferences(body);
  const counts = new Map<string, number>();
  const names = new Map<string, string>();
  const definitions = new Map<string, string>();
  const owners = new Map<string, string>();
  fields.forEach((f, i) => {
    const explanation = source.slice(f.end, fields[i+1]?.start).trim();
    if (!explanation) return;
    definitions.set(f.key, explanation);
    owners.set(explanation, owners.has(explanation) ? '' : f.key);
  });
  for (const r of refs) {
    const id = JSON.stringify([r.key, r.label, r.hasTarget]);
    names.set(id, (r.key[0] === '^' ? '脚注' : '傍注') + '「' + r.key.slice(1) + '」');
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return { counts, names, definitions, owners, refs, body };
}

export function changedNoteReferences(before: string, after: string): string[] {
  if (!before || before === after) return [];
  const old = relationships(before), next = relationships(after);
  const changes = new Set<string>();
  for (const [id, count] of old.counts) {
    const now = next.counts.get(id) ?? 0;
    if (now !== count) changes.add(old.names.get(id) + 'の参照 ' + count + '件 → ' + now + '件');
  }
  for (const [key, text] of old.definitions) {
    const owner = next.owners.get(text);
    if (!next.definitions.has(key)) changes.add('説明欄「' + key.slice(1) + '」の削除または改名');
    else if (owner && owner !== key && next.definitions.get(key) !== text)
      changes.add('説明文の移動「' + key.slice(1) + '」→「' + owner.slice(1) + '」');
  }
  // Equal counts can conceal swaps. Ignore whole paragraphs moved intact,
  // but flag an ambiguous change of order even when the prose also changed.
  if (!changes.size && old.refs.length === next.refs.length &&
      old.refs.some((ref, i) => ref.key !== next.refs[i].key)) {
    const lines = new Map<string, number>();
    for (const line of next.body.split(/\r?\n/)) lines.set(line, (lines.get(line) ?? 0) + 1);
    for (const line of old.body.split(/\r?\n/)) {
      if (!/[\[［][@＠^＾~]/u.test(line)) continue;
      const remaining = lines.get(line) ?? 0;
      if (!remaining) {
        changes.add('注釈の順序が変わりました。本文と説明の対応を確認してください。');
        break;
      }
      lines.set(line, remaining - 1);
    }
  }
  return [...changes];
}

// Publication checks never modify the manuscript. Drafts may retain errors.
export function manuscriptIssues(body: string) {
  const issues = [...lintNotes(body), ...lintFormat(body)];
  for (const run of manuscriptLists(body.slice(0, noteFields(body)[0]?.start ?? body.length))) {
    if (run.warning) issues.push({ kind: '書式', name: '', target: '', severity: '警告', rule: 'LIST_SEQUENCE',
      start: run.start, end: run.end, message: run.warning + ' この範囲は通常の本文として表示します。' });
  }
  const chars = body.length > 100000 ? Array.from(body) : [];
  if (chars.length > 100000) {
    issues.push({ kind: '書式', name: '', target: '', severity: 'エラー', rule: 'BODY_LENGTH',
      start: chars.slice(0,100000).join('').length, end: body.length,
      message: '本文が10万文字を超えています。原文は保持されています。' });
  }
  return issues.sort((a,b) => a.start - b.start);
}

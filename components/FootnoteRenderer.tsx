/**
 * 脚注・本文レンダラー（正: ari-no-ana-neo）
 * ari-preview-editor へは GitHub Actions で自動同期
 */
import React, { useMemo, useState, useRef, useEffect, useCallback, Fragment } from 'react';
import { createPortal } from 'react-dom';

// Standalone previews default to visible. A host can suspend body-level portals.
export const ViewMasked = React.createContext(false);
// The original manuscript remains the storage format. Only the exact first
// line opts into these annotations.
export const FORMAT_HEADER = '［＃ari:組版V1］';
export const formatKinds = ['大見出し', '中見出し', '小見出し', '傍点', '丸傍点', '白丸傍点', '太字', '取消線',
  'ari:引用', 'ari:書簡', 'ari:作中資料', 'ari:出典'] as const;
export type FormatKind = typeof formatKinds[number];
export type FormatSpan = { kind: FormatKind; start: number; bodyStart: number; bodyEnd: number; end: number; children: FormatSpan[] };
export const isBlockKind = (kind: FormatKind) => kind.includes('見出し') || kind.startsWith('ari:');
export const formatOpening = (kind: FormatKind) => '［＃' + kind + '］';
export const formatClosing = (kind: FormatKind) => '［＃' + kind + '終わり］';
export function formatHeaderLength(text: string): number {
  const match = text.match(/^(?:\uFEFF)?［＃ari:組版V1］(?:\r\n|\n|\r|$)/u);
  return match?.[0].length ?? 0;
}

// Only balanced, properly nested pairs are interpreted. Unmatched markers
// remain ordinary text. Limit nesting to keep parsing and rendering bounded.
export function formatSpans(text: string): FormatSpan[] {
  const header = formatHeaderLength(text);
  if (!header) return [];
  const stack: FormatSpan[] = [];
  const roots: FormatSpan[] = [];
  const pattern = /［＃([^］\r\n]{1,24})］/gu;
  pattern.lastIndex = header;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const raw = match[1];
    const closing = raw.endsWith('終わり');
    const kind = (closing ? raw.slice(0, -3) : raw) as FormatKind;
    if (!(formatKinds as readonly string[]).includes(kind)) continue;
    if (!closing) {
      if (stack.length >= 8) continue;
      stack.push({ kind, start: match.index, bodyStart: pattern.lastIndex, bodyEnd: 0, end: 0, children: [] });
    } else if (stack[stack.length - 1]?.kind === kind) {
      const span = stack.pop()!;
      span.bodyEnd = match.index;
      span.end = pattern.lastIndex;
      (stack[stack.length - 1]?.children ?? roots).push(span);
    }
  }
  // A completed child of an unclosed parent must stay literal as well.
  return roots;
}

export function formatHiddenRanges(text: string): [number, number][] {
  const header = formatHeaderLength(text);
  if (!header) return [];
  const ranges: [number, number][] = [[0, header]];
  const visit = (spans: FormatSpan[]) => spans.forEach(s => {
    ranges.push([s.start, s.bodyStart], [s.bodyEnd, s.end]);
    visit(s.children);
  });
  visit(formatSpans(text));
  return ranges.sort((a, b) => a[0] - b[0]);
}


export type FootnoteMode = 'scroll' | 'tooltip';
type AuthorIndentMode = 'none' | 'jisage' | 'raw';
type ReaderIndentMode = 'none' | 'jisage' | 'author';
export type BodyFormatter = (
  body: string,
  mode: ReaderIndentMode,
  authorIndentMode?: AuthorIndentMode,
) => string;
export type BodySegment =
  | { type: 'fragment'; text: string; charCount?: number }
  | { type: 'break'; breakCount?: number };
export type BodySegmenter = (body: string) => BodySegment[];

const passThroughBody = (body: string): string => body;

// A fragment boundary already supplies visual separation. Keep intentional
// full-width indentation intact while suppressing only boundary line feeds.
const stripFragmentBoundaryLineFeeds = (text: string): string =>
  text.replace(/^\n|\n$/gu, '');

type FootnoteRendererProps = {
  content: string;
  preview?: boolean;
  onEditNote?: (target: NoteEdit) => void;
  onPreviewEdit?: (position: number, marginIndex?: number) => void;
  previewPosition?: { offset: number; marginIndex?: number } | null;
  indentMode?: ReaderIndentMode;
  authorIndentMode?: AuthorIndentMode;
  footnoteMode?: FootnoteMode;
  /**
   * Injected by the main app so this file remains portable for the
   * ari-preview-editor sync target.
   */
  formatBody?: BodyFormatter;
  /** Optional presentation adapter. Omit it to preserve continuous reading. */
  segmentBody?: BodySegmenter;
  /** Optional reader bookmark control for fragmented reading. */
  bookmarkedFragmentIndex?: number | null;
  onBookmarkToggle?: (fragmentIndex: number, excerpt?: string) => void;
};

// =====================================================================
// 【設定】リンク化を禁止するURLパターン（正規表現リスト）
// 以下の正規表現のいずれかにマッチするURLは、リンクにならず黒文字のまま表示されます。
// =====================================================================
const BLOCKED_PATTERNS: RegExp[] = [
  /^https:\/\/(www\.)?example\.[a-z]+(\/|$)/,
  /bad-site\.com/,
  /^https:\/\/localhost/,
  /^https:\/\/192\.168\./,
  /^https:\/\/10\./,
];

// Keep consecutive U+2014/U+2015 novel-dash runs together in the rendered
// text without changing the underlying text used for copy, search, or screen readers.
const NOVEL_DASH_RUN_PATTERN = /(—{2,}|―{2,})/g;
const NOVEL_DASH_RUN_EXACT_PATTERN = /^(?:—{2,}|―{2,})$/;
const HAS_DASH_RUN = /—{2,}|―{2,}/;

const renderRubyAndDashes = (text: string, keyPrefix: string): React.ReactNode => {
  if (text.includes('｜') && text.includes('《')) {
    const parts: React.ReactNode[] = [];
    let offset = 0;
    for (const match of text.matchAll(/｜([^｜《》\r\n]+)《([^｜《》\r\n]+)》/gu)) {
      const start = match.index!;
      parts.push(renderDashes(text.slice(offset, start), keyPrefix + offset));
      parts.push(<ruby key={start}>{match[1]}<rp>（</rp><rt>{match[2]}</rt><rp>）</rp></ruby>);
      offset = start + match[0].length;
    }
    parts.push(renderDashes(text.slice(offset), keyPrefix + offset));
    return parts;
  }
  return renderDashes(text, keyPrefix);
};

const renderDashes = (text: string, keyPrefix: string): React.ReactNode => {
  if (!HAS_DASH_RUN.test(text)) return text;

  return text.split(NOVEL_DASH_RUN_PATTERN).map((part, index) => {
    if (NOVEL_DASH_RUN_EXACT_PATTERN.test(part)) {
      return (
        <span key={`${keyPrefix}-dash-${index}`} className="novel-dash-run">
          {part}
        </span>
      );
    }

    return <Fragment key={`${keyPrefix}-text-${index}`}>{part}</Fragment>;
  });
};

// JLREQ cl-20: keep only the last grapheme (or indivisible ruby/dash run)
// with its reference marks. Never add joiner characters to manuscript text.
const graphemes = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('ja', { granularity: 'grapheme' }) : null;
function splitNoteEnd(text: string) {
  if (!text) return ['', ''];
  const unit = /(?:｜[^｜《》\r\n]+《[^｜《》\r\n]+》|—{2,}|―{2,})$/u.exec(text);
  const at = unit?.index ?? graphemes?.segment(text).containing(text.length - 1)?.index ?? 0;
  return [text.slice(0, at), text.slice(at)];
}

const renderTextWithLinks = (text: string): React.ReactNode => {
  if (!text.includes('https://')) {
    return renderRubyAndDashes(text, 'plain');
  }

  const parts = text.split(/(https:\/\/[^\s"<>]+)/g);

  return (
    <>
      {parts.map((part, index) => {
        if (part.startsWith('https://')) {
          let url = part;
          let suffix = '';
          
          const invalidSuffixRegex = /[。、.,)\]\}!?:;"'）］｝><]$/;
          
          while (url.length > 8 && invalidSuffixRegex.test(url)) {
            suffix = url.slice(-1) + suffix;
            url = url.slice(0, -1);
          }

          const isBlocked = BLOCKED_PATTERNS.some(pattern => pattern.test(url));

          if (isBlocked) {
            return (
              <Fragment key={index}>
                {url}{suffix}
              </Fragment>
            );
          }

          return (
            <Fragment key={index}>
              <a 
                href={url} 
                target="_blank" 
                rel="noopener noreferrer"
                className="body-link"
              >
                {url}
              </a>
              {suffix}
            </Fragment>
          );
        }
        return (
          <Fragment key={index}>
            {renderRubyAndDashes(part, `plain-${index}`)}
          </Fragment>
        );
      })}
    </>
  );
};

// Notes use the same inline markers as the manuscript when V1 is enabled.
// Block markers remain literal in notes.
function renderNoteText(text: string, formatted: boolean): React.ReactNode {
  if (!formatted) return renderTextWithLinks(text);
  const source = FORMAT_HEADER + '\n' + text;
  const base = FORMAT_HEADER.length + 1;
  const range = (start: number, end: number, spans: FormatSpan[]): React.ReactNode => {
    const result: React.ReactNode[] = [];
    let cursor = start;
    for (const span of spans) {
      if (isBlockKind(span.kind)) continue;
      if (cursor < span.start) result.push(<Fragment key={cursor}>{renderTextWithLinks(source.slice(cursor, span.start))}</Fragment>);
      result.push(<span key={span.start} className={'manuscript-inline manuscript-' + span.kind}>{range(span.bodyStart, span.bodyEnd, span.children)}</span>);
      cursor = span.end;
    }
    if (cursor < end) result.push(<Fragment key={cursor}>{renderTextWithLinks(source.slice(cursor, end))}</Fragment>);
    return result;
  };
  return range(base, source.length, formatSpans(source));
}

type MarginNote = { id: string; index: number; text: string; label: string };

// Resolve the explanation in the same normalized source used by preview diagnostics.
function noteEditPosition(content: string, key: string, element?: HTMLElement, x = 0, y = 0) {
  const source = content.replace(/\r\n?/g, '\n');
  const fields = noteFields(source);
  const index = fields.findIndex(field => field.key === key);
  if (index < 0) return undefined;
  const field = fields[index];
  const value = source.slice(field.end, fields[index + 1]?.start ?? source.length).trimEnd();
  const displayed = element?.textContent ?? '';
  if (element && formatHeaderLength(source)) {
    const offsets = previewOffsets(FORMAT_HEADER + '\n' + value, displayed);
    if (offsets) {
      const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
      const range = doc.caretRangeFromPoint?.(x, y);
      if (range && element.contains(range.startContainer)) {
        const prefix = document.createRange();
        prefix.selectNodeContents(element);
        prefix.setEnd(range.startContainer, range.startOffset);
        const offset = offsets[prefix.toString().length];
        if (offset !== undefined) return field.end + offset - FORMAT_HEADER.length - 1;
      }
    }
  }
  if (element && displayed === value) {
    const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null; caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
    const range = doc.caretRangeFromPoint?.(x, y);
    const point = range ? { node: range.startContainer, offset: range.startOffset } : (() => {
      const p = doc.caretPositionFromPoint?.(x, y);
      return p ? { node: p.offsetNode, offset: p.offset } : null;
    })();
    if (point && element.contains(point.node)) {
      const before = document.createRange();
      before.selectNodeContents(element);
      before.setEnd(point.node, point.offset);
      return field.end + before.toString().length;
    }
  }
  return field.end + (value.match(/^\s*/)?.[0].length ?? 0);
}
type OpenNote = { note: MarginNote; anchor: HTMLButtonElement; slot: HTMLElement; sourceTop: number };

// Parse only the delimiters of annotations. Full-width punctuation elsewhere
// (including in URLs and prose) must survive unchanged.
// Reserve marker prefixes so that [^1][^2] remains two references.
const reference = /(?:[｜|]([^｜|《》\[\]［］\r\n]+)(《[^｜|《》\r\n]+》)?|[\[［](?![@＠^＾~])([^\[\]［］\r\n]*)[\]］])?[\[［]([@＠^＾])([^\[\]［］\r\n]*)[\]］]|[\[［]~([^\s\]|:］]+)(?:\|([^\]\n］]+))?[\]］]/gu;
export const rubyToken = /[｜|]([^｜|《》\[\]［］\r\n]+)《([^｜|《》\[\]［］\r\n]+)》/gu;
export function rubyBase(text: string) {
  return text.replace(rubyToken, '$1');
}

export function overlappingNote(text: string, start: number, end: number) {
  for (const match of text.matchAll(reference)) {
    if (match.index! >= end) break;
    if (match.index! + match[0].length > start) {
      const [, base, , group] = match;
      return { start: match.index! + 1, base, group };
    }
  }
}
const definition = /^[\[［]([@＠^＾~])([^\[\]［］\r\n]*)[\]］][:：][ \t]*/gmu;
const noteKey = (kind: string, id: string) => (/[\^＾]/.test(kind) ? '^' : '@') + id.trim();

function sourceOf(match: RegExpMatchArray) {
  const [, base, ruby, group, kind, id, legacyId, legacyTerm] = match;
  if (group !== undefined) {
    const plain = rubyBase(group);
    if (!plain.trim() || /[｜|《》]/u.test(plain)) {
      return { key: noteKey(kind, ''), term: match[0], invalidGroup: true };
    }
    return { key: noteKey(kind, id.trim() || plain), term: group.replace(/\|/g, '｜') };
  }
  const term = legacyTerm ?? (ruby ? '｜' + base + ruby : base);
  const key = noteKey(kind ?? '~', legacyId ?? (id.trim() || base || ''));
  return { key, term };
}

export type NoteEdit = { start: number; end: number; addKey?: string };
type NoteIssue = NoteEdit & { message: string; line: number; inBody: boolean };

export function noteFields(source: string) {
  return Array.from(source.matchAll(definition), match => ({
    key: noteKey(match[1], match[2]), start: match.index!, end: match.index! + match[0].length,
  }));
}

// Lists are a display projection of consecutive source lines. Keep offsets in
// UTF-16 units for the editor, including original CRLFs and marker whitespace.
type ListRow = { start: number; end: number; indent: number; marker: string; family: string;
  ordinal?: number; text: string; children: ListRow[] };
type ListRun = { start: number; end: number; rows: ListRow[]; warning?: string };
const sequences = ['①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳', '一二三四五六七八九十',
  'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン'];

function listRow(line: string, start: number): ListRow | undefined {
  const match = /^([ \t　]*)(・(?!・)|[-+*](?=[ \t　])|[0-9]{1,3}[.)](?=[ \t　])|[0-9０-９]{1,3}[．、）](?![0-9０-９])|（[0-9０-９]{1,3}）|\([0-9０-９]{1,3}\)|[①-⑳]|[一二三四五六七八九十ア-ン]、)([ \t　]*)(\S.*)$/u.exec(line);
  if (!match) return;
  const [, pad, marker, , text] = match;
  if (/^[-+*]$/u.test(marker) && /^[-+*\s]+$/u.test(text)) return;
  const digits = marker.normalize('NFKC').match(/\d+/u);
  const sequence = sequences.findIndex(s => s.includes(marker[0]));
  if (sequence < 0 && marker.endsWith('、') && !digits) return;
  const ordinal = sequence >= 0 ? sequences[sequence].indexOf(marker[0]) + 1 : digits ? Number(digits[0]) : undefined;
  const family = sequence >= 0 ? String(sequence) : marker.replace(/[0-9０-９]+/u, '#');
  return { start, end: start + line.length, indent: pad.replace(/\t/g,'    ').replace(/　/g,'  ').length,
    marker, family, ordinal, text, children: [] };
}

export function manuscriptLists(source: string): ListRun[] {
  const runs: ListRun[] = [];
  let pending: ListRow[] = [];
  function finish() {
    const lines = pending;
    pending = [];
    if (lines.length < 2 || lines[0].indent !== 0) return;
    const rows: ListRow[] = [];
    const levels = [{ indent: 0, items: rows }];
    let warning: string | undefined;
    for (const row of lines) {
      let level = levels[levels.length - 1];
      if (row.indent > level.indent) {
        if (levels.length >= 3 || row.indent - level.indent < 2) {
          warning = 'リストの字下げ幅や階層を確認してください。'; break;
        }
        level = { indent: row.indent, items: level.items[level.items.length - 1].children };
        levels.push(level);
      } else {
        while (row.indent < level.indent) { levels.pop(); level = levels[levels.length - 1]; }
        if (row.indent !== level.indent) { warning = '同じ階層の字下げ幅を揃えてください。'; break; }
      }
      const prev = level.items[level.items.length - 1];
      if (prev && (row.family !== prev.family || (prev.ordinal !== undefined && row.ordinal !== prev.ordinal + 1))) {
        warning = 'リストの記号と番号の順序を確認してください。'; break;
      }
      level.items.push(row);
    }
    if (warning || rows.length >= 2 || rows[0]?.children.length >= 2)
      runs.push({ start: lines[0].start, end: lines[lines.length - 1].end, rows, warning });
  }
  let start = 0;
  for (const line of source.split(/(\r\n?|\n)/u)) {
    if (!/^[\r\n]/u.test(line)) {
      const row = listRow(line, start);
      if (row) pending.push(row);
      else finish();
    }
    start += line.length;
  }
  finish();
  return runs;
}

// Match the reader's note removal and indentation when restoring old bookmarks.
function formatReaderContent(body: string, formatBody: BodyFormatter, indentMode: ReaderIndentMode, authorIndentMode?: AuthorIndentMode) {
  const header = formatHeaderLength(body);
  const lists = manuscriptLists(body.slice(header));
  if (!header && !lists.length) return formatBody(body, indentMode, authorIndentMode);
  let list = 0;
  const headings = formatSpans(body).filter(s => s.kind.includes('見出し'));
  let offset = header;
  return body.slice(header).split('\n').map(line => {
    const start = offset;
    offset += line.length + 1;
    while (lists[list] && lists[list].end < start - header) list++;
    if (lists[list] && lists[list].start <= start - header) return line;
    return header && (line.includes('［＃') || headings.some(s => start >= s.start && start < s.end))
      ? line : formatBody(line, indentMode, authorIndentMode);
  }).join('\n');
}

export function readerBodyContent(content: string, formatBody: BodyFormatter, indentMode: ReaderIndentMode, authorIndentMode?: AuthorIndentMode) {
  return formatReaderContent(parseNotes(content).body, formatBody, indentMode, authorIndentMode);
}

// Offsets refer to the exact textarea value, before reader formatting.
export function noteReferences(body: string, includeInvalid = false) {
  const result = [];
  for (const match of body.matchAll(reference)) {
    const { key, term } = sourceOf(match);
    if (key.length < 2 && !includeInvalid) continue;
    result.push({ key, term, label: term ? rubyBase(term) : key.slice(1), hasTarget: !!term,
      start: match.index!, end: match.index! + match[0].length });
  }
  return result;
}

export function parseNotes(content: string, preview = false) {
  const source = content.replace(/\r\n?/g, '\n');
  const definitions = new Map<string, string>();
  const warnings: NoteIssue[] = [];
  const headers = noteFields(source);
  const body = source.slice(0, headers[0]?.start ?? source.length);
  const fields = new Map<string, typeof headers[number]>();
  const label = (key: string) => key.startsWith('@') ? '傍注' : '脚注';
  const name = (key: string) => label(key) + '「' + key.slice(1) + '」';
  const warn = (start: number, end: number, message: string, addKey?: string) => {
    if (preview) warnings.push({ start, end, message, addKey, line: 1, inBody: start < body.length });
  };
  headers.forEach((header, i) => {
    const { key, start, end } = header;
    const value = source.slice(end, headers[i + 1]?.start ?? source.length).trimEnd();
    if (key.length === 1) {
      warn(start + 2, start + 2, label(key) + 'の言葉が空です。「' + key + '」の後に本文と同じ言葉を書いてください。例 [' + key + '湯げ]: 説明文');
      return;
    }
    if (fields.has(key)) warn(start, end, name(key) + 'の説明欄が重複しています。最初の欄に説明をまとめてください。');
    else fields.set(key, header);
    if (!value) warn(end, end, name(key) + 'の説明文が空です。「:」の後に説明を書いてください。');
    else if (!definitions.has(key)) definitions.set(key, value);
  });

  const margins: MarginNote[] = [];
  const feet = new Map<string, MarginNote>();
  const used = new Set<string>();
  for (const match of body.matchAll(reference)) {
    const { key, term, invalidGroup } = sourceOf(match);
    const text = definitions.get(key);
    const start = match.index!;
    if (invalidGroup) {
      warn(start, start + match[0].length, label(key) + 'の［ ］内に言葉を入れ、ルビは「｜夏目《なつめ》」のように最後まで書いてください。');
    } else if (key.length === 1) {
      const nested = /[\]］]/u.test(body[start - 1] ?? '');
      warn(start, start + match[0].length, nested
        ? label(key) + 'の［ ］が対応していません。注釈を重ねず、同じ行で範囲を囲んでください。'
        : label(key) + 'の範囲が分かりません。説明したい言葉の前に「｜」を付けてください。ルビが複数ある場合は全体を［ ］で囲みます。例 ［｜夏目《なつめ》｜漱石《そうせき》］[' + key + ']');
    } else if (!fields.has(key)) {
      warn(start, start + match[0].length, name(key) + 'の説明欄がありません。作品の最後に改行して「[' + key + ']: 説明文」を追加してください。', key);
    } else if (text) {
      used.add(key);
      const label = rubyBase(term || body.slice(0, start).split('\n').pop()!.trimEnd().slice(-16) || key.slice(1));
      if (key.startsWith('@')) margins.push({ id: key, index: margins.length + 1, text, label });
      else if (!feet.has(key)) feet.set(key, { id: key, index: feet.size + 1, text, label });
    }
  }
  for (const key of definitions.keys()) {
    if (!used.has(key)) {
      const { start, end } = fields.get(key)!;
      warn(start, end, name(key) + 'に対応する箇所が本文にありません。本文の表記を確認してください。例 ｜' + key.slice(1) + '[' + key[0] + ']');
    }
  }
  let cursor = 0, line = 1;
  for (const issue of warnings.sort((a, b) => a.start - b.start)) {
    while (cursor < issue.start) if (source[cursor++] === '\n') line++;
    issue.line = line;
  }
  // A literal line such as "[@name]: ..." in an older work must not hide
  // the remainder of the article when there is no matching reference.
  return { body: used.size ? body : source, margins, footnotes: Array.from(feet.values()), warnings };
}

export function annotationSummary(content: string) {
  const body = parseNotes(content).body;
  const hidden = formatHiddenRanges(body);
  let result = '', cursor = 0;
  for (const [start, end] of hidden) { result += body.slice(cursor, start); cursor = end; }
  return (result + body.slice(cursor))
    .replace(reference, (...args) => sourceOf(args).term ?? '')
    .replace(/[｜|]([^｜|《》\r\n]+)《[^｜|《》\r\n]+》/gu, '$1');
}

// Map displayed text back to UTF-16 offsets in the original manuscript.
// Annotation markers and ruby readings have no corresponding visible base text.
export function previewOffsets(content: string, displayed: string): number[] | null {
  const source = content.replace(/\r\n?/g, '\n');
  const body = parseNotes(source).body;
  const chars: { char: string; offset: number }[] = [];
  const hidden = formatHiddenRanges(body);
  const append = (start: number, end: number) => {
    let h = 0;
    for (let i = start; i < end; i++) {
      while (hidden[h] && hidden[h][1] <= i) h++;
      if (!hidden[h] || i < hidden[h][0]) chars.push({ char: body[i], offset: i });
    }
  };
  const plain = (start: number, end: number) => {
    const part = body.slice(start, end);
    let cursor = 0;
    for (const m of part.matchAll(/[｜|]([^｜|《》\[\]［］\r\n]+)《([^｜|《》\r\n]+)》/gu)) {
      append(start + cursor, start + m.index!);
      append(start + m.index! + 1, start + m.index! + 1 + m[1].length);
      cursor = m.index! + m[0].length;
    }
    append(start + cursor, end);
  };
  let cursor = 0;
  for (const m of body.matchAll(reference)) {
    plain(cursor, m.index!);
    const term = sourceOf(m).term;
    if (term) {
      // A ruby reference retains its initial bar in term. A bracketed
      // group strips only its outer brackets, and legacy labels follow ~id|.
      const start = m.index! + (m[7] !== undefined ? m[0].indexOf('|') + 1
        : m[3] !== undefined || !m[2] ? 1 : 0);
      plain(start, start + term.length);
    }
    cursor = m.index! + m[0].length;
  }
  plain(cursor, body.length);
  const offsets: number[] = [];
  let i = 0;
  for (let j = 0; j < displayed.length; j++) {
    const ch = displayed[j];
    if (/\s/u.test(ch)) {
      offsets.push(chars[i]?.offset ?? body.length);
      if (chars[i] && /\s/u.test(chars[i].char)) i++;
      continue;
    }
    while (chars[i] && /\s/u.test(chars[i].char)) i++;
    if (!chars[i] || chars[i].char !== ch) return null;
    offsets.push(chars[i++].offset);
  }
  offsets.push(chars[i]?.offset ?? body.length);
  if (content.includes('\r')) return offsets.map(n => {
    let raw = n;
    for (let p = source.indexOf('\n'); p >= 0 && p < n; p = source.indexOf('\n', p + 1)) {
      if (content[raw] === '\n') raw++;
    }
    return Math.min(raw, content.length);
  });
  return offsets;
}

function finishHighlight(event: Event) {
  if (event.target !== event.currentTarget || (event as AnimationEvent).animationName !== 'note-highlight') return;
  const target = event.currentTarget as Element;
  target.classList.remove('note-highlight');
  target.removeEventListener('animationend', finishHighlight);
}

function highlight(target: Element | null) {
  if (!target) return;
  const group = target.closest('.footnote-container, .margin-layer, .footnote-tooltip');
  group?.querySelectorAll('.note-highlight').forEach(previous => {
    previous.classList.remove('note-highlight');
    previous.removeEventListener('animationend', finishHighlight);
  });
  target.classList.remove('note-highlight');
  target.getBoundingClientRect(); // Restart even when the same note is tapped twice.
  target.classList.add('note-highlight');
  target.addEventListener('animationend', finishHighlight);
}

function highlightSource(marker: HTMLElement) {
  const explicit = marker.querySelector(':scope > .note-term');
  const previous = marker.tagName === 'SUP' ? marker.previousSibling : null;
  highlight(explicit ?? (previous instanceof Element && previous.matches('.note-term') ? previous : marker));
}

function jumpToNote(target: HTMLElement | null, back = false) {
  if (!target) return;
  target.scrollIntoView({ behavior: 'instant', block: 'center' });
  if (back) highlightSource(target);
  else highlight(target);
}

function readingArea(anchor: HTMLElement) {
  for (let parent = anchor.parentElement; parent; parent = parent.parentElement) {
    if (parent.classList.contains('draft-proof')) continue; // Horizontal panning only.
    if (/^(auto|scroll)$/.test(getComputedStyle(parent).overflowY)) return parent;
  }
  return document.scrollingElement as HTMLElement;
}

function MarginRail({ notes, onVisibility, onEdit, onReturn, activeIndex, formatted }: {
  formatted: boolean;
  notes: MarginNote[];
  onVisibility: (visible: boolean) => void;
  onReturn: (index: number) => void;
  activeIndex: number | null;
  onEdit?: (key: string, element?: HTMLElement, x?: number, y?: number, index?: number) => void;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const [returnIndex, setReturnIndex] = useState<number | null>(null);
  React.useLayoutEffect(() => {
    if (activeIndex === null) {
      setReturnIndex(null);
      return;
    }
    const column = rail.current!;
    const container = column.parentElement!;
    const anchor = container.querySelector<HTMLElement>(`.margin-source[data-margin-index="${activeIndex}"] .margin-anchor`);
    if (!anchor) {
      setReturnIndex(null);
      return;
    }
    let frame = 0;
    const update = () => {
      frame = 0;
      const rect = anchor.getBoundingClientRect();
      // Hit-test the marker, not just its bounding box: the reading toolbar,
      // split preview's scrollport or another overlay can cover the origin.
      const visible = rect.width > 0 && rect.height > 0 &&
        anchor.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
      setReturnIndex(column.offsetWidth > 0 && !visible ? activeIndex : null);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    const viewport = window.visualViewport;
    const observer = new ResizeObserver(schedule);
    observer.observe(anchor);
    observer.observe(container);
    observer.observe(column);
    const toolbar = document.querySelector('.reader-top-nav');
    if (toolbar) observer.observe(toolbar);
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    viewport?.addEventListener('scroll', schedule);
    viewport?.addEventListener('resize', schedule);
    document.fonts.addEventListener('loadingdone', schedule);
    update();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      viewport?.removeEventListener('scroll', schedule);
      viewport?.removeEventListener('resize', schedule);
      document.fonts.removeEventListener('loadingdone', schedule);
    };
  }, [activeIndex, notes]);
  React.useLayoutEffect(() => {
    const column = rail.current!;
    const container = column.parentElement!;
    const items = Array.from(column.children) as HTMLElement[];
    const layout = () => {
      onVisibility(column.offsetWidth > 0);
      if (!column.offsetWidth) return;
      const anchors = container.querySelectorAll<HTMLElement>('.margin-source');
      const top = column.getBoundingClientRect().top;
      const positions = items.map((item, i) => ({
        offset: (anchors[i]?.getBoundingClientRect().top ?? top) - top,
        height: item.offsetHeight,
      }));
      let bottom = 0;
      positions.forEach(({ offset, height }, i) => {
        const start = Math.max(bottom, offset);
        items[i].style.top = start + 'px';
        bottom = start + height + 14;
      });
      column.style.height = bottom + 'px';
    };
    const observer = new ResizeObserver(layout);
    observer.observe(container.querySelector('.article-paragraphs')!);
    items.forEach(item => observer.observe(item));
    layout();
    document.fonts.addEventListener('loadingdone', layout);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', layout);
    };
  }, [notes, onVisibility, formatted]);
  return <div className="margin-rail" ref={rail}>
    {notes.map(note => <aside key={note.index} data-margin-index={note.index} className={activeIndex === note.index ? 'note-current' : undefined} data-return-needed={activeIndex === note.index && returnIndex === note.index ? '' : undefined} role="note" tabIndex={-1} aria-label={`傍注 ${note.index} ${note.label}`}>
      <button className="note-return note-return-heading" type="button" aria-label={`傍注 ${note.index}、${note.label} の本文に戻る`}
        title="本文に戻る" onClick={() => onReturn(note.index)}><span className="note-marker">※{note.index}</span><span className="note-caption">{note.label}</span></button>
      {onEdit && <button className="note-edit-control" type="button" title="傍注を編集"
        aria-label={`傍注 ${note.index}、${note.label} を編集`}
        onClick={event => onEdit(note.id, undefined, event.clientX, event.clientY, note.index)}>✎</button>}
      <span className="note-text" onDoubleClick={onEdit ? e => {
        if (!(e.target as Element).closest('a')) onEdit(note.id, e.currentTarget, e.clientX, e.clientY);
      } : undefined}>{renderNoteText(note.text, formatted)}</span>
      <button className="note-return note-return-tail" type="button" aria-label={`傍注 ${note.index} の本文に戻る`}
        title="本文に戻る" onClick={() => onReturn(note.index)}>↩ 本文へ</button>
    </aside>)}
  </div>;
}

function MarginLayer({ current, dismiss, close, switching, onEdit, formatted }: {
  formatted: boolean;
  onEdit?: (key: string, element?: HTMLElement, x?: number, y?: number, index?: number) => void;
  current: OpenNote;
  dismiss: () => void;
  close: React.MutableRefObject<() => void>;
  switching: React.MutableRefObject<{ anchor: HTMLElement; top: number } | null>;
}) {
  const panel = useRef<HTMLElement>(null);
  const { anchor, note, slot } = current;
  React.useLayoutEffect(() => {
    const element = panel.current!;
    element.style.removeProperty('display');
    const area = readingArea(anchor);
    const page = area === document.scrollingElement;
    const pending = switching.current;
    if (pending?.anchor === anchor) {
      area.scrollTop += anchor.getBoundingClientRect().top - pending.top;
      switching.current = null;
    }
    const viewport = window.visualViewport;
    const source = anchor.parentElement!;
    const relativeTop = current.sourceTop;
    const container = anchor.closest('.footnote-container')!;
    let initial = true;
    let closing = false;
    let animation: Animation | undefined;
    let disposed = false;
    const slide = (out: boolean) => {
      animation = undefined;
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      // Clip the moving edge to the reading pane, including in the split editor.
      const frames = [
        {
          transform: 'translateX(-100%)',
          clipPath: 'inset(0 0 0 100%)',
        },
        { transform: 'translateX(0)', clipPath: 'inset(0 0 0 0)' },
      ];
      animation = element.animate(out ? frames.reverse() : frames, { duration: 250, easing: 'ease-out' });
    };

    const place = () => {
      if (disposed || closing) return;
      if (!anchor.getClientRects().length || container.querySelector<HTMLElement>('.margin-rail')?.offsetWidth) {
        dismiss();
        return;
      }
      const bounds = area.getBoundingClientRect();
      const viewTop = viewport?.offsetTop ?? 0;
      const viewBottom = viewTop + (viewport?.height ?? window.innerHeight);
      const style = getComputedStyle(element);
      const top = Math.max(viewTop + (parseFloat(style.scrollPaddingTop) || 0), page ? 0 : bounds.top);
      // Reader-only fixed bottom controls are outside the readable viewport.
      // The standalone editor has no such inset, so its geometry is unchanged.
      const dockInset = page ? parseFloat(style.getPropertyValue('--reader-resume-height')) || 0 : 0;
      let bottom = Math.min(viewBottom - dockInset, page ? viewBottom : bounds.bottom);
      const actions = anchor.closest('.post-form')?.querySelector<HTMLElement>('.post-form-actions');
      if (actions && getComputedStyle(actions).position === 'fixed') {
        bottom = Math.min(bottom, actions.getBoundingClientRect().top);
      }
      const line = parseFloat(getComputedStyle(source).lineHeight);
      const gap = Math.ceil(line * .35);
      const height = bottom - top;
      // Leave room for the source and surrounding lines even for a long note.
      const preferredHeight = Math.max(3 * line, Math.min(height * .5, height - 5 * line - 2 * gap));
      // At large text sizes the dock may leave less than three full lines.
      // Keep the note scrollable within the available space after its source.
      const available = Math.max(0, height - anchor.getBoundingClientRect().height - 2 * gap);
      element.style.maxHeight = (dockInset > 0 ? Math.min(preferredHeight, available) : preferredHeight) + 'px';
      // The baseline of an inline button stays put. Its bottom margin expands
      // this exact line box, including when the rest of the paragraph wraps.
      const size = element.offsetHeight;
      anchor.style.marginBottom = (size + 2 * gap) + 'px';
      const rect = anchor.getBoundingClientRect();
      const edge = rect.bottom + gap;
      element.style.top = (edge - slot.getBoundingClientRect().top) + 'px';

      // Keep the next two lines when possible. Never chase the reader as
      // they scroll the article with the note open.
      if (initial || (rect.bottom > top && rect.top < bottom)) {
        const context = Math.min(2 * line, Math.max(0, (height - size - 2 * gap - rect.height) / 2));
        const overflow = edge + size + gap + context - bottom;
        const delta = Math.min(Math.max(0, overflow), Math.max(0, rect.top - top - context));
        if (delta > 0) area.scrollTop += Math.ceil(delta);
      }
      initial = false;
    };

    close.current = () => {
      if (closing || animation?.playState === 'running') return;
      closing = true;
      slide(true);
      if (!animation) dismiss();
      else animation.onfinish = dismiss;
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close.current();
    };
    const resize = place;
    place();
    slide(false);
    highlightSource(source);
    highlight(element.querySelector('.note-text'));
    element.focus({ preventScroll: true });
    const observer = new ResizeObserver(() => {
      if (container.querySelector<HTMLElement>('.margin-rail')?.offsetWidth || !anchor.getClientRects().length) dismiss();
      else place();
    });
    observer.observe(container);
    observer.observe(element);
    observer.observe(anchor);
    if (!page) observer.observe(area);
    const dock = document.querySelector('.reader-bookmark-dock');
    if (dock && page) observer.observe(dock);
    window.addEventListener('resize', resize);
    viewport?.addEventListener('resize', resize);
    document.fonts.addEventListener('loadingdone', resize);
    document.addEventListener('keydown', keydown);
    return () => {
      disposed = true;
      observer.disconnect();
      animation?.cancel();
      window.removeEventListener('resize', resize);
      viewport?.removeEventListener('resize', resize);
      document.fonts.removeEventListener('loadingdone', resize);
      document.removeEventListener('keydown', keydown);
      anchor.style.removeProperty('margin-bottom');
      element.style.display = 'none';
      if (!switching.current && anchor.isConnected && anchor.getClientRects().length) {
        const delta = anchor.getBoundingClientRect().top - (page ? 0 : area.getBoundingClientRect().top) - relativeTop;
        area.scrollTo({ top: area.scrollTop + delta, behavior: 'instant' });
        // Restore focus after React removes the portal and finishes its own focus handling.
        if (closing) queueMicrotask(() => {
          anchor.focus({ preventScroll: true });
          highlightSource(source);
        });
      }
    };
  }, [anchor, dismiss, close, slot, switching, current.sourceTop]);

  const start = useRef<{ x: number; y: number; scroll: number } | null>(null);
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (clickTimer.current) clearTimeout(clickTimer.current); }, []);
  return createPortal(
    <aside role="note" tabIndex={-1} className="margin-layer" data-margin-index={note.index} ref={panel} aria-label={`傍注 ${note.index}`}
      onPointerDown={event => {
        start.current = { x: event.clientX, y: event.clientY, scroll: event.currentTarget.scrollTop };
      }}
      onPointerCancel={() => { start.current = null; }}
      onClick={event => {
        if (onEdit && (event.target as Element).closest('.note-text, b')) {
          if (clickTimer.current) clearTimeout(clickTimer.current);
          clickTimer.current = setTimeout(() => close.current(), 450);
          return;
        }
        if ((event.target as Element).closest('a,button') || !window.getSelection()?.isCollapsed) return;
        const down = start.current;
        if (down && down.scroll === event.currentTarget.scrollTop &&
            Math.hypot(event.clientX - down.x, event.clientY - down.y) < 8) close.current();
      }}>
      <button className="margin-close" type="button" aria-label="閉じる" title="本文に戻る" onClick={() => close.current()}>✕</button>
      {onEdit && <button className="note-edit-control" type="button" title="傍注を編集"
        aria-label={`傍注 ${note.index}、${note.label} を編集`}
        onClick={event => onEdit(note.id, undefined, event.clientX, event.clientY, note.index)}>✎</button>}
      <button className="note-return note-return-heading" type="button" title="本文に戻る"
        aria-label={`傍注 ${note.index}、${note.label} の本文に戻る`}
        onClick={() => close.current()}>
        ※{note.index} <span className="note-caption">{note.label}</span>
      </button>
      {' '}
      <span className="note-text" onDoubleClick={onEdit ? e => {
        if (clickTimer.current) clearTimeout(clickTimer.current);
        if (!(e.target as Element).closest('a')) onEdit(note.id, e.currentTarget, e.clientX, e.clientY);
      } : undefined}>{renderNoteText(note.text, formatted)}</span>
    </aside>, slot);
}


export const FootnoteRenderer: React.FC<FootnoteRendererProps> = React.memo(({
  content,
  preview = false,
  onEditNote,
  onPreviewEdit,
  previewPosition,
  indentMode = 'none',
  authorIndentMode = 'raw',
  footnoteMode = 'scroll',
  formatBody = passThroughBody,
  segmentBody,
  bookmarkedFragmentIndex = null,
  onBookmarkToggle,
}) => {
  const masked = React.useContext(ViewMasked);
  const [activeTooltip, setActiveTooltip] = useState<{ index: number; text: string; anchor: HTMLElement; hover?: boolean } | null>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearHover = useCallback(() => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  }, []);
  const closeHover = useCallback(() => {
    clearHover();
    hoverTimer.current = setTimeout(() => setActiveTooltip(current => current?.hover ? null : current), 300);
  }, [clearHover]);
  const showHover = useCallback((anchor: HTMLElement, index: number, text: string, immediate = false) => {
    clearHover();
    const show = () => {
      if (anchor.isConnected) setActiveTooltip(current => current && !current.hover ? current : { anchor, index, text, hover: true });
    };
    if (immediate) show();
    else hoverTimer.current = setTimeout(show, 200);
  }, [clearHover]);
  const footnoteClickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const marginClickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (footnoteClickTimer.current) clearTimeout(footnoteClickTimer.current);
    if (marginClickTimer.current) clearTimeout(marginClickTimer.current);
    clearHover();
  }, [clearHover]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { clearHover(); setActiveTooltip(null); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [clearHover]);

  React.useLayoutEffect(() => {
    const tip = tooltipRef.current;
    if (!tip || !activeTooltip) return;
    const previous = activeTooltip.anchor.parentElement?.previousElementSibling;
    const source = previous?.matches('.note-term') ? previous : null;
    activeTooltip.anchor.classList.add('note-source-active');
    if (!activeTooltip.hover || matchMedia('(hover: hover) and (pointer: fine)').matches) {
      source?.classList.add('note-source-active');
    }
    const viewport = window.visualViewport;
    const place = () => {
      const anchor = activeTooltip.anchor.getBoundingClientRect();
      const left = (viewport?.offsetLeft ?? 0) + 8;
      const viewTop = viewport?.offsetTop ?? 0;
      const top = viewTop + 8 + (parseFloat(getComputedStyle(tip).scrollPaddingTop) || 0);
      const width = Math.max(0, (viewport?.width ?? innerWidth) - 16);
      const dockInset = parseFloat(getComputedStyle(tip).getPropertyValue('--reader-resume-height')) || 0;
      const bottom = viewTop + (viewport?.height ?? innerHeight) - 8 - dockInset;
      const aboveEnd = Math.min(bottom, anchor.top - 6);
      const belowStart = Math.max(top, anchor.bottom + 6);
      const above = Math.max(0, Math.floor(aboveEnd - top));
      const below = Math.max(0, Math.floor(bottom - belowStart));
      tip.style.width = Math.min(320, width) + 'px';
      // Never clamp a tall popup across its trigger. Prefer below when it fits.
      const naturalHeight = tip.scrollHeight + tip.offsetHeight - tip.clientHeight;
      const useBelow = naturalHeight <= below || below >= above;
      tip.style.maxHeight = (useBelow ? below : above) + 'px';
      tip.style.left = Math.max(left, Math.min(anchor.left, left + width - tip.offsetWidth)) + 'px';
      tip.style.top = (useBelow ? belowStart : aboveEnd - tip.offsetHeight) + 'px';
    };
    place();
    highlight(tip.querySelector('.footnote-tooltip-body'));
    const dock = document.querySelector('.reader-bookmark-dock');
    const observer = dock ? new ResizeObserver(place) : null;
    if (dock) observer?.observe(dock);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    return () => {
      observer?.disconnect();
      source?.classList.remove('note-source-active');
      activeTooltip.anchor.classList.remove('note-source-active');
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      viewport?.removeEventListener('resize', place);
      viewport?.removeEventListener('scroll', place);
    };
  }, [activeTooltip]);

  useEffect(() => {
    if (!activeTooltip || activeTooltip.hover) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (tooltipRef.current && !tooltipRef.current.contains(e.target as Node)) {
        setActiveTooltip(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [activeTooltip]);

  const footnoteOrigins = useRef(new Map<number, HTMLElement>());
  const footnotePositions = useRef(new Map<number, { area: HTMLElement; scrollTop: number }>());
  const marginPositions = useRef(new Map<number, { area: HTMLElement; scrollTop: number }>());
  const [activeMargin, setActiveMargin] = useState<number | null>(null);
  const [activeFootnote, setActiveFootnote] = useState<number | null>(null);
  React.useLayoutEffect(() => {
    footnoteOrigins.current.clear();
    footnotePositions.current.clear();
    marginPositions.current.clear();
    setActiveMargin(null);
    setActiveFootnote(null);
  }, [content, segmentBody]);
  const handleFootnoteClick = useCallback((e: React.MouseEvent, footnoteIndex: number, footnoteText: string) => {
    e.preventDefault();
    clearHover();
    const origin = e.currentTarget.parentElement!;
    footnoteOrigins.current.set(footnoteIndex, origin);
    const area = readingArea(origin);
    footnotePositions.current.set(footnoteIndex, { area, scrollTop: area.scrollTop });
    setActiveFootnote(footnoteMode === 'tooltip' ? null : footnoteIndex);
    if (footnoteMode === 'tooltip') {
      highlightSource(e.currentTarget.parentElement!);
      setActiveTooltip({
        index: footnoteIndex,
        text: footnoteText,
        anchor: e.currentTarget as HTMLElement,
      });
    } else {
      setActiveTooltip(null);
      const target = document.getElementById(`footnote-${footnoteIndex}`);
      jumpToNote(target);
      const heading = target?.querySelector<HTMLElement>('.note-return-heading');
      // A long note can extend above the reading area even when centered.
      heading?.scrollIntoView({block:'nearest', behavior:'instant'});
      if (e.detail === 0) heading?.focus({ preventScroll: true });
    }
  }, [footnoteMode, clearHover]);
  const handleFootnoteReturn = useCallback((event: React.MouseEvent, footnoteIndex: number) => {
    event.preventDefault();
    // A visible return link can be activated during the double-click window.
    // Do not let the pending jump take focus back after returning to the text.
    if (footnoteClickTimer.current !== null) {
      clearTimeout(footnoteClickTimer.current);
      footnoteClickTimer.current = null;
    }
    clearHover();
    setActiveTooltip(null);
    const savedOrigin = footnoteOrigins.current.get(footnoteIndex);
    const target = savedOrigin?.isConnected
      ? savedOrigin
      : document.getElementById(`footnote-ref-${footnoteIndex}`);
    if (!target?.isConnected) return;
    const saved = footnotePositions.current.get(footnoteIndex);
    if (saved?.area.isConnected) saved.area.scrollTo({ top: saved.scrollTop, behavior: 'instant' });
    target.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    highlightSource(target);
    target.querySelector<HTMLElement>('a')?.focus({ preventScroll: true });
    setActiveFootnote(null);
  }, [clearHover]);

  const root = useRef<HTMLDivElement>(null);
  const handleMarginReturn = useCallback((index: number) => {
    const anchor = root.current?.querySelector<HTMLElement>(`.margin-source[data-margin-index="${index}"] .margin-anchor`);
    if (!anchor) return;
    const saved = marginPositions.current.get(index);
    if (saved?.area.isConnected) saved.area.scrollTo({ top: saved.scrollTop, behavior: 'instant' });
    anchor.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    anchor.focus({ preventScroll: true });
    highlightSource(anchor.parentElement!);
    setActiveMargin(null);
  }, []);
  const [wide, setWide] = useState(false);
  const [open, setOpen] = useState<OpenNote | null>(null);
  const closeNote = useRef<() => void>(() => {});
  const switching = useRef<{ anchor: HTMLElement; top: number } | null>(null);
  React.useEffect(() => {
    const container = root.current!;
    let hovered: string | null = null;
    let focused: string | null = null;
    const indexOf = (target: EventTarget | null) => {
      if (!(target instanceof Element) || !container.contains(target)) return null;
      return target.closest<HTMLElement>('[data-margin-index]')?.dataset.marginIndex ?? null;
    };
    const update = () => {
      container.querySelectorAll('.margin-related').forEach(el => el.classList.remove('margin-related'));
      for (const index of new Set([hovered, focused])) {
        if (index) container.querySelectorAll(`[data-margin-index="${index}"]`).forEach(el => el.classList.add('margin-related'));
      }
    };
    // Touch-only WebKit can synthesize mouse transitions as the panel opens.
    const canHover = window.matchMedia('(any-hover: hover)');
    const over = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || !canHover.matches) return;
      const next = indexOf(event.target);
      if (hovered === next) return;
      hovered = next;
      update();
    };
    const out = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      const next = canHover.matches ? indexOf(event.relatedTarget) : null;
      if (hovered === next) return;
      hovered = next;
      update();
    };
    const focusIn = (event: FocusEvent) => {
      focused = event.target instanceof Element && event.target.matches(':focus-visible') ? indexOf(event.target) : null;
      update();
    };
    const focusOut = (event: FocusEvent) => {
      focused = event.relatedTarget instanceof Element && event.relatedTarget.matches(':focus-visible')
        ? indexOf(event.relatedTarget) : null;
      update();
    };
    container.addEventListener('pointerover', over);
    container.addEventListener('pointerout', out);
    container.addEventListener('focusin', focusIn);
    container.addEventListener('focusout', focusOut);
    return () => {
      container.removeEventListener('pointerover', over);
      container.removeEventListener('pointerout', out);
      container.removeEventListener('focusin', focusIn);
      container.removeEventListener('focusout', focusOut);
      container.querySelectorAll('.margin-related').forEach(el => el.classList.remove('margin-related'));
    };
  }, []);
  const dismiss = useCallback(() => setOpen(null), []);
  React.useLayoutEffect(() => {
    clearHover(); setActiveTooltip(null);
  }, [masked, content, clearHover]);
  React.useLayoutEffect(dismiss, [content, segmentBody, indentMode, authorIndentMode, dismiss]);

  const { body, margins, footnotes, warnings } = useMemo(() => parseNotes(content, preview), [content, preview]);
  const editExplanation = useMemo(()=>onPreviewEdit && preview ? (key: string, element?: HTMLElement, x?: number, y?: number, explicitIndex?: number) => {
    const position = noteEditPosition(content, key, element, x, y);
    if (position !== undefined) {
      const source = element?.closest<HTMLElement>('[data-margin-index]');
      const index = source?.dataset.marginIndex;
      onPreviewEdit(position, explicitIndex ?? (index ? Number(index) : undefined));
    }
  } : undefined,[onPreviewEdit,preview,content]);
  const mainContent = useMemo(() =>
    formatReaderContent(body, formatBody, indentMode, authorIndentMode),
  [body, indentMode, authorIndentMode, formatBody]);
  const bodyNodes = useMemo(() => {
    const footnoteById = new Map(footnotes.map(note => [note.id, note]));
    const occurrences = new Map<number, number>();
    let marginIndex = 0;
    const renderInline = (text: string) => {
      const nodes: React.ReactNode[] = [];
      const plain = (part: string) => {
        if (!part) return;
        nodes.push(<Fragment key={nodes.length}>
          {part.split('\n').map((line, i) => (
            <Fragment key={i}>{i > 0 && <br />}{renderTextWithLinks(line)}</Fragment>
          ))}
        </Fragment>);
      };
      let cursor = 0;
      let cluster: React.ReactNode[] = [];
      const flush = () => {
        if (cluster.length) nodes.push(<span key={nodes.length} className="note-unit">{cluster}</span>);
        cluster = [];
      };
      for (const match of text.matchAll(reference)) {
        const before = text.slice(cursor, match.index);
        cursor = match.index! + match[0].length;
        const { key, term } = sourceOf(match);
        const note = margins[marginIndex];
        const footnote = footnoteById.get(key);
        if (key !== note?.id && !footnote) {
          flush(); plain(before + match[0]); continue;
        }
        if (before || term) flush();
        // Older references have no explicit term. Preserve links and hard breaks.
        if (!term && before && !/\s$|https:\/\/\S+$/u.test(before)) {
          const [head, tail] = splitNoteEnd(before);
          plain(head);
          cluster.push(<Fragment key="tail">{renderRubyAndDashes(tail, 'tail')}</Fragment>);
        } else plain(before);
        const [head, tail] = splitNoteEnd(term || '');
        const label = term && <span className="note-term">
          {head && <span className="note-prefix">{renderRubyAndDashes(head, 'prefix')}</span>}
          {renderRubyAndDashes(tail, 'source')}
        </span>;
        if (note && key === note.id) {
          marginIndex++;
          cluster.push(<span className={open?.note === note ? 'margin-source note-open' : 'margin-source'} key={cluster.length} data-margin-index={note.index}
            onClick={event => {
              if (!(event.target as Element).closest('.note-term') || !window.getSelection()?.isCollapsed) return;
              event.currentTarget.querySelector('button')?.click();
            }}>
            {label}
            <button type="button" className="margin-anchor" aria-label={`傍注 ${note.index}、${note.label}`}
              onDoubleClick={editExplanation ? () => {
                if (marginClickTimer.current) clearTimeout(marginClickTimer.current);
                editExplanation(note.id, undefined, 0, 0, note.index);
              } : undefined}
              aria-expanded={wide ? undefined : open?.note === note}
              onClick={event => {
                const anchor = event.currentTarget;
                if (editExplanation && event.detail > 0) {
                  if (marginClickTimer.current) clearTimeout(marginClickTimer.current);
                  marginClickTimer.current = setTimeout(() => { if (anchor.isConnected) anchor.click(); }, 450);
                  return;
                }
                const rail = root.current!.querySelector<HTMLElement>('.margin-rail')!;
                if (rail.offsetWidth) {
                  const area = readingArea(anchor);
                  marginPositions.current.set(note.index, { area, scrollTop: area.scrollTop });
                  setActiveMargin(note.index);
                  const target = rail.children[note.index - 1] as HTMLElement;
                  target.focus({ preventScroll: true });
                  target.scrollIntoView({ block: 'nearest', behavior: 'instant' });
                  highlight(target);
                } else if (open?.anchor === anchor) {
                  closeNote.current();
                } else {
                  const slot = (anchor.closest('.list-paragraph') ?? anchor.closest('p,h1,h2,h3'))?.nextElementSibling as HTMLElement | null;
                  if (!slot?.classList.contains('margin-slot')) return;
                  if (open) switching.current = { anchor, top: anchor.getBoundingClientRect().top };
                  // Measure before opening: expanding a line with ruby can change its baseline.
                  const area = readingArea(anchor);
                  const sourceTop = anchor.getBoundingClientRect().top -
                    (area === document.scrollingElement ? 0 : area.getBoundingClientRect().top);
                  setOpen({ note, anchor, slot, sourceTop });
                }
              }}>※{note.index}</button>
          </span>);
        } else if (footnote) {
          const count = (occurrences.get(footnote.index) ?? 0) + 1;
          occurrences.set(footnote.index, count);
          const suffix = count === 1 ? '' : '-' + count;
          cluster.push(<Fragment key={cluster.length}>
            {label}
            <sup id={'footnote-ref-' + footnote.index + suffix}>
              <a href={'#footnote-' + footnote.index} className="footnote-ref-link"
                aria-label={`脚注 ${footnote.index}、${footnote.label}`}
                onPointerEnter={e => { if (e.pointerType === 'mouse') showHover(e.currentTarget, footnote.index, footnote.text); }}
                onPointerLeave={e => { if (e.pointerType === 'mouse') closeHover(); }}
                onFocus={e => { if (e.currentTarget.matches(':focus-visible')) showHover(e.currentTarget, footnote.index, footnote.text, true); }}
                onBlur={closeHover}
                onDoubleClick={editExplanation ? e => {
                  e.preventDefault();
                  if (footnoteClickTimer.current) clearTimeout(footnoteClickTimer.current);
                  editExplanation(footnote.id);
                } : undefined}
                onClick={e => {
                  if (!editExplanation || e.detail === 0) { handleFootnoteClick(e, footnote.index, footnote.text); return; }
                  e.preventDefault();
                  if (footnoteClickTimer.current) clearTimeout(footnoteClickTimer.current);
                  const anchor = e.currentTarget;
                  footnoteClickTimer.current = setTimeout(() => { if (anchor.isConnected) anchor.click(); }, 450);
                }}>
                [{footnote.index}]
              </a>
            </sup>
          </Fragment>);
        }
      }
      flush();
      plain(text.slice(cursor));
      return nodes;
    };

    const formatted = !!formatHeaderLength(body);
    const renderFormatted = (text: string) => {
      if (!formatted) return renderInline(text);
      const source = FORMAT_HEADER + '\n' + text;
      const base = FORMAT_HEADER.length + 1;
      const renderRange = (start: number, end: number, spans: FormatSpan[]): React.ReactNode => {
        const result: React.ReactNode[] = [];
        let cursor = start;
        for (const span of spans) {
          if (span.start < start || span.end > end) continue;
          if (cursor < span.start) result.push(<Fragment key={cursor}>{renderInline(source.slice(cursor, span.start))}</Fragment>);
          const inner = renderRange(span.bodyStart, span.bodyEnd, span.children);
          const tag = span.kind === '大見出し' ? 'h1' : span.kind === '中見出し' ? 'h2' : span.kind === '小見出し' ? 'h3' : null;
          if (tag) result.push(React.createElement(tag, { key: span.start, className: 'manuscript-heading' }, inner));
          else if (isBlockKind(span.kind)) result.push(<div key={span.start} className={'manuscript-block manuscript-' + span.kind.slice(4)}>{inner}</div>);
          else result.push(<span key={span.start} className={'manuscript-inline manuscript-' + span.kind}>{inner}</span>);
          cursor = span.end;
        }
        if (cursor < end) result.push(<Fragment key={cursor}>{renderInline(source.slice(cursor, end))}</Fragment>);
        return result;
      };
      return renderRange(base, source.length, formatSpans(source));
    };

    const renderList = (rows: ListRow[]): React.ReactNode => {
      const Tag = rows[0].ordinal === undefined ? 'ul' : 'ol';
      return <Tag className="manuscript-list" role="list">
        {rows.map(row => <li key={row.start}>
          <span className="list-marker">{row.marker}</span>
          <div>{renderFormatted(row.text)}{row.children.length > 0 && renderList(row.children)}</div>
        </li>)}
      </Tag>;
    };
    const renderParagraph = (text: string, className?: string, style?: React.CSSProperties) => {
      // Splitting a multi-line emphasis span would expose its raw delimiters.
      const candidates = manuscriptLists(text).filter(r => !r.warning);
      const base = FORMAT_HEADER.length + 1;
      const spans = candidates.length && formatted ? formatSpans(FORMAT_HEADER + '\n' + text) : [];
      let index = 0;
      const runs = candidates.filter(run => {
        while (spans[index] && spans[index].end <= base + run.start) index++;
        for (let i = index; i < spans.length && spans[i].start < base + run.end; i++) {
          if (text.slice(spans[i].start - base, spans[i].end - base).includes('\n')) return false;
        }
        return true;
      });
      if (!runs.length) return <p className={className} style={style}>{renderFormatted(text)}</p>;
      const parts: React.ReactNode[] = [];
      let cursor = 0;
      const prose = (end: number) => {
        if (cursor < end) parts.push(<p key={'p' + cursor}>{renderFormatted(text.slice(cursor, end))}</p>);
      };
      for (const run of runs) {
        prose(run.start - 1);
        parts.push(<Fragment key={run.start}>{renderList(run.rows)}</Fragment>);
        cursor = run.end + 1;
      }
      prose(text.length);
      return <div className={'list-paragraph ' + (className ?? '')} style={style}>{parts}</div>;
    };

    const renderDocument = (documentText: string): React.ReactNode | null => {
      // Render block markers across paragraph boundaries before splitting
      // ordinary text, so multiline quotations remain a single block.
      if (formatted) {
        const source = FORMAT_HEADER + '\n' + documentText;
        const base = FORMAT_HEADER.length + 1;
        const spans = formatSpans(source);
        const blocks = spans.filter(s => isBlockKind(s.kind));
        if (blocks.length) {
          const result: React.ReactNode[] = [];
          let cursor = base;
          const paragraphs = (text: string, key: number) => {
            const pieces = text.split(/(\n{2,})/);
            let gap = 0;
            return pieces.map((piece, i) => {
              if (/^\n{2,}$/.test(piece)) { gap = piece.length - 1; return null; }
              if (!piece) return null;
              const n = gap; gap = 0;
              return <Fragment key={key + ':' + i}>{renderParagraph(piece, 'gyoukan', n ? { marginTop: 'calc(' + n + ' * 1lh)' } : undefined)}
                {margins.length > 0 && <div className="margin-slot" />}</Fragment>;
            });
          };
          for (let index = 0; index < blocks.length; index++) {
            const span = blocks[index];
            result.push(...paragraphs(source.slice(cursor, span.start), cursor));
            const inner = source.slice(span.bodyStart, span.bodyEnd).replace(/^\n|\n$/g, '');
            const next = blocks[index + 1];
            // Only an immediately following source belongs to the quotation.
            if (span.kind === 'ari:引用' && next?.kind === 'ari:出典' &&
                /^\r?\n?$/u.test(source.slice(span.end, next.start))) {
              const attribution = source.slice(next.bodyStart, next.bodyEnd).replace(/^\n|\n$/g, '');
              result.push(<Fragment key={span.start}>
                <figure className="manuscript-quotation">
                  <blockquote className="manuscript-引用">{paragraphs(inner, span.bodyStart)}</blockquote>
                  <figcaption className="manuscript-出典">{paragraphs(attribution, next.bodyStart)}</figcaption>
                </figure>
                {margins.length > 0 && <div className="margin-slot" />}
              </Fragment>);
              cursor = next.end;
              index++;
              continue;
            }
            const tag = span.kind === '大見出し' ? 'h1' : span.kind === '中見出し' ? 'h2' : span.kind === '小見出し' ? 'h3' : null;
            if (tag) result.push(<Fragment key={span.start}>{React.createElement(tag, { className: 'manuscript-heading' }, renderFormatted(inner))}
              {margins.length > 0 && <div className="margin-slot" />}</Fragment>);
            else result.push(<Fragment key={span.start}><div className={'manuscript-block manuscript-' + span.kind.slice(4)}>{paragraphs(inner, span.bodyStart)}</div>
              {margins.length > 0 && <div className="margin-slot" />}</Fragment>);
            cursor = span.end;
          }
          result.push(...paragraphs(source.slice(cursor), cursor));
          return result;
        }
      }
      return null;
    };
    if (!segmentBody) {
      const document = renderDocument(mainContent);
      if (document) return document;
      // Keep the number of empty lines between paragraphs in the display.
      const parts = mainContent.split(/(\n{2,})/);
      let gap = 0;
      let paragraph = 0;
      return parts.map((part, idx) => {
        if (/^\n{2,}$/.test(part)) {
          if (idx === parts.length - 2 && parts[idx + 1] === '') {
            return <div key={idx} aria-hidden="true" style={{ height: `calc(${part.length - 1} * 1lh)` }} />;
          }
          gap = paragraph === 0 ? part.length : part.length - 1;
          return null;
        }
        if (!part) return null;
        const index = paragraph++;
        const blankLines = gap;
        gap = 0;
        return <Fragment key={idx}>
          {renderParagraph(part, index > 0 ? 'gyoukan' : undefined,
            blankLines ? { marginTop: `calc(${blankLines} * 1lh)` } : undefined)}
          {margins.length > 0 && <div className="margin-slot" />}
        </Fragment>;
      });
    }

    let fragmentIndex = 0;
    return segmentBody(formatted ? FORMAT_HEADER + '\n' + mainContent : mainContent).map((segment, index) => {
      if (segment.type === 'break') {
        return <div key={`break-${index}`} className="reader-fragment-break" aria-hidden="true"
          style={{ height: `calc(${Math.max(1, (segment.breakCount ?? 2) - 1)} * 1lh)` }} />;
      }

      fragmentIndex += 1;
      const currentFragmentIndex = fragmentIndex;
      const isBookmarked = bookmarkedFragmentIndex === currentFragmentIndex;
      return (
        <section
          key={`fragment-${index}`}
          className="reader-fragment"
          id={`reader-fragment-${currentFragmentIndex}`}
          tabIndex={-1}
          aria-label={`本文断片 ${currentFragmentIndex}`}
        >
          {renderDocument(stripFragmentBoundaryLineFeeds(segment.text)) ?? renderParagraph(stripFragmentBoundaryLineFeeds(segment.text))}
          {margins.length > 0 && <div className="margin-slot" />}
          {onBookmarkToggle ? (
            <button
              type="button"
              className={`reader-fragment-index reader-fragment-bookmark${isBookmarked ? ' is-bookmarked' : ''}`}
              data-fragment-index={currentFragmentIndex}
              aria-label={isBookmarked ? `断片 ${currentFragmentIndex} のしおりを外す` : `断片 ${currentFragmentIndex} をしおりにする`}
              aria-pressed={isBookmarked}
              onClick={() => onBookmarkToggle(currentFragmentIndex,
                annotationSummary(FORMAT_HEADER + '\n' + segment.text).replace(/\s/gu, '').slice(0, 80))}
            >
              {currentFragmentIndex}
            </button>
          ) : (
            <span className="reader-fragment-index" aria-hidden="true">{currentFragmentIndex}</span>
          )}
        </section>
      );
    });
  }, [
    mainContent, body,
    editExplanation,
    footnotes,
    margins,
    wide,
    open,
    handleFootnoteClick, showHover, closeHover,
    segmentBody,
    bookmarkedFragmentIndex,
    onBookmarkToggle,
  ]);

  // Measure native group ruby before falling back to a stacked, intact reading.
  const [wideRuby, setWideRuby] = React.useState(false);
  React.useLayoutEffect(() => {
    const host = root.current;
    if (!host) return;
    const fit = () => {
      const groups = Array.from(host.querySelectorAll<HTMLElement>('ruby,.novel-dash-run'));
      for (const el of groups) el.classList.remove('stacked-ruby','wrap-dash');
      const wide = groups.filter(el => {
        const line = el.closest('p, li, aside, .note-text, .manuscript-heading, .article-paragraphs') || host;
        const block = line.clientWidth ? line : line.parentElement || host;
        const style = getComputedStyle(block);
        const room = block.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const width = Math.max(el.getBoundingClientRect().width, el.querySelector('rt')?.getBoundingClientRect().width || 0);
        const unit = el.closest('.note-unit');
        const reserve = unit ? (unit.querySelector('sup,button')?.getBoundingClientRect().width || 0) : 0;
        return room > 0 && width + reserve > room;
      });
      for (const el of wide) el.classList.add(el.tagName==='RUBY'?'stacked-ruby':'wrap-dash');
      setWideRuby(wide.some(el=>el.tagName==='RUBY'));
    };
    const observer = new ResizeObserver(fit);
    observer.observe(host);
    fit();
    document.fonts.addEventListener('loadingdone', fit);
    return () => { observer.disconnect(); document.fonts.removeEventListener('loadingdone', fit); };
  }, [content, segmentBody, activeMargin, activeTooltip, indentMode]);

  // Center a corrected line even on a horizontally panned proof.
  React.useLayoutEffect(() => {
    if (!previewPosition || !root.current) return;
    let second = 0, retry = 0;
    const pane = root.current.closest<HTMLElement>('.draft-proof');
    const center = (rect:DOMRect) => {
      if (pane && pane.scrollWidth > pane.clientWidth) {
        const viewport = pane.getBoundingClientRect();
        if (rect.left < viewport.left || rect.right > viewport.right)
          pane.scrollLeft += rect.left - viewport.left - pane.clientWidth / 2;
      }
      window.scrollBy({ top: rect.top - innerHeight / 2, behavior: 'instant' });
    };
    const initialY=window.scrollY;
    const frame = requestAnimationFrame(() => { second = requestAnimationFrame(() => {
    if (window.scrollY!==initialY) return;
    const source = content.replace(/\r\n?/g, '\n');
    const fields = noteFields(source);
    const field = fields.find((f, i) => previewPosition.offset >= f.start &&
      previewPosition.offset < (fields[i + 1]?.start ?? source.length + 1));
    if (field) {
      const margin = margins.find(n => n.id === field.key && n.index === previewPosition.marginIndex)
        ?? margins.find(n => n.id === field.key);
      const foot = footnotes.find(n => n.id === field.key);
      const target = foot ? root.current?.querySelector<HTMLElement>('#footnote-' + foot.index)
        : margin ? root.current?.querySelector<HTMLElement>('.margin-rail [data-margin-index="' + margin.index + '"]') : null;
      const fallback = margin ? root.current?.querySelector<HTMLElement>(`.margin-source[data-margin-index="${margin.index}"] .margin-anchor`) : null;
      const reveal = target && target.getClientRects().length ? target : fallback;
      if (reveal) {
        if (reveal === fallback && fallback && !wide && open?.anchor !== fallback) {
          reveal.scrollIntoView({ block: 'center', behavior: 'instant' });
          fallback.click();
          return;
        }
        const textElement = reveal.querySelector('.note-text') ?? reveal;
        const value = source.slice(field.end, fields[fields.indexOf(field) + 1]?.start ?? source.length).trimEnd();
        const text = textElement.textContent ?? '';
        const relative = Math.max(0, previewPosition.offset - field.end);
        const start = text.indexOf(value);
        if (start >= 0 && value.length) {
          let offset = start + Math.min(relative, value.length - 1);
          const walker = document.createTreeWalker(textElement, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (node.parentElement?.closest('rt,rp')) continue;
            if (offset >= (node.textContent?.length ?? 0)) { offset -= node.textContent?.length ?? 0; continue; }
            const range = document.createRange();
            range.setStart(node, offset); range.setEnd(node, offset + 1);
            const rect = range.getBoundingClientRect();
            if (rect.height) {
              if (typeof Highlight !== 'undefined' && CSS.highlights) {
                CSS.highlights.set('preview-position', new Highlight(range));
                window.setTimeout(() => CSS.highlights.delete('preview-position'), 1200);
              }
              center(rect);
              return;
            }
            break;
          }
        }
        reveal.scrollIntoView({ block: 'center', behavior: 'instant' }); highlight(reveal);
      }
      return;
    }
    const paragraphs = root.current?.querySelector('.article-paragraphs');
    if (!paragraphs) return;
    const walker = document.createTreeWalker(paragraphs, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    let displayed = '';
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest('rt,rp,button,sup')) continue;
      nodes.push(node as Text);
      displayed += node.textContent ?? '';
    }
    const offsets = previewOffsets(content, displayed);
    if (!offsets) return;
    const found = offsets.findIndex(n => n >= previewPosition.offset);
    const index = Math.min(found < 0 ? displayed.length - 1 : found, displayed.length - 1);
    if (index < 0) return;
    let cursor = 0;
    for (const node of nodes) {
      if (cursor + node.length > index) {
        const range = document.createRange();
        range.setStart(node, index - cursor);
        range.setEnd(node, Math.min(node.length, index - cursor + 1));
        let rect = range.getBoundingClientRect();
        if (!rect.height && index > cursor) {
          range.setStart(node, index - cursor - 1);
          rect = range.getBoundingClientRect();
        }
        if (typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined') {
          CSS.highlights.set('preview-position', new Highlight(range));
          window.setTimeout(() => CSS.highlights.delete('preview-position'), 1200);
        }
        if (!rect.height) {
          const parent = node.parentElement?.closest('p, section') ?? node.parentElement;
          if (parent) rect = parent.getBoundingClientRect();
        }
        if (rect.height) {
          const reveal = () => {
            if (!range.startContainer.isConnected) return;
            const bounds = rect.height && range.getBoundingClientRect().height
              ? range.getBoundingClientRect() : node.parentElement!.getBoundingClientRect();
            center(bounds);
          };
          reveal();
          // A late layout adjustment must not undo a new reading position.
          const restoredY=window.scrollY;
          retry=window.setTimeout(()=>{if(window.scrollY===restoredY) reveal();},100);
        }
        break;
      }
      cursor += node.length;
    }
    }); });
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(second); window.clearTimeout(retry); };
  }, [previewPosition, content, open, wide, footnotes, margins]);

  const touch = useRef(false);
  const lastTap = useRef<{ target: EventTarget; time: number; x: number; y: number } | null>(null);
  const editText = onPreviewEdit ? (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as Element;
    if (target.closest('a,button,rt,rp,.margin-source,input,textarea')) return;
    const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null; caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
    const range = doc.caretRangeFromPoint?.(event.clientX, event.clientY);
    const point = range ? { node: range.startContainer, offset: range.startOffset } : (() => {
      const p = doc.caretPositionFromPoint?.(event.clientX, event.clientY);
      return p ? { node: p.offsetNode, offset: p.offset } : null;
    })();
    if (!point || point.node.nodeType !== Node.TEXT_NODE) return;
    const walker = document.createTreeWalker(event.currentTarget, NodeFilter.SHOW_TEXT);
    let displayed = '', position = -1;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest('rt,rp,button,sup')) continue;
      if (node === point.node) position = displayed.length + point.offset;
      displayed += node.textContent ?? '';
    }
    if (position < 0) return;
    const offsets = previewOffsets(content, displayed);
    if (offsets && offsets[position] !== undefined) onPreviewEdit(offsets[position]);
  } : undefined;

  return (
    <div ref={root} className={margins.length ? 'footnote-container has-margins' : 'footnote-container'}>
      {preview && wideRuby && <div className="annotation-warnings" role="status">長いルビを上下に分けて表示しています。必要に応じて読みのまとまりごとにルビを付けてください。</div>}
      {preview && warnings.length > 0 && <div className="annotation-warnings" role="alert">
        <strong>注釈に確認が必要な箇所が{warnings.length}件あります</strong>
        <ul>{warnings.map(issue => <li key={issue.start + issue.message}>
          <b>{issue.line}行目　</b>{issue.message}
          {onEditNote && <div>
            <button type="button" className="classic-button" onClick={() => onEditNote({ start: issue.start, end: issue.end })}>
              {issue.inBody ? '本文の該当箇所へ' : '説明文の入力箇所へ'}
            </button>
            {issue.addKey && <button type="button" className="classic-button"
              onClick={() => onEditNote(issue)}>説明欄を追加</button>}
          </div>}
        </li>)}</ul>
      </div>}
      <div className="article-paragraphs" onDoubleClick={editText}
        onPointerDown={onPreviewEdit ? event => {
          touch.current = event.pointerType === 'touch' && event.isPrimary;
          if (!touch.current) lastTap.current = null;
        } : undefined}
        onClick={editText ? event => {
          // Mobile WebKit can send two single clicks without a dblclick.
          if (!touch.current || event.detail !== 1) return;
          const previous = lastTap.current;
          const { target, clientX: x, clientY: y, timeStamp: time } = event;
          if (previous && previous.target === target && time - previous.time < 350 &&
              Math.hypot(x - previous.x, y - previous.y) < 20) {
            lastTap.current = null;
            editText(event);
          } else lastTap.current = { target, x, y, time };
        } : undefined}>
        {bodyNodes}
      </div>

  {margins.length > 0 && <MarginRail notes={margins} onVisibility={setWide} onEdit={editExplanation} onReturn={handleMarginReturn} activeIndex={activeMargin} formatted={!!formatHeaderLength(body)} />}
      {open && <MarginLayer key={open.note.index} current={open} dismiss={dismiss} close={closeNote} switching={switching} onEdit={editExplanation} formatted={!!formatHeaderLength(body)} />}

      {/* ツールチップ表示 */}
      {!masked && activeTooltip && createPortal(
        <div
          ref={tooltipRef}
          className={activeTooltip.anchor.closest('.ryuseigai-shell') ? 'footnote-tooltip note-dark' : 'footnote-tooltip'}
          role="region" aria-label={'脚注 ' + activeTooltip.index + ' ' + (footnotes.find(n => n.index === activeTooltip.index)?.label ?? '')}
          onPointerEnter={e => { if (e.pointerType === 'mouse') clearHover(); }}
          onPointerLeave={e => { if (e.pointerType === 'mouse') closeHover(); }}
          onFocus={clearHover} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) closeHover(); }}
        >
          <div className="footnote-tooltip-header">
            <span>[{activeTooltip.index}] {footnotes.find(n => n.index === activeTooltip.index)?.label}</span>
            <button type="button" onClick={() => {
              highlightSource(activeTooltip.anchor.parentElement!);
              setActiveTooltip(null);
            }} aria-label="閉じる">×</button>
          </div>
          <div className="footnote-tooltip-body" onDoubleClick={editExplanation ? e => {
            if (!(e.target as Element).closest('a')) {
              const note = footnotes.find(n => n.index === activeTooltip.index);
              if (note) editExplanation(note.id, e.currentTarget, e.clientX, e.clientY);
            }
          } : undefined}>
            {renderNoteText(activeTooltip.text, !!formatHeaderLength(body))}
          </div>
        </div>, document.body
      )}
      
      {footnotes.length > 0 && (
        <div className="footnote-section">
          <p className="footnote-heading">脚注</p>
          <ol className="footnote-list">
            {footnotes.map(note => (
              <li key={note.index} id={`footnote-${note.index}`} className={activeFootnote === note.index ? 'note-current' : undefined}>
                <a href={`#footnote-ref-${note.index}`} className="note-return note-return-heading"
                  aria-label={`脚注 ${note.index}、${note.label} の本文に戻る`} title="本文に戻る"
                  onClick={event => {
                    handleFootnoteReturn(event, note.index);
                  }}><span className="note-marker">[{note.index}]</span><span className="note-caption">{note.label}</span></a>{' '}
                {editExplanation && <button className="note-edit-control" type="button" title="脚注を編集"
                  aria-label={`脚注 ${note.index}、${note.label} を編集`}
                  onClick={event => editExplanation(note.id, undefined, event.clientX, event.clientY)}>✎</button>}{' '}
                <span className="note-text" onDoubleClick={editExplanation ? e => {
                  if (!(e.target as Element).closest('a')) editExplanation(note.id, e.currentTarget, e.clientX, e.clientY);
                } : undefined}>{renderNoteText(note.text, !!formatHeaderLength(body))}</span>
                {activeFootnote === note.index && (
                  <button type="button" className="note-return note-return-tail"
                    aria-label={`脚注 ${note.index} の本文に戻る`} title="本文に戻る"
                  onClick={event => handleFootnoteReturn(event, note.index)}>↩ 本文へ</button>
                )}

              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
});

import PDFDocument, * as PDFKitModule from 'pdfkit';
import { create as createFont } from 'fontkit';
import { formatHeaderLength, formatHiddenRanges, formatSpans, noteReferences, parseNotes, rubyToken, type FormatKind } from '../components/FootnoteRenderer';

export type JournalManuscript = {
  title: string;
  author?: string;
  description?: string;
  body: string;
  authorMessage?: string;
};

type Note = { id: string; index: number; text: string; kind: 'foot' | 'side' };
type Reference = { offset: number; note: Note };
type Style = { start: number; end: number; kind: FormatKind };
type Paragraph = { text: string; kind: 'body' | 'heading' | 'subheading' | 'minor' | 'quote' | 'title' | 'meta';
  refs: Reference[]; styles?: Style[] };
type Line = { text: string; x: number; size: number; height: number; refs: Note[]; styles: Style[]; spacing?: number };
type PendingNote = { note: Note; lines: string[]; offset: number };
type PlacedLine = { text: string; x: number; y: number; size: number; styles?: Style[]; spacing?: number };
type Page = {
  body: PlacedLine[];
  foot: string[];
  side: PlacedLine[];
  y: number;
  sideY: number;
  feet: Set<string>;
};

// PDFKit exports LineWrapper. Its Unicode line breaking is also used by text().
// The adapter only collects its lines so that references can be placed on the
// same page. It does not implement character measurement or line breaking.
type Wrapper = {
  on(event: 'line', callback: (text: string) => void): Wrapper;
  wrap(text: string, options: { width: number; height: number; indent: number }): void;
};
const LineWrapper = (PDFKitModule as unknown as {
  LineWrapper: new (doc: PDFKit.PDFDocument, options: { width: number; height: number; indent: number }) => Wrapper;
}).LineWrapper;

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const LEFT = 54;
const RIGHT = 48;
const TOP = 66;
const BOTTOM = 782;
export type JournalProfile = 'current' | 'standard' | 'readable';
export type JournalLayoutSettings = {
  body: number; note: number; title: number; heading: number; subheading: number; minor: number; meta: number;
  bodyLeading: number; noteLeading: number; sideWidth: number; sideGap: number;
  left: number; right: number; top: number; bottom: number; justify: boolean;
};
const mm = (value: number) => value * 72 / 25.4;
// Print dimensions are in PDF points. Profiles remain internal until a settings UI is added.
export const journalProfiles = {
  current: { body: 11, note: 8.5, title: 19, heading: 15, subheading: 13, minor: 12, meta: 10,
    bodyLeading: 18, noteLeading: 13, sideWidth: 112, sideGap: 16, left: LEFT, right: RIGHT, top: TOP, bottom: BOTTOM, justify: false },
  standard: { body: 12.5, note: 11, title: 20, heading: 16, subheading: 14, minor: 13, meta: 11.5,
    bodyLeading: 20, noteLeading: 17, sideWidth: mm(47), sideGap: mm(6), left: mm(20), right: mm(18), top: mm(23), bottom: 841.89 - mm(23), justify: true },
  readable: { body: 14, note: 12, title: 22, heading: 18, subheading: 16, minor: 14.5, meta: 12.5,
    bodyLeading: 24, noteLeading: 20, sideWidth: mm(50), sideGap: mm(6), left: mm(20), right: mm(18), top: mm(23), bottom: 841.89 - mm(23), justify: true },
} satisfies Record<JournalProfile, JournalLayoutSettings>;
type Profile = JournalLayoutSettings;
const FOOT_MAX = 14;
const FOOT_RULE_GAP = 12;

const rubyText = (text: string) => text.replace(rubyToken, '$1（$2）').replace(/\u00ad/g, '');

// Project the same annotation syntax used by the reader. Unresolved markers
// remain in the text, just as they do in the reader.
export function journalParagraphs(input: JournalManuscript): Paragraph[] {
  const parsed = parseNotes(input.body);
  const source = parsed.body;
  const feet = new Map(parsed.footnotes.map(n => [n.id, n]));
  let marginIndex = 0;
  const edits: { start: number; end: number; text: string; note?: Note }[] = [];
  for (const [start, end] of formatHiddenRanges(source)) edits.push({ start, end, text: '' });
  for (const ref of noteReferences(source)) {
    const foot = feet.get(ref.key);
    const side = parsed.margins[marginIndex];
    const margin = side?.id === ref.key ? side : undefined;
    const found = margin ?? foot;
    if (!found) continue;
    if (margin) marginIndex++;
    const note: Note = { id: margin ? 'side-' + margin.index : ref.key, index: found.index,
      text: rubyText(found.text), kind: margin ? 'side' : 'foot' };
    edits.push({ start: ref.start, end: ref.end, text: rubyText(ref.term ?? ''), note });
  }
  edits.sort((a, b) => a.start - b.start);
  const result: Paragraph[] = [];
  const add = (text: string, kind: Paragraph['kind']) => {
    for (const line of rubyText(text).split(/\r\n?|\n/u)) result.push({ text: line, kind, refs: [] });
  };
  if (input.title.trim()) add(input.title.trim(), 'title');
  if (input.author?.trim()) add(input.author.trim(), 'meta');
  if (input.description?.trim()) add(input.description.trim(), 'meta');
  if (result.length) result.push({ text: '', kind: 'meta', refs: [] });

  const headings = formatSpans(source);
  const ranges: { start: number; end: number; kind: FormatKind }[] = [];
  const visit = (spans: ReturnType<typeof formatSpans>) => spans.forEach(s => {
    ranges.push({ start: s.bodyStart, end: s.bodyEnd, kind: s.kind });
    visit(s.children);
  });
  visit(headings);
  let cursor = 0;
  let paragraph: Paragraph = { text: '', kind: 'body', refs: [] };
  const append = (text: string, start: number) => {
    const pieces = rubyText(text).split('\n');
    let sourceAt = start;
    pieces.forEach((piece, i) => {
      if (i) {
        result.push(paragraph);
        paragraph = { text: '', kind: 'body', refs: [] };
      }
      const active = ranges.filter(r => sourceAt < r.end && sourceAt + piece.length > r.start);
      for (const range of active) {
        if (range.kind === '大見出し') paragraph.kind = 'heading';
        else if (range.kind === '中見出し') paragraph.kind = 'subheading';
        else if (range.kind === '小見出し') paragraph.kind = 'minor';
        else if (range.kind.startsWith('ari:')) paragraph.kind = 'quote';
        else if (piece) (paragraph.styles ??= []).push({
          start: paragraph.text.length, end: paragraph.text.length + piece.length, kind: range.kind,
        });
      }
      paragraph.text += piece;
      sourceAt += piece.length + 1;
    });
  };
  for (const edit of edits) {
    if (edit.start < cursor) continue;
    append(source.slice(cursor, edit.start), cursor);
    append(edit.text, edit.start);
    if (edit.note) {
      paragraph.refs.push({ offset: paragraph.text.length, note: edit.note });
      paragraph.text += edit.note.kind === 'foot' ? '[' + edit.note.index + ']' : '[傍' + edit.note.index + ']';
    }
    cursor = edit.end;
  }
  append(source.slice(cursor), cursor);
  if (paragraph.text || !result.length) result.push(paragraph);
  if (input.authorMessage?.trim()) {
    result.push({ text: '', kind: 'meta', refs: [] });
    add('作者の言葉', 'heading');
    add(input.authorMessage.trim(), 'body');
  }
  // The header is removed by formatHiddenRanges. Keep this assertion close to
  // the projection so changes to the reader's header cannot expose it.
  if (formatHeaderLength(source) && result.some(p => p.text.includes('［＃ari:組版V1］'))) {
    throw new Error('組版指定を読み取れませんでした。');
  }
  return result;
}

function wrap(doc: PDFKit.PDFDocument, text: string, width: number, size: number, indent = 0) {
  if (!text) return [] as { text: string; x: number; end: number }[];
  doc.fontSize(size);
  doc.x = 0;
  doc.y = 0;
  const options = { width, height: 1e8, indent };
  const wrapper = new LineWrapper(doc, options);
  const lines: { text: string; x: number; end: number }[] = [];
  let offset = 0;
  wrapper.on('line', line => {
    const at = text.indexOf(line, offset);
    if (at < 0) throw new Error('PDFKit の改行結果を原稿に対応付けできませんでした。');
    offset = at + line.length;
    lines.push({ text: line, x: doc.x, end: offset });
    doc.y += doc.currentLineHeight(true);
  });
  wrapper.wrap(text, options);
  return lines;
}

function noteLines(doc: PDFKit.PDFDocument, note: Note, width: number, profile: Profile) {
  const prefix = note.kind === 'foot' ? '[' + note.index + '] ' : '傍' + note.index + '　';
  return (prefix + note.text).split('\n').flatMap(line => {
    const rows = wrap(doc, line, width, profile.note).map(row => row.text.trimEnd());
    return rows.length ? rows : [''];
  });
}

function takeFoot(incoming: PendingNote[], fresh: PendingNote[], referenced = new Set<string>()) {
  const notes = [...incoming, ...fresh];
  // Every new reference gets its first note line on the reference page.
  // Remaining space is shared with continuations in source order.
  const counts = notes.map((n, i) => i < incoming.length ? Number(referenced.has(n.note.id)) : 1);
  const reserved = notes.reduce((n, note, i) => n + counts[i] + (counts[i] && note.offset ? 1 : 0), 0);
  let space = Math.max(FOOT_MAX, reserved + 2) - reserved;
  for (let i = 0; i < notes.length && space; i++) {
    const note = notes[i];
    const header = note.offset && !counts[i] ? 1 : 0;
    if (space <= header) continue;
    const count = Math.min(note.lines.length - note.offset - counts[i], space - header);
    if (count > 0) { counts[i] += count; space -= count + header; }
  }
  const rows: string[] = [];
  const pending: PendingNote[] = [];
  notes.forEach((note, i) => {
    if (counts[i] && note.offset) rows.push('[' + note.note.index + ']（続き）');
    rows.push(...note.lines.slice(note.offset, note.offset + counts[i]));
    const offset = note.offset + counts[i];
    if (offset < note.lines.length) pending.push({ ...note, offset });
  });
  return { rows, pending };
}

function bodyLimit(footCount: number, profile: Profile) {
  return profile.bottom - (footCount ? footCount * profile.noteLeading + FOOT_RULE_GAP : 0);
}

// Page placement is limited to coordinating already wrapped PDFKit lines.
// Long notes continue on following pages and never cover the body or each other.
function paginate(doc: PDFKit.PDFDocument, paragraphs: Paragraph[], hasSide: boolean, profile: Profile) {
  const { left: LEFT, top: TOP, bottom: BOTTOM, sideWidth: SIDE_W, sideGap: SIDE_GAP,
    note: NOTE_SIZE, noteLeading: NOTE_LEADING } = profile;
  const bodyWidth = PAGE_W - LEFT - profile.right - (hasSide ? SIDE_W + SIDE_GAP : 0);
  const pages: Page[] = [];
  let footQueue: PendingNote[] = [];
  const sideQueue: PendingNote[] = [];
  let pageIncoming: PendingNote[] = [];
  let pageFresh: PendingNote[] = [];
  const cache = new Map<string, string[]>();
  const getLines = (note: Note) => {
    if (!cache.has(note.id)) cache.set(note.id, noteLines(doc, note, note.kind === 'foot' ? bodyWidth : SIDE_W, profile));
    return cache.get(note.id)!;
  };
  const fillSide = (page: Page, anchor: number) => {
    page.sideY = Math.max(page.sideY, anchor);
    while (sideQueue.length && page.sideY + NOTE_LEADING <= BOTTOM) {
      const n = sideQueue[0];
      if (n.offset === 0 && page.side.length) page.sideY += 5;
      if (n.offset && page.sideY + 2 * NOTE_LEADING <= BOTTOM) {
        page.side.push({ text: '傍' + n.note.index + '（続き）', x: LEFT + bodyWidth + SIDE_GAP, y: page.sideY, size: NOTE_SIZE });
        page.sideY += NOTE_LEADING;
      }
      while (n.offset < n.lines.length && page.sideY + NOTE_LEADING <= BOTTOM) {
        page.side.push({ text: n.lines[n.offset++], x: LEFT + bodyWidth + SIDE_GAP, y: page.sideY, size: NOTE_SIZE });
        page.sideY += NOTE_LEADING;
      }
      if (n.offset === n.lines.length) sideQueue.shift();
      else break;
    }
  };
  const newPage = () => {
    const page: Page = { body: [], foot: [], side: [], y: TOP, sideY: TOP, feet: new Set() };
    pageIncoming = footQueue;
    pageFresh = [];
    const foot = takeFoot(pageIncoming, pageFresh);
    page.foot = foot.rows;
    footQueue = foot.pending;
    fillSide(page, TOP);
    pages.push(page);
    return page;
  };
  let page = newPage();
  const place = (line: Line) => {
    for (;;) {
      const ids = new Set(page.feet);
      const newFeet = line.refs.filter(n => {
        if (n.kind !== 'foot' || ids.has(n.id)) return false;
        ids.add(n.id);
        return true;
      });
      const fresh = [...pageFresh, ...newFeet
        .filter(note => !pageIncoming.some(p => p.note.id === note.id))
        .map(note => ({ note, lines: getLines(note), offset: 0 }))];
      const foot = newFeet.length ? takeFoot(pageIncoming, fresh, ids) : { rows: page.foot, pending: footQueue };
      if (page.y + line.height <= bodyLimit(foot.rows.length, profile) || !page.body.length) {
        page.foot = foot.rows;
        footQueue = foot.pending;
        pageFresh = fresh;
        newFeet.forEach(n => page.feet.add(n.id));
        const y = page.y;
        page.body.push({ text: line.text, x: LEFT + line.x, y, size: line.size, styles: line.styles,
          spacing: line.spacing });
        page.y += line.height;
        const sides = line.refs.filter(n => n.kind === 'side');
        sideQueue.push(...sides.map(note => ({ note, lines: getLines(note), offset: 0 })));
        if (sides.length) fillSide(page, y);
        break;
      }
      page = newPage();
    }
  };
  for (const paragraph of paragraphs) {
    if (!paragraph.text.trim()) {
      if (page.body.length) page.y = Math.min(BOTTOM, page.y + 8);
      continue;
    }
    const size = paragraph.kind === 'body' || paragraph.kind === 'quote' ? profile.body : profile[paragraph.kind];
    const height = paragraph.kind === 'body' || paragraph.kind === 'quote' ? profile.bodyLeading :
      profile === journalProfiles.current ? ({ title: 29, heading: 24, subheading: 21, minor: 19, meta: 16 })[paragraph.kind] : Math.ceil(size * 1.5);
    const indent = paragraph.kind === 'body' && !/^[\s　]/u.test(paragraph.text) ? profile.body : 0;
    const inset = paragraph.kind === 'quote' ? 18 : 0;
    let rows = wrap(doc, paragraph.text, bodyWidth - inset * 2, size, indent);
    if (profile.justify && ['heading', 'subheading', 'minor', 'title'].includes(paragraph.kind)) {
      // Ask PDFKit to rewrap slightly earlier when a heading ends in a very short line.
      for (let reduction = 1; rows.length > 1 && [...rows[rows.length - 1].text.trim()].length < 4 && reduction <= 4; reduction++) {
        rows = wrap(doc, paragraph.text, bodyWidth - inset * 2 - size * reduction, size, indent);
      }
    }
    if (profile.justify && ['heading', 'subheading', 'minor', 'title'].includes(paragraph.kind) &&
      page.body.length && page.y + rows.length * height + 2 * profile.bodyLeading + 6 > bodyLimit(page.foot.length, profile)) {
      page = newPage();
    }
    let refIndex = 0;
    let start = 0;
    for (const [rowIndex, row] of rows.entries()) {
      const refs: Note[] = [];
      while (refIndex < paragraph.refs.length && paragraph.refs[refIndex].offset < row.end) {
        refs.push(paragraph.refs[refIndex++].note);
      }
      const styles = (paragraph.styles ?? []).filter(s => s.start < row.end && s.end > start)
        .map(s => ({ ...s, start: Math.max(0, s.start - start), end: Math.min(row.text.trimEnd().length, s.end - start) }));
      const text = row.text.trimEnd();
      // Limit expansion to a small fraction of an em. PDFKit measures and draws the text.
      const gaps = [...text].length - 1;
      const width = bodyWidth - inset * 2 - row.x;
      doc.fontSize(size);
      const spare = width - doc.widthOfString(text);
      const spacing = profile.justify && ['body', 'quote'].includes(paragraph.kind) &&
        rowIndex < rows.length - 1 && gaps > 0 && spare > 0
        ? Math.min(spare / gaps, size * 0.12) : 0;
      place({ text, x: row.x + inset, size, height, refs, styles, spacing });
      start = row.end;
    }
    if (refIndex !== paragraph.refs.length) throw new Error('注の参照位置を配置できませんでした。');
    page.y += ['heading', 'subheading', 'minor', 'title'].includes(paragraph.kind) ? 6 : 3;
  }
  while (footQueue.length || sideQueue.length) page = newPage();
  return { pages, bodyWidth };
}

export async function createJournalPdf(input: JournalManuscript, fontBytes: Uint8Array,
  options: { profile?: JournalProfile; mediumFont?: Uint8Array } = {}): Promise<Uint8Array> {
  const profile = journalProfiles[options.profile ?? 'standard'];
  const face = createFont(fontBytes as Buffer);
  if (!('hasGlyphForCodePoint' in face)) throw new Error('PDF用の書体を読み込めませんでした。');
  const paragraphs = journalParagraphs(input);
  if (options.profile !== 'current' && paragraphs.some(p => p.styles?.some(s => s.kind === '太字'))) {
    if (!options.mediumFont) throw new Error('PDF用の強調書体が必要です。');
    const medium = createFont(options.mediumFont as Buffer);
    if (!('hasGlyphForCodePoint' in medium)) throw new Error('PDF用の強調書体を読み込めませんでした。');
    for (const p of paragraphs) for (const s of p.styles ?? []) {
      if (s.kind !== '太字') continue;
      for (const ch of p.text.slice(s.start, s.end)) {
        const cp = ch.codePointAt(0)!;
        if (cp >= 32 && cp !== 0x200d && !(cp >= 0xfe00 && cp <= 0xfe0f) &&
          !(cp >= 0xe0100 && cp <= 0xe01ef) && !medium.hasGlyphForCodePoint(cp))
          throw new Error('PDF用の強調書体にない文字があります（' + ch + '）。');
      }
    }
  }
  const missing = new Set<string>();
  for (const text of [...paragraphs.map(p => p.text), ...paragraphs.flatMap(p => p.refs.map(r => r.note.text))]) {
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      if (cp < 32 || cp === 0x7f || cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f) ||
        (cp >= 0xe0100 && cp <= 0xe01ef)) continue;
      if (!face.hasGlyphForCodePoint(cp)) missing.add(ch);
    }
  }
  if (missing.size) throw new Error('PDF用書体にない文字があります（' + [...missing].slice(0, 8).join('、') + '）。原稿を確認してください。');
  const doc = new PDFDocument({ size: [PAGE_W, PAGE_H], margin: 0, font: null as unknown as string,
    info: { Title: input.title || '無題', Author: input.author || '', Creator: 'ARI Journal PDF' } });
  const chunks: Uint8Array[] = [];
  const completed = new Promise<Uint8Array>((resolve, reject) => {
    doc.on('data', (chunk: Uint8Array) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => {
      const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
      resolve(bytes);
    });
  });
  try {
    doc.font(fontBytes as Buffer);
    const hasSide = paragraphs.some(p => p.refs.some(r => r.note.kind === 'side'));
    const { pages, bodyWidth } = paginate(doc, paragraphs, hasSide, profile);
    const { left: LEFT, right: RIGHT, bottom: BOTTOM, sideGap: SIDE_GAP,
      note: NOTE_SIZE, noteLeading: NOTE_LEADING } = profile;
    const draw = (line: PlacedLine, color: string) => {
      doc.fontSize(line.size).fillColor(color);
      if (!line.styles?.length) {
        doc.text(line.text, line.x, line.y, { lineBreak: false, characterSpacing: line.spacing || 0 });
        return;
      }
      const boundaries = [...new Set([0, line.text.length, ...line.styles.flatMap(s => [s.start, s.end])])]
        .filter(n => n >= 0 && n <= line.text.length).sort((a, b) => a - b);
      let x = line.x;
      for (let i = 1; i < boundaries.length; i++) {
        const start = boundaries[i - 1], end = boundaries[i];
        const text = line.text.slice(start, end);
        const kinds = line.styles.filter(s => s.start <= start && s.end >= end).map(s => s.kind);
        const bold = kinds.includes('太字');
        const underline = kinds.some(k => k.includes('傍点'));
        doc.save();
        const medium = bold && options.profile !== 'current' && options.mediumFont;
        if (medium) doc.font(medium as Buffer);
        if (bold && options.profile === 'current') doc.lineWidth(0.25).strokeColor(color);
        doc.text(text, x, line.y, { lineBreak: false, stroke: bold && options.profile === 'current', fill: true,
          characterSpacing: line.spacing || 0, underline,
          strike: kinds.includes('取消線') });
        x += doc.widthOfString(text, { characterSpacing: line.spacing || 0 });
        doc.restore();
        doc.font(fontBytes as Buffer);
      }
    };
    pages.forEach((page, i) => {
      if (i) doc.addPage({ size: [PAGE_W, PAGE_H], margin: 0 });
      doc.font(fontBytes as Buffer);
      draw({ text: '文章アリの穴 NEO', x: LEFT, y: 30, size: profile.justify ? 10.5 : 9 }, '#555555');
      doc.strokeColor('#888888').lineWidth(0.5).moveTo(LEFT, 49).lineTo(PAGE_W - RIGHT, 49).stroke();
      page.body.forEach(line => draw(line, '#171717'));
      if (page.foot.length) {
        const y = BOTTOM - page.foot.length * NOTE_LEADING;
        doc.strokeColor('#777777').lineWidth(0.5).moveTo(LEFT, y - 6).lineTo(LEFT + Math.min(100, bodyWidth), y - 6).stroke();
        page.foot.forEach((text, j) => draw({ text, x: LEFT, y: y + j * NOTE_LEADING, size: NOTE_SIZE }, '#333333'));
      }
      if (page.side.length) {
        const x = LEFT + bodyWidth + SIDE_GAP - 7;
        doc.strokeColor('#aaaaaa').lineWidth(0.5).moveTo(x, page.side[0].y)
          .lineTo(x, page.side[page.side.length - 1].y + NOTE_LEADING - 2).stroke();
        page.side.forEach(line => draw(line, '#444444'));
      }
      const folioSize = profile.justify ? 10.5 : 9;
      doc.fontSize(folioSize);
      draw({ text: String(i + 1), x: profile.justify ? (PAGE_W - doc.widthOfString(String(i + 1))) / 2 : PAGE_W / 2 - 5,
        y: 803, size: folioSize }, '#555555');
    });
    doc.end();
    return await completed;
  } catch (error) {
    // End the stream even on a projection or layout failure.
    doc.end();
    await completed.catch(() => undefined);
    throw error;
  }
}

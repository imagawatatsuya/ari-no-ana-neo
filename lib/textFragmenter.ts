import { FORMAT_HEADER, formatHeaderLength, formatSpans, manuscriptLists } from '../components/FootnoteRenderer';

export type { TextFragment, TextFragmenterOptions } from './textFragmenterV1';
import type { TextFragment, TextFragmenterOptions } from './textFragmenterV1';

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ja', { granularity: 'grapheme' }) : null;
const graphemes = (s: string): string[] => segmenter
  ? Array.from(segmenter.segment(s), x => x.segment)
  : s.match(/\r\n|\p{Regional_Indicator}{2}|[^\p{Mark}](?:\p{Mark}|\p{Emoji_Modifier}|\uFE0F)*(?:\u200D[^\p{Mark}](?:\p{Mark}|\p{Emoji_Modifier}|\uFE0F)*)*|\p{Mark}+/gu) ?? [];
const protectedPattern = /(https:\/\/[^\s<>"']+|(?:[｜|][^｜|《》\[\]［］\r\n]+(?:《[^｜|《》\r\n]+》)?|[\[［](?![@＠^＾~])[^\[\]［］\r\n]*[\]］])?[\[［][@＠^＾][^\[\]［］\r\n]*[\]］]|[\[［]~[^\s\]|:］]+(?:\|[^\]\n］]+)?[\]］]|[｜|][^｜|《》\r\n]+《[^｜|《》\r\n]+》|「[^「」\n]{0,100}」|『[^『』\n]{0,100}』|[0-9０-９]+(?:[.,．，][0-9０-９]+)*(?:年[0-9０-９]+月(?:[0-9０-９]+日)?|時(?:[0-9０-９]+分)?|円|倍|%|％)?|[A-Za-z]+(?:['’][A-Za-z]+)*|[―—…]{2,})/gu;
const opening = /[「『（(【〔〈《]$/u;
const closing = /^[、。，．・：；？！!?」』）)\]】〕〉》々〻]/u;

// A unit is indivisible. Formatting markers have zero reading length.
type Unit = { text: string; length: number; end: string; block?: boolean };
const plainUnits = (s: string): Unit[] => {
  const out: Unit[] = [];
  const plain = (v: string) => graphemes(v).forEach(g => out.push({text:g, length:/\s/u.test(g)?0:1, end:g}));
  let cursor = 0;
  for (const m of s.matchAll(protectedPattern)) {
    plain(s.slice(cursor, m.index));
    const value = m[0];
    const visible = value.replace(/(?:\[[@＠^＾~][^\]]*\]|［[@＠^＾~][^］]*］)|《[^》]*》|[｜|]/gu,'');
    out.push({text:value, length:Math.max(1, graphemes(visible).length), end:value});
    cursor = m.index! + value.length;
  }
  plain(s.slice(cursor));
  return out;
};

export function fragmentText(input: string, options: TextFragmenterOptions = {}): TextFragment[] {
  const header = formatHeaderLength(input);
  const text = input.slice(header).replace(/\r\n?/gu, '\n').replace(/^\n+|\n+$/gu, '');
  if (!text.trim()) return [];
  const min = Math.max(1, Math.floor(options.targetMin ?? 60));
  const target = Math.max(min, Math.floor(options.targetMax ?? 160));
  const max = Math.max(target, Math.floor(options.hardMax ?? 220));
  const spans = header ? formatSpans(FORMAT_HEADER + '\n' + text) : [];
  const base = FORMAT_HEADER.length + 1;
  // Keep sibling markers together, including inline formatting inside an item.
  // Outer quotation/document spans are handled by their own recursive pass.
  const lists = manuscriptLists(text).filter(r => !r.warning);
  let listIndex = 0;
  const units: Unit[] = [];
  const appendPlain = (value: string) => {
    for (const unit of plainUnits(value)) units.push(unit);
  };
  let cursor = 0;
  for (let i=0; i<spans.length || listIndex<lists.length;) {
    const span = spans[i];
    const list = lists[listIndex];
    if (list && list.start < cursor) { listIndex++; continue; }
    if (list && (!span || list.start <= span.start-base)) {
      listIndex++;
      let after = i;
      while (after < spans.length && spans[after].end-base <= list.end) after++;
      if (after < spans.length && spans[after].start-base < list.end) continue;
      appendPlain(text.slice(cursor, list.start));
      const value = text.slice(list.start, list.end);
      units.push({ text: value, length: graphemes(value.replace(/\s/gu,'')).length, end: value, block: true });
      cursor = list.end;
      i = after;
      continue;
    }
    appendPlain(text.slice(cursor, span.start-base));
    let end = span.end;
    const next = spans[i+1];
    if (span.kind === 'ari:引用' && next?.kind === 'ari:出典' &&
        /^\n?$/u.test(text.slice(end-base,next.start-base))) { end=next.end; i++; }
    const value = text.slice(span.start-base,end-base);
    const visible = value.replace(/［＃[^］]*］/gu,'');
    if (span.kind.includes('見出し') || span.kind.startsWith('ari:')) {
      const size = graphemes(visible.replace(/\s/gu,'')).length;
      // Long quotations and documents retain their formatting in each fragment.
      if (size > max && ['ari:引用', 'ari:書簡', 'ari:作中資料'].includes(span.kind)) {
        const inner = text.slice(span.bodyStart-base, span.bodyEnd-base);
        const pieces = fragmentText(FORMAT_HEADER + '\n' + inner, options);
        const chunks: string[] = [];
        for (const piece of pieces) {
          if (piece.type === 'break') {
            if (chunks.length) chunks[chunks.length-1] += '\n'.repeat(piece.breakCount);
          } else chunks.push(piece.text);
        }
        const leading = inner.match(/^\n*/u)?.[0] ?? '';
        const trailing = inner.match(/\n*$/u)?.[0] ?? '';
        const opening = text.slice(span.start-base, span.bodyStart-base);
        const closing = text.slice(span.bodyEnd-base, span.end-base);
        const attribution = text.slice(span.end-base,end-base);
        chunks.forEach((chunk,i) => {
          const body = (i === 0 ? leading : '') + chunk + (i === chunks.length-1 ? trailing : '');
          const block = opening + body + closing + (i === chunks.length-1 ? attribution : '');
          units.push({text:block,length:graphemes(body.replace(/\s/gu,'')).length,end:block,block:true});
        });
      } else units.push({text:value,length:size,end:visible,block:true});
    } else {
      const size = graphemes(visible.replace(/\s/gu,'')).length;
      if (size > max) {
        const inner = text.slice(span.bodyStart-base, span.bodyEnd-base);
        const pieces = fragmentText(FORMAT_HEADER + '\n' + inner, options);
        const opening = text.slice(span.start-base, span.bodyStart-base);
        const closing = text.slice(span.bodyEnd-base, span.end-base);
        for (const piece of pieces) {
          if (piece.type === 'break') {
            for (let n=0; n<piece.breakCount; n++) units.push({text:'\n',length:0,end:'\n'});
          } else units.push({text:opening + piece.text + closing,length:piece.charCount,end:piece.text});
        }
      } else units.push({text:value,length:graphemes(visible.replace(/\s/gu,'')).length,end:visible});
    }
    cursor=end-base;
    i++;
  }
  appendPlain(text.slice(cursor));
  const result: TextFragment[] = [];
  let group: Unit[] = [];
  const emit = () => {
    if (!group.length) return;
    if (!group.some(u => /\S/u.test(u.text))) {
      const previous = result[result.length - 1];
      if (previous?.type === 'fragment') previous.text += group.map(u => u.text).join('');
      group = [];
      return;
    }
    let remaining = group.reduce((n,u)=>n+u.length,0);
    let start=0;
    while (start<group.length) {
      let end=start, length=0;
      const candidates: {end:number; length:number; score:number}[]=[];
      let tail = '';
      let quoteDepth = 0;
      for (;end<group.length;end++) {
        const u=group[end];
        if (length+u.length>max && end>start) break;
        length+=u.length;
        const next=group[end+1]?.end ?? '';
        if (u.length) tail=u.end;
        // Inline styles can interrupt a dialogue token. Prefer boundaries
        // outside the dialogue even when its text contains formatting.
        const visibleText = u.text.replace(/［＃[^］]*］/gu, '');
        for (const char of visibleText) {
          if (char === '「' || char === '『') quoteDepth++;
          else if ((char === '」' || char === '』') && quoteDepth) quoteDepth--;
        }
        // Keep a line feed with its preceding text, and punctuation with its word.
        if (!quoteDepth && !opening.test(tail) && !closing.test(next) && (!next || !/^\s/u.test(next))) {
          const score=/[。！？!?][」』）)]?$/u.test(tail)?3:/[、，,]$/u.test(tail)?2:1;
          candidates.push({end:end+1,length,score});
        }
      }
      if (end===group.length && remaining<=target) {
        // The remainder already fits.
      } else {
        const viable=candidates.filter(c=>c.length>=min && c.length<=max);
        const inTarget=viable.filter(c=>c.length<=target);
        const preferred=inTarget.filter(c=>c.score===3);
        const pool=preferred.length ? preferred : viable;
        const best=pool.reduce<typeof pool[number] | undefined>((a,b) => {
          if (!a) return b;
          const cost=(c:typeof a & {})=>Math.abs(target-c.length)+(3-c.score)*22;
          return cost(b)<cost(a) ? b : a;
        },undefined);
        end=best?.end ?? Math.max(start+1,end);
      }
      const selected=group.slice(start,end);
      const selectedLength=selected.reduce((n,u)=>n+u.length,0);
      result.push({type:'fragment',text:selected.map(u=>u.text).join(''),charCount:selectedLength});
      remaining-=selectedLength;
      start=end;
    }
    group=[];
  };
  for (let i=0;i<units.length;i++) {
    const u=units[i];
    if (u.text==='\n' && units[i+1]?.text==='\n') {
      let count=1;
      while (units[i+count]?.text==='\n') count++;
      emit();
      result.push({type:'break',breakCount:count});
      i+=count-1;
    } else if (u.block) {
      emit();
      result.push({type:'fragment',text:u.text,charCount:u.length});
    } else group.push(u);
  }
  emit();
  return result;
}

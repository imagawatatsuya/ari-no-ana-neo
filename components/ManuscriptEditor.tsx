import React, { forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { noteFields, noteReferences } from './FootnoteRenderer';
import { editNote, type Revision } from './AnnotationTools';
import './ManuscriptEditor.css';
import { changedNoteReferences, manuscriptIssues } from '../lib/manuscriptLint';
import { correctionPreview } from '../lib/noteCorrection';

type Location = { key: string; start: number; end: number };
type Origin = Location & { scroll: number };
type Props = {
  area: React.RefObject<HTMLTextAreaElement>;
  value: string;
  baseline?: string;
  apply: (revision: Revision) => void;
  setHint: (hint: string) => void;
  children: React.ReactNode;
};
export type EditorHandle = { firstIssue: () => void; reveal: (revision: Revision, scroll: number) => void };

function indexManuscript(text: string) {
  const fields = noteFields(text);
  const boundary = fields[0]?.start ?? text.length;
  const refs = noteReferences(text.slice(0, boundary));
  // As in the reader, prefer the first non-empty definition of each kind and name.
  const descriptions = new Map<string, Location>();
  const filled = new Set<string>();
  fields.forEach((field, i) => {
    if (!filled.has(field.key)) {
      const hasText = !!text.slice(field.end, fields[i + 1]?.start).trim();
      if (hasText || !descriptions.has(field.key)) descriptions.set(field.key, field);
      if (hasText) filled.add(field.key);
    }
  });
  return { fields, descriptions, refs, boundary };
}

// An edit before the source shifts it. An edit crossing it invalidates the
// remembered occurrence, so a deleted source cannot point at unrelated text.
function shiftOrigin(origin: Origin, previous: string, next: string) {
  if (previous.slice(0, origin.end) === next.slice(0, origin.end)) return origin;
  const shift = next.length - previous.length;
  if (origin.start + shift < 0 || previous.slice(origin.start) !== next.slice(origin.start + shift)) return null;
  return { ...origin, start: origin.start + shift, end: origin.end + shift };
}

// Use the native control's wrapping, including its per-line rounding. A div
// can drift by a whole row on long manuscripts. Never edit the live value.
function dividerPosition(box: HTMLTextAreaElement, prefix: string) {
  const probe = box.cloneNode(false) as HTMLTextAreaElement;
  probe.removeAttribute('id');
  probe.removeAttribute('name');
  probe.removeAttribute('maxlength');
  probe.classList.remove('manuscript-boundary');
  probe.tabIndex = -1;
  probe.setAttribute('aria-hidden', 'true');
  Object.assign(probe.style, {
    position: 'absolute', visibility: 'hidden', pointerEvents: 'none',
    top: '0', left: '0', height: '0', minHeight: '0', overflow: 'hidden',
    resize: 'none', paddingBlock: '0', border: 'none', width: getComputedStyle(box).width,
  });
  box.parentElement!.append(probe);
  try {
    // Retain fractional widths while accounting for borders and any scrollbar.
    probe.style.width = parseFloat(getComputedStyle(probe).width) + box.clientWidth - probe.clientWidth + 'px';
    const style = getComputedStyle(box);
    const padding = parseFloat(style.paddingTop);
    if (!prefix) return Math.round(padding / 2);
    probe.value = '字';
    const row = probe.scrollHeight;
    probe.value = prefix + '[';
    const headerTop = padding + probe.scrollHeight - row;
    // Measure the other side independently. Leave two pixels on each
    // side of the rule beyond the adjacent em boxes, even without a blank.
    probe.value = prefix.replace(/(?:\r?\n){1,2}$/, '');
    const previousBottom = padding + probe.scrollHeight;
    const leading = (row - parseFloat(style.fontSize)) / 2;
    const min = Math.ceil(previousBottom - leading + 2);
    const max = Math.floor(headerTop + leading - 3);
    const ideal = Math.round(headerTop - (/(?:\r?\n){2}$/.test(prefix) ? row / 2 : 0) - .5);
    // If dropping a trailing break changed wrapping, trust the measured
    // header and use its reserved top leading instead of the preceding row.
    return min > max ? Math.round(headerTop) : Math.max(min, Math.min(max, ideal));
  } finally {
    probe.remove();
  }
}

// Native textarea line wrapping depends on its actual scrollbar, zoom and font.
// Measure a temporary, non-interactive copy. Only paint rectangles over the editor.
function withMirror<T>(area: HTMLTextAreaElement, read: (text:Text, style:CSSStyleDeclaration, mirror:HTMLDivElement)=>T) {
  const mirror = document.createElement('div');
  const style = getComputedStyle(area);
  Object.assign(mirror.style, {
    position: 'fixed', visibility: 'hidden', pointerEvents: 'none', top: '0', left: '0',
    boxSizing: 'border-box', width: area.clientWidth + 'px', padding: style.padding,
    font: style.font, fontSize: style.fontSize, fontFamily: style.fontFamily,
    fontWeight: style.fontWeight, lineHeight: style.lineHeight, letterSpacing: style.letterSpacing,
    wordSpacing: style.wordSpacing, whiteSpace: 'pre-wrap', overflowWrap: 'break-word',
    fontVariantNumeric:style.fontVariantNumeric, textAutospace:style.getPropertyValue("text-autospace"),
    wordBreak: style.wordBreak, tabSize: style.tabSize, lineBreak: style.lineBreak,
  });
  mirror.setAttribute('aria-hidden','true');
  const text = document.createTextNode(area.value + '\u200b');
  mirror.append(text);
  document.body.append(mirror);
  try { return read(text,style,mirror); } finally { mirror.remove(); }
}

function measure(area: HTMLTextAreaElement, start: number, end: number) {
  return withMirror(area,(text,style,mirror)=>{
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, Math.max(start + 1, end));
    const base = mirror.getBoundingClientRect();
    const rects = Array.from(range.getClientRects(), r => ({
      left: r.left - base.left, top: r.top - base.top, width: r.width, height: r.height,
    }));
    const first = rects[0];
    const height = parseFloat(style.lineHeight);
    return { rects, height, y: first ? first.top - (height - first.height) / 2 : 0 };
  });
}

export const manuscriptInput = { spellCheck:false, autoCorrect:'off', autoCapitalize:'none' } as const;

type Marks = 'standard' | 'all' | 'selection' | 'check';
type Display = { mode: Marks; enabled: boolean; strong: boolean; transparency:number; strongTransparency:number };
const defaults: Display = { mode:'standard', enabled:false, strong:false, transparency:65, strongTransparency:20 };
const validLevel=(n:unknown):n is number=>typeof n==='number' && Number.isInteger(n) && n>=0 && n<=99;
const level=(d:Display)=>d.strong?d.strongTransparency:d.transparency;
const DisplayContext = React.createContext<{display:Display; update:(value:Display)=>void}>({display:defaults,update:()=>{}});
export function WritingDisplay({children,preferences}:React.PropsWithChildren<{preferences?:(value?:string)=>string|null}>) {
  const [display, set] = useState<Display>(defaults);
  React.useEffect(()=>{
    try {
      const saved = JSON.parse(preferences?.() || 'null');
      if (saved && ['standard','all','selection','check'].includes(saved.mode)) {
        // Older settings stored a single level, including when strong was active.
        const normal=validLevel(saved.transparency)?saved.transparency:defaults.transparency;
        const legacyStrong=saved.strong===true && !('strongTransparency' in saved) && validLevel(saved.transparency);
        set({mode:saved.mode,enabled:saved.enabled===true,strong:saved.strong===true,
          transparency:normal, strongTransparency:validLevel(saved.strongTransparency)
            ? saved.strongTransparency : legacyStrong?normal:defaults.strongTransparency});
      }
    } catch { /* storage unavailable: keep this tab's settings */ }
  },[preferences]);
  function update(next:Display) {
    set(next);
    try { preferences?.(JSON.stringify(next)); } catch { /* optional preference */ }
  }
  return <DisplayContext.Provider value={{display,update}}>{children}</DisplayContext.Provider>;
}

function SpaceTools({area,value}:Pick<Props,'area'|'value'>) {
  const {display,update}=React.useContext(DisplayContext);
  const [open,show]=useState(false);
  const [report,say]=useState('');
  const [request,repeat]=useState(0);
  const trigger=useRef<HTMLButtonElement>(null);
  const id=React.useId();
  const current=level(display);
  const initial=display.strong?defaults.strongTransparency:defaults.transparency;
  const [announce,setAnnounce]=useState(false);
  function adjust(n:number,fromSlider=false){
    setAnnounce(!fromSlider);
    if(validLevel(n))update({...display,enabled:true,[display.strong?'strongTransparency':'transparency']:n});
  }
  const lineBounds=useRef([0,0]);
  useLayoutEffect(()=>{say('')},[value]);
  React.useEffect(()=>{
    const box=area.current;
    if(!report || !box)return;
    function invalidate(){
      if(!box)return;
      const pos=box.selectionDirection==='backward'?box.selectionStart:box.selectionEnd;
      const [first,last]=lineBounds.current;
      if(pos<first || pos>last)say('');
    }
    const events=['select','keyup','pointerup','selectionchange','focus'];
    events.forEach(type=>box.addEventListener(type,invalidate));
    document.addEventListener('selectionchange',invalidate);
    return ()=>{
      events.forEach(type=>box.removeEventListener(type,invalidate));
      document.removeEventListener('selectionchange',invalidate);
    };
  },[area,report]);
  function describe(){
    const box=area.current!;
    const pos=box.selectionDirection==='backward'?box.selectionStart:box.selectionEnd;
    const before=box.value.slice(0,pos).split('\n');
    const line=before[before.length-1]+box.value.slice(pos).split('\n',1)[0];
    const first=pos-before[before.length-1].length;
    lineBounds.current=[first,first+line.length];
    const count=(c:string)=>line.split(c).length-1;
    repeat(n=>n+1);
    say(before.length+'行目。'+(!line?'空行。':
      '全角空白'+count('　')+'個、半角空白'+count(' ')+'個、タブ'+count('\t')+'個。行頭の空白'+(line.match(/^[　 \t]*/)?.[0].length||0)+'個、行末の空白'+(line.match(/[　 \t]*$/)?.[0].length||0)+'個。'));
  }
  return <div className="space-tools" role="group" aria-label="空白の表示" onKeyDown={e=>{
    if(open && e.key==='Escape'){e.stopPropagation();show(false);trigger.current?.focus()}
  }}>
    <button type="button" aria-pressed={display.enabled} onClick={()=>update({...display,enabled:!display.enabled})}>空白を表示<span aria-hidden="true">{display.enabled?' ✓':''}</span></button>
    <button type="button" ref={trigger} aria-expanded={open} aria-label="空白の調整（空白の表示オプション）" aria-controls={id} onClick={()=>{say('');show(!open)}}>空白の調整 {open?'▴':'▾'}</button>
    <div id={id} hidden={!open}>
      <div className="mark-opacity">
        <div className="mark-heading">
          <label htmlFor={id+'-level'}>記号の透明度 <span aria-hidden="true">{current}%</span></label>
          <span aria-live={announce?"polite":"off"} aria-atomic="true">{display.strong?"高視認性":"通常"}<span className="mark-sr">、透明度{current}%</span></span>
        </div>
        <div className="mark-range">
          <button type="button" aria-label="透明度を1%下げる" aria-disabled={current===0} onClick={()=>adjust(current-1)}>−</button>
          <button type="button" aria-label="透明度を1%上げる" aria-disabled={current===99} onClick={()=>adjust(current+1)}>＋</button>
          <input id={id+'-level'} type="range" min="0" max="99" step="1" value={current}
            aria-valuetext={current+'%'} onChange={e=>adjust(Number(e.target.value),true)}/>
        </div>
        <div className="mark-scale"><span>濃い</span><span>薄い</span></div>
        <div className="mark-forced">強制カラーでは記号は不透明です。</div>
        <div className="mark-actions">
          <label><input type="checkbox" checked={display.strong} onChange={()=>update({...display,enabled:true,strong:!display.strong})}/> 大きく濃く（高視認性）</label>
          <button type="button" onClick={()=>adjust(initial)}>透明度を戻す</button>
        </div>
        {display.strong&&current>47&&<div className="mark-tip">記号が薄いときは「透明度を戻す」で高視認性の初期値20%に戻せます。</div>}
        {open && <MarkSample display={display}/>}
      </div>
      <div className="mark-actions">
        <label>表示範囲 <select value={display.mode} onChange={e=>update({...display,enabled:true,mode:e.target.value as Marks})}>
        <option value="standard">標準</option><option value="all">すべて</option><option value="selection">選択範囲</option><option value="check">要確認箇所</option>
      </select></label>
        <button type="button" onClick={describe}>現在行の空白を確認</button>
      </div>
      <div role="status" aria-atomic="true"><span key={request}>{report}</span></div>
      <details><summary>表示記号について</summary>
        <div><span aria-hidden="true" className="space-key full"/> 全角　<span aria-hidden="true" className="space-key half"/> 半角　→ タブ　↵ 改行・空行</div>
        標準では英単語間も表示し、字下げと空行を控えめに示します。要確認箇所は行末・連続する空白とタブです。記号はコピーや投稿に含まれません。透明度は通常と高視認性で別々に記憶します。
      </details>
    </div>
  </div>;
}

// Fixed text only. Reuse the editor's mark styles without copying any manuscript.
function MarkSample({display}:{display:Display}) {
  const mark=(kind:string,symbol='')=><span className={display.strong?'sample-ink strong':'sample-ink'}
    style={{opacity:(100-level(display))/100}}><span className={'sample-mark '+kind}>{symbol}</span></span>;
  const quiet=display.mode==='standard'?' quiet':'';
  return <div className="mark-sample" aria-hidden="true">
    {mark('full'+quiet)}雨の{mark('half')}日、New{mark('half')}York。{mark('break','↵')}<br/>
    {mark('break'+quiet,'↵')}<br/>
    {mark('full')}{mark('full')}第二章{mark('tab','→')}帰還
  </div>;
}

function drawSpaces(box:HTMLTextAreaElement, output:HTMLElement, mode:Marks) {
  const start=box.selectionStart, end=box.selectionEnd;
  if (!box.clientWidth || !box.value || (mode==='selection' && start===end)) { output.replaceChildren(); return; }
  withMirror(box,(text,style,mirror)=>{
    const range=document.createRange(), base=mirror.getBoundingClientRect();
    const bottom=box.scrollTop+box.clientHeight, font=parseFloat(style.fontSize);
    const at=(i:number)=>{
      range.setStart(text,i); range.setEnd(text,i+1);
      return range.getBoundingClientRect();
    };
    // Locate visible rows without creating a span for each character.
    const lower=(y:number)=>{
      let a=0,b=text.length-1;
      while(a<b){const m=(a+b)>>>1;if(at(m).bottom-base.top<y)a=m+1;else b=m}
      return a;
    };
    const from=Math.max(mode==='selection'?start:0,lower(box.scrollTop-font*2));
    const to=Math.min(mode==='selection'?end:text.length-1,lower(bottom+font*2));
    const value=text.data;
    const gutter=parseFloat(style.paddingRight);
    const marks=document.createDocumentFragment();
    const re=/[　 \t\n]/g;
    re.lastIndex=from;
    for(let match=re.exec(value);match && match.index<to;match=re.exec(value)){
      const i=match.index, c=match[0];
      if(mode==='check' && c!=='\t' && (c==='\n' || !/[　 \t]/.test(value[i-1]||'') && !/[　 \t\n\u200b]/.test(value[i+1])))continue;
      const leading=i===0 || value[i-1]==='\n';
      const next=value[i+1];
      const quiet=mode==='standard' && leading && (c==='\n' ||
        (c==='　' && !/[　 \t\n\u200b]/.test(next)));
      const rect=at(i);
      if(rect.right<base.left+box.scrollLeft || rect.left>base.left+box.scrollLeft+box.clientWidth)continue;
      const kind=c==='　'?'full':c===' '?'half':c==='\t'?'tab':'break';
      const mark=document.createElement('span');
      mark.className='space-mark '+kind+(quiet?' quiet':'');
      mark.textContent=c==='\t'?'→':c==='\n'?'↵':'';
      const width=c==='\n'?font:Math.max(1,rect.width);
      const x=rect.left-base.left;
      const edge=c==="\n" && x+width>box.clientWidth+box.scrollLeft;
      Object.assign(mark.style,{left:(edge?box.clientWidth+box.scrollLeft-Math.max(width,gutter):x)+'px',
        top:(rect.top-base.top+rect.height/2+(edge?font*.75:0))+'px',width:width+'px'});
      if(i>=start && i<end)mark.classList.add('selected');
      marks.append(mark);
    }
    output.style.fontSize=font+'px';
    output.replaceChildren(marks);
  });
}


export const ManuscriptEditor = forwardRef<EditorHandle, Props>(function ManuscriptEditor(
  { area, value, baseline, apply, setHint, children }, handle,
) {
  // WebKit can retain CRLF on paste; Chromium typically normalizes to LF.
  // Index exactly the string that selectionStart/setSelectionRange address.
  const [text, setText] = useState(value);
  const [acknowledged, acknowledge] = useState('');
  const [lintText, setLintText] = useState(value);
  const [composing, setComposing] = useState(false);
  const [issueIndex, setIssueIndex] = useState(0);
  useLayoutEffect(() => {
    if (composing) return;
    const timer = window.setTimeout(() => { setLintText(text); setIssueIndex(0); }, 400);
    return () => window.clearTimeout(timer);
  }, [text, composing]);
  const changes = useMemo(() => changedNoteReferences(baseline ?? '', lintText), [baseline, lintText]);
  const changeKey = JSON.stringify(changes);
  const issues = useMemo(() => manuscriptIssues(lintText), [lintText]);
  const issue = issues[issueIndex];
  function stepIssue(delta:number) {
    const index=(issueIndex+delta+issues.length)%issues.length;
    setProposal(null);
    setIssueIndex(index);
    move(issues[index].start,issues[index].end);
  }
  const [proposal, setProposal] = useState<{ before: string; after: string; edits: { start: number; end: number; replacement: string }[] } | null>(null);
  const [undo, setUndo] = useState<{ before: string; after: string } | null>(null);
  useLayoutEffect(() => { setText(area.current!.value); }, [area, value]);
  const { fields, descriptions, refs, boundary } = useMemo(() => indexManuscript(text), [text]);
  const [caret, setCaret] = useState(0);
  const [origin, setOrigin] = useState<Origin | null>(null);
  const previous = useRef(text);
  const [flash, setFlash] = useState<Location | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const ink = useRef<HTMLDivElement>(null);
  const {display}=React.useContext(DisplayContext);
  const marks=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const box=area.current!, output=marks.current!;
    if(!display.enabled || composing){output.replaceChildren();return}
    let frame=0;
    const refresh=()=>{
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>drawSpaces(box,output,display.mode));
    };
    const observer=new ResizeObserver(refresh);
    observer.observe(box);
    const events=['scroll','select','selectionchange','keyup','pointerup','focus','blur'];
    for(const type of events)box.addEventListener(type,refresh);
    document.fonts.addEventListener('loadingdone',refresh);
    refresh();
    return ()=>{
      observer.disconnect();
      cancelAnimationFrame(frame);
      for(const type of events)box.removeEventListener(type,refresh);
      document.fonts.removeEventListener('loadingdone',refresh);
    };
  },[area,text,display.enabled,display.mode,composing]);
  const glow = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const old = previous.current;
    previous.current = text;
    setOrigin(last => last && shiftOrigin(last, old, text));
    setFlash(null);
    setCaret(area.current!.selectionStart);
  }, [area, text]);

  useLayoutEffect(() => {
    const box = area.current!;
    const track = () => setCaret(box.selectionStart);
    const scroll = () => {
      ink.current!.style.transform = 'translate(' + -box.scrollLeft + 'px,' + -box.scrollTop + 'px)';
    };
    scroll();
    box.addEventListener('scroll', scroll);
    box.addEventListener('select', track);
    box.addEventListener('selectionchange', track);
    return () => {
      box.removeEventListener('scroll', scroll);
      box.removeEventListener('select', track);
      box.removeEventListener('selectionchange', track);
    };
  }, [area]);

  useLayoutEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 1000);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const firstField = fields[0]?.start;
  const prefix = firstField === undefined ? '' : text.slice(0, firstField);
  useLayoutEffect(() => {
    const box = area.current!;
    const draw = () => {
      if (!box.clientWidth) return;
      Object.assign(layer.current!.style, {
        left: box.clientLeft + 'px', top: box.clientTop + 'px',
        width: box.clientWidth + 'px', height: box.clientHeight + 'px',
      });
      ink.current!.style.transform = 'translate(' + -box.scrollLeft + 'px,' + -box.scrollTop + 'px)';
      if (firstField !== undefined) {
        box.style.setProperty('--divider-y', dividerPosition(box, prefix) + 'px');
      } else {
        box.style.removeProperty('--divider-y');
      }
      box.classList.toggle('manuscript-boundary', firstField !== undefined);
      const paint = glow.current!;
      paint.replaceChildren();
      if (flash && flash.end <= box.value.length) {
        for (const rect of measure(box, flash.start, flash.end).rects) {
          const mark = document.createElement('span');
          Object.assign(mark.style, {
            left: rect.left + 'px', top: rect.top + 'px',
            width: rect.width + 'px', height: rect.height + 'px',
          });
          paint.append(mark);
        }
      }
    };
    let frame = 0;
    const refresh = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        draw();
        frame = requestAnimationFrame(draw);
      });
    };
    const observer = new ResizeObserver(draw);
    observer.observe(box);
    const events: [EventTarget | null, string][] = [
      [document, 'visibilitychange'], [window, 'pageshow'], [window, 'focus'],
      [window, 'resize'], [window, 'orientationchange'], [window.visualViewport, 'resize'],
      [box, 'focus'], [box, 'blur'], [document.fonts, 'loadingdone'],
    ];
    for (const [target, event] of events) target?.addEventListener(event, refresh);
    draw();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      for (const [target, event] of events) target?.removeEventListener(event, refresh);
    };
  }, [area, firstField, prefix, flash]);

  const move = (start: number, end: number, target?: Location, scroll?: number) => {
    const box = area.current!;
    box.focus({ preventScroll: true });
    box.setSelectionRange(start, end);
    const { y, height } = measure(box, start, start);
    if (scroll !== undefined) box.scrollTo({top:scroll, behavior:'instant'});
    if (y < box.scrollTop || y + height > box.scrollTop + box.clientHeight) {
      box.scrollTo({top:y - box.clientHeight / 2, behavior:'instant'});
    }
    setCaret(start);
    setFlash(target ? { ...target } : null);
    box.scrollIntoView({ block: 'nearest' });
    const top=box.getBoundingClientRect().top+y-box.scrollTop;
    const inset=parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)||0;
    if (top<inset || top+height>window.innerHeight) window.scrollBy({top:top-window.innerHeight/2,behavior:'instant'});
  };

  useImperativeHandle(handle, () => ({
    firstIssue() {
      if (!issues.length || text !== lintText) { area.current?.focus(); return; }
      setIssueIndex(0);
      move(issues[0].start, issues[0].end);
      area.current?.scrollIntoView({ block: 'center' });
    },
    reveal(change, scroll) {
      const source = refs.find(r => r.start === change.origin);
      const field = fields.find(f => f.end === change.start || f.start === change.start);
      setOrigin(source ? { ...source, scroll } : null);
      move(change.start, change.end, field ?? refs.find(r => r.start === change.start));
    },
  }));

  const inNotes = caret >= boundary && fields.length > 0;
  const field = inNotes ? fields.find((_, i) => caret < (fields[i + 1]?.start ?? Infinity)) : undefined;
  // A return address only applies while editing the description we jumped to.
  // Entering another field manually starts a fresh visit.
  useLayoutEffect(() => {
    if (origin && field?.key !== origin.key) setOrigin(null);
  }, [field, origin]);
  const ref = inNotes ? undefined : refs.find(r => r.start <= caret && caret <= r.end);
  const key = field?.key ?? ref?.key;
  const matches = key ? refs.filter(r => r.key === key) : [];
  const description = key ? descriptions.get(key) : undefined;
  const remembered = origin?.key === key ? matches.find(r => r.start === origin?.start) : undefined;
  const current = ref ?? remembered ?? matches[0];
  const index = matches.indexOf(current);
  const label = current?.label ?? key?.slice(1) ?? '';
  const short = Array.from(label.slice(0, 30)).slice(0, 14).join('');
  const name = short === label ? short : short + '…';
  const goToBody = (i: number) => {
    const target = matches[i];
    setHint('');
    move(target.end, target.end, target, target === remembered ? origin?.scroll : undefined);
    setOrigin(null);
  };
  const goToField = () => {
    if (!ref) return;
    if (!description) {
      apply(editNote(text, { start: ref.start, end: ref.end, addKey: ref.key }));
      return;
    }
    setHint('');
    setOrigin({ ...ref, scroll: area.current!.scrollTop });
    move(description.end, description.end, description);
  };
  const trackSelection = () => setCaret(area.current!.selectionStart);

  return <>
    <SpaceTools area={area} value={value}/>
    <div className="manuscript-editor" onSelect={trackSelection} onClick={trackSelection} onFocus={trackSelection}
      onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}>
      {children}
      <div ref={layer} className="manuscript-overlay" aria-hidden="true">
        <div ref={ink}>
          <div className="manuscript-glow" ref={glow} />
          <div className={display.strong?"space-marks strong":"space-marks"} ref={marks} style={{opacity:(100-level(display))/100}} />
        </div>
      </div>
    </div>
    {issue && lintText === text && !composing && <section aria-label="原稿の照応点検" className="note-lint">
      <div role="status">{['エラー','要確認','警告'].map(level=>{
        const count=issues.filter(i=>i.severity===level).length;
        return count?<span key={level}>{level} {count}件　</span>:null;
      })}</div>
      <strong>{issue.severity}　{issue.kind}　{issueIndex + 1} / {issues.length}</strong>
      <span>{issue.message}</span>
      {issue.target && <span>本文「{issue.target}」</span>}
      {issue.name && <span>注釈名「{issue.name}」</span>}
      <div>
        {(issue.rule === 'NOTE_MATCH' || issue.rule === 'NOTE_LEGACY') && <button type="button" onClick={() => {
          const candidate = correctionPreview(text, issue.start);
          setProposal(candidate ? { before: text, ...candidate } : null);
        }}>校正候補を確認</button>}
        <button type="button" onClick={() => move(issue.start, issue.end)}>該当箇所へ</button>
        {issue.definition && issue.start !== issue.definition.start && <button type="button" onClick={() => {
          const field = issue.definition!; move(field.start, field.end);
        }}>説明欄へ</button>}
        {issues.length > 1 && <>
          <button type="button" onClick={() => stepIssue(-1)}>前の指摘</button>
          <button type="button" onClick={() => stepIssue(1)}>次の指摘</button>
        </>}
      </div>
      {proposal?.before === text && <div className="note-diff">
        <strong>変更内容</strong>
        {proposal.edits.map(e => <div key={e.start}>
          <del>{text.slice(e.start, e.end)}</del> → <ins>{e.replacement}</ins>
        </div>)}
        <p>説明文は保持します。本文の対象語に名前を合わせます。</p>
        <button type="button" onClick={() => {
          if (proposal.before !== text) return;
          setUndo({ before: text, after: proposal.after });
          apply({ text: proposal.after, start: proposal.edits[0].start, end: proposal.edits[0].start });
          setProposal(null);
        }}>編集中の原稿に適用</button>
        <button type="button" onClick={() => setProposal(null)}>閉じる</button>
      </div>}
    </section>}
    {undo?.after === text && <button type="button" onClick={() => {
      apply({ text: undo.before, start: 0, end: 0 }); setUndo(null);
    }}>直前の校正を取り消す</button>}
    {changes.length > 0 && acknowledged !== changeKey && lintText === text && !composing &&
      <section className="note-lint" aria-label="照応変更の確認">
        <strong>要確認　編集開始時からの変更</strong>
        <ul>{changes.map(change => <li key={change}>{change}</li>)}</ul>
        <button type="button" onClick={() => acknowledge(changeKey)}>確認済み</button>
      </section>}
    {(refs.length > 0 || fields.length > 0) &&
      <div className="note-navigation" role="group" aria-label="本文と注釈の移動"
        onMouseDown={event => event.preventDefault()}>
        {ref && <button type="button" className="classic-button" onClick={goToField}>
          {description ? '「' + name + '」の説明へ' : '「' + name + '」の説明欄を追加'}
        </button>}
        {field && current && <button type="button" className="classic-button" onClick={() => goToBody(index)}>
          本文の「{name}」へ
        </button>}
        {field && !current && <span>{name ? '本文に対応する箇所がありません。' : '説明する言葉を入力してください。'}</span>}
        {matches.length > 1 && <>
          <span>{index + 1}/{matches.length}</span>
          <button type="button" className="classic-button" onClick={() => goToBody((index + matches.length - 1) % matches.length)}>前</button>
          <button type="button" className="classic-button" onClick={() => goToBody((index + 1) % matches.length)}>次</button>
        </>}
        <button type="button" className="classic-button" onClick={() => {
          setOrigin(null);
          setHint('');
          move(text.length, text.length);
        }}>原稿末尾へ</button>
      </div>}
  </>;
});

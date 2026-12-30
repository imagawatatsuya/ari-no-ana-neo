import React, { useRef, useState } from 'react';
import { ViewMasked, noteFields, overlappingNote, rubyBase, rubyToken, type NoteEdit } from './FootnoteRenderer';
import { FORMAT_HEADER, formatOpening, formatClosing, formatHeaderLength, isBlockKind, formatSpans, type FormatKind } from './FootnoteRenderer';

const prose = '茶わんから｜湯げ[@]が立っている。\nこれは｜水蒸気[^]とは異なる。';
const notes = '[@湯げ]: 水蒸気が冷えてできた細かな水滴。\n[^水蒸気]: 気体の状態にある水。目には見えない。';
const sample = prose + '\n\n' + notes;

export type Revision = { text: string; start: number; end: number; hint?: string; origin?: number };
type Tool = 'ルビ' | '傍注' | '脚注';

// Preview diagnostics refer to the reader's LF-normalized manuscript.
export function editPreviewNote(text: string, target: NoteEdit) {
  if (!text.includes('\r\n')) return editNote(text, target);
  const offset = (position: number) => {
    let raw = position;
    for (let i = text.indexOf('\r\n'); i >= 0 && i < raw; i = text.indexOf('\r\n', i + 2)) raw++;
    return raw;
  };
  return editNote(text, { ...target, start: offset(target.start), end: offset(target.end) });
}

export function editNote(text: string, { start, end, addKey }: NoteEdit): Revision {
  if (!addKey) return { text, start, end };
  const existing = noteFields(text).find(field => field.key === addKey);
  if (existing) {
    return { text, origin: start, start: existing.end, end: existing.end, hint: '同じ言葉の説明欄を使います。' };
  }
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const separator = text.endsWith(newline + newline) ? '' : text.endsWith(newline) ? newline : newline + newline;
  const next = text + separator + '[' + addKey + ']: ';
  return { text: next, origin: start, start: next.length, end: next.length, hint: 'ここに説明を書いてください。' };
}

export function annotate(text: string, start: number, end: number, tool: Tool): Revision | string {
  const term = text.slice(start, end);
  if (!term.trim()) return '本文で' + tool + 'を付けたい言葉を選択してください。';
  if (/[\r\n]/u.test(term)) return '一度に指定できるのは同じ行の中だけです。改行を除いて選択してください。';
  if (term.trim() !== term) return '前後の空白を除いて選択してください。';
  if (end > (noteFields(text)[0]?.start ?? text.length)) return '説明欄より前の本文から言葉を選んでください。';
  const note = overlappingNote(text, start, end);
  if (note) {
    if (tool !== 'ルビ') return 'すでに注釈が付いています。注釈の内側に別の注釈は付けられません。';
    const target = note.base ?? note.group;
    if (!target || start < note.start || end > note.start + target.length) {
      return '注釈の記号を含めず、読みがなを付けたい本文の言葉だけを選択してください。';
    }
  }
  if (/[\[\]［］]/u.test(term)) return '角括弧の内側だけを選択してください。範囲を囲む［ ］は自動で付きます。';

  let rubyCount = 0;
  // The reader only recognizes completed readings. Protect empty placeholders too.
  for (const match of text.matchAll(/[｜|][^｜|《》\[\]［］\r\n]+《》/gu)) {
    if (match.index! >= end) break;
    if (match.index! + match[0].length > start) return '先に《 》の中に読みがなを入力してください。';
  }
  for (const match of text.matchAll(rubyToken)) {
    const left = match.index!, right = left + match[0].length;
    if (left >= end) break;
    if (right <= start) continue;
    if (tool === 'ルビ') return 'すでに記号が付いています。読みがなは《 》の中で修正してください。';
    if (left < start || right > end) {
      return 'ルビの途中が選ばれています。「｜」から「》」までを含めて選択してください。例 ' + match[0];
    }
    rubyCount++;
  }
  const plain = rubyBase(term);
  if (!plain.trim() || /[｜|《》]/u.test(plain)) return 'ルビの書き方を確認してください。例 ｜夏目《なつめ》';
  let before = text.slice(0, start);
  let after = text.slice(end);
  if (tool === 'ルビ') {
    if (note?.base) {
      // Replace the note's leading bar. A partial reading needs a group
      // around the original term so the note still refers to the whole word.
      before = text.slice(0, note.start - 1);
      if (term !== note.base) {
        const prefix = text.slice(note.start, start);
        if (/^[@＠^＾~]/u.test(prefix)) return '注釈の記号と区別するため、先頭の記号も含めて選択してください。';
        const limit = note.start + note.base.length;
        before += '［' + prefix;
        after = text.slice(end, limit) + '］' + text.slice(limit);
      }
    }
    const caret = before.length + term.length + 2;
    return { text: before + '｜' + term + '《》' + after, start: caret, end: caret, hint: '《 》の中に読みがなを入力してください。' };
  }
  const kind = tool === '傍注' ? '@' : '^';
  const singleRuby = rubyCount === 1 && term.match(rubyToken)?.[0] === term;
  if (rubyCount && !singleRuby && /^[@＠^＾~]/u.test(term)) return '注釈の記号と区別するため、先頭の記号を除いてください。';
  const range = !rubyCount ? '｜' + term : singleRuby ? term : '［' + term + '］';
  return editNote(before + range + '[' + kind + ']' + after, { start, end, addKey: kind + plain.trim() });
}

const groupSample = '［｜夏目《なつめ》｜漱石《そうせき》］[@]\n\n[@夏目漱石]: 明治・大正期の小説家。';

function CopyExample({ sample, label }: { sample: string; label: string }) {
  const [copied, setCopied] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(sample);
      setCopied('本文と説明文の記入例をコピーしました。');
    } catch {
      setCopied('コピーできませんでした。下の例を選択してコピーしてください。');
    }
  };
  return <>
    <button type="button" className="classic-button" onClick={copy}>{label}</button>
    <span role="status">{copied}</span>
    {copied.startsWith('コピーでき') && <pre>{sample}</pre>}
  </>;
}

const expandedTools=new WeakSet<object>();
export function AnnotationTools({ area, apply, hint, setHint, children }: {
  children: React.ReactNode;
  area: React.RefObject<HTMLTextAreaElement>;
  apply: (change: Revision) => void;
  hint: string;
  setHint: (hint: string) => void;
}) {

  const [expanded,setExpanded]=useState(()=>expandedTools.has(area));
  const formats=React.useId();
  const insert = (tool: Tool) => {
    const box = area.current!;
    const result = annotate(box.value, box.selectionStart, box.selectionEnd, tool);
    if (typeof result === 'string') setHint(result);
    else apply(result);
  };
  return <>
    <div className="annotation-tools" role="group" aria-label="選択した言葉に付ける">
      {(['ルビ', '傍注', '脚注'] as const).map(tool =>
        <button type="button" className="classic-button" key={tool}
          onMouseDown={e => e.preventDefault()} onClick={() => insert(tool)}>{tool}</button>)}
      <EditorPanel label="記法ガイド" area={area}>
        <NotationGuide />
      </EditorPanel>
      <button type="button" className="format-toggle" aria-controls={formats} aria-expanded={expanded}
        onClick={()=>{if(expanded)expandedTools.delete(area);else expandedTools.add(area);setExpanded(!expanded)}}>書式 {expanded?'▴':'▾'}</button>
    </div>
    <div id={formats} className={expanded?'format-options expanded':'format-options'}>
      <ManuscriptFormatTools area={area} apply={apply} setHint={setHint} />
    </div>
    <div role="status" id="annotation-hint" className="annotation-hint">{hint || '本文の言葉を選択してからボタンを押します。'}</div>
    {children}
  </>;
}

function NotationGuide() {
  return <div className="annotation-guide">
      <h3>ルビ・傍注・脚注の書き方</h3>
      <p><b>文章の書式</b>　本文を選択して傍点、太字、取消線、見出し・引用を選びます。初回に原稿先頭へ組版の識別行が付きます。書式解除は囲まれた文字を選んで押します。</p>
      <p>見出しと引用は行単位で指定してください。ルビや注釈の記号を含む場合は、その全体を選択してください。</p>
      <p><b>ルビ</b>　読みがなを付けます。<br /><code>大きな｜竜巻《たつまき》が発生した。</code></p>
      <p>傍注・脚注を付けた後でも、本文の言葉だけを選んで「ルビ」を押せます。「夏目漱石」の「夏目」だけに振っても、注釈は「夏目漱石」全体に残ります。</p>
      <p><b>傍注 [@]</b>　本文の「※」を押すと、その場で説明が開きます。<br />
        <b>脚注 [^]</b>　作品の最後に説明をまとめて載せます。</p>
      <p>ボタンで注釈を付けると、説明欄まで移動します。手入力の場合は次のように書きます。</p>
      <p>薄い横線の下が説明欄です。本文の注釈か説明欄にカーソルを置くと、入力欄の下に移動ボタンが出ます。同じ注釈が複数あるときは「前」「次」で本文の各箇所に移れます。</p>
      <b>① 本文で、説明したい言葉の前に「｜」、後ろに「[@]」か「[^]」を付けます。</b>
      <pre>{prose}</pre>
      <b>② 作品の最後で改行し、行の先頭から説明を一つずつ書きます。</b>
      <pre>{notes}</pre>
      <p>本文と説明欄は同じ言葉で結び付きます。番号は自動で付きます。説明欄の後に本文は書かないでください。</p>
      <CopyExample sample={sample} label="記入例をコピー" />
      <p><b>ルビをまとめて選ぶとき</b>　最初の「｜」から最後の「》」まで選んで、傍注か脚注を押します。読みがなは説明欄の名前に含めません。</p>
      <pre>{groupSample}</pre>
      <p>手入力では全体を［ ］で囲み、すぐ後ろに [@] か [^] を付けます。囲まないと最後の「漱石」だけが対象です。</p>
      <CopyExample sample={groupSample} label="複数ルビの例をコピー" />
      <details>
        <summary>応用的な書き方</summary>
        <p>全角記号も使えます。</p>
        <pre>{'｜雲［＠］と｜霧［＾］\n\n［＠雲］：雲の説明\n［＾霧］：霧の説明'}</pre>
        <p>ルビを付けたときは、説明欄には読みがなを入れません。</p>
        <pre>{'｜竜巻《たつまき》[@]\n\n[@竜巻]: 竜巻の説明'}</pre>
        <p>ルビと普通の文も一緒に囲めます。半角の [ ] も使えます。改行や別の注釈は中に入れません。</p>
        <pre>{'[｜吾輩《わがはい》は猫である][^]\n\n[^吾輩は猫である]: 小説の書き出し。'}</pre>
        <p>長い言葉も本文と説明欄で名前をそろえます。</p>
        <pre>{'｜冷えて重くなり[@]\n\n[@冷えて重くなり]: 空気が冷えたときの変化'}</pre>
      </details>
    </div>;
}

export function applyFormat(text: string, start: number, end: number, kind: FormatKind): Revision | string {
  const header = formatHeaderLength(text);
  const limit = noteFields(text)[0]?.start ?? text.length;
  if (start < header || end > limit || start === end || !text.slice(start, end).trim()) return '本文の書式を付けたい範囲を選択してください。';
  const tokens = [
    ...Array.from(text.matchAll(rubyToken), m => [m.index!, m.index! + m[0].length]),
    ...Array.from(text.matchAll(/(?:[｜|][^｜|《》\[\]［］\r\n]+(?:《[^｜|《》\r\n]+》)?|[\[［][^\[\]［］\r\n]+[\]］])[\[［][@＠^＾][^\[\]［］\r\n]*[\]］]/gu), m => [m.index!, m.index! + m[0].length]),
    ...formatSpans(text).flatMap(function flatten(s): number[][] { return [[s.start, s.bodyStart], [s.bodyEnd, s.end], ...s.children.flatMap(flatten)]; }),
  ];
  if (tokens.some(([a, b]) => (a < start && start < b) || (a < end && end < b))) {
    return 'ルビ・注釈・書式の記号を分割せず、範囲全体を選択してください。';
  }
  const crosses = (spans: ReturnType<typeof formatSpans>): boolean => spans.some(s =>
    (start < s.end && end > s.start && !(start <= s.start && end >= s.end) &&
      !(start >= s.bodyStart && end <= s.bodyEnd)) || crosses(s.children));
  if (crosses(formatSpans(text))) return '既存の書式をまたいでいます。書式の内側か全体を選択してください。';
  if (!header && /［＃(?:大見出し|中見出し|小見出し|傍点|丸傍点|白丸傍点|太字|取消線|ari:)/u.test(text)) {
    return '既存の書式記号が見つかりました。先に原稿を確認してください。';
  }
  if (isBlockKind(kind) && kind.includes('見出し') && /[\r\n]/u.test(text.slice(start, end))) return '見出しは一行の中で選択してください。';
  if (!isBlockKind(kind) && /[\r\n]/u.test(text.slice(start, end))) return '傍点・太字・取消線は一行ずつ指定してください。';
  if (isBlockKind(kind)) {
    start = text.lastIndexOf('\n', start - 1) + 1;
    if (end > 0 && text[end - 1] === '\n') end--;
    const next = text.indexOf('\n', end);
    end = next < 0 ? limit : Math.min(next, limit);
  }
  const prefix = header ? '' : FORMAT_HEADER + '\n';
  const open = formatOpening(kind), close = formatClosing(kind);
  const body = text.slice(start, end);
  const before = text.slice(0, start);
  const after = text.slice(end);
  const a = prefix.length + before.length + open.length;
  return { text: prefix + before + open + body + close + after, start: a, end: a + body.length };
}

export function removeFormat(text: string, start: number, end: number): Revision | string {
  if (!formatHeaderLength(text)) return '解除する書式がありません。';
  const selected = text.slice(start, end);
  const kinds: FormatKind[] = ['大見出し','中見出し','小見出し','傍点','丸傍点','白丸傍点','太字','取消線','ari:引用','ari:書簡','ari:作中資料','ari:出典'];
  for (const kind of kinds) {
    const open = formatOpening(kind), close = formatClosing(kind);
    if (selected.startsWith(open) && selected.endsWith(close)) {
      const inner = selected.slice(open.length, -close.length);
      return { text: text.slice(0, start) + inner + text.slice(end), start, end: start + inner.length };
    }
    if (text.slice(start - open.length, start) === open && text.slice(end, end + close.length) === close) {
      const a = start - open.length;
      return { text: text.slice(0, a) + selected + text.slice(end + close.length), start: a, end: a + selected.length };
    }
  }
  return '解除する書式の内側の文字を選択してください。';
}

export function ManuscriptFormatTools({ area, apply, setHint }: {
  area: React.RefObject<HTMLTextAreaElement>; apply: (change: Revision) => void; setHint: (hint: string) => void;
}) {
  const run = (kind: FormatKind | '解除') => {
    const box = area.current;
    if (!box) return;
    const result = kind === '解除' ? removeFormat(box.value, box.selectionStart, box.selectionEnd)
      : applyFormat(box.value, box.selectionStart, box.selectionEnd, kind);
    if (typeof result === 'string') setHint(result); else apply(result);
  };
  const button = (kind: FormatKind | '解除', label: string) => <button key={kind} type="button" className="classic-button"
    onMouseDown={e => e.preventDefault()} onClick={() => run(kind)}>{label}</button>;
  return <div className="annotation-tools" role="group" aria-label="文章の書式">
    {button('傍点', '傍点')}{button('太字', '太字')}{button('取消線', '取消線')}
    <select aria-label="見出し・引用の種類" value="" onChange={e => { if (e.target.value) run(e.target.value as FormatKind); }}>
      <option value="">見出し・引用</option>
      {(['大見出し','中見出し','小見出し','ari:引用','ari:書簡','ari:作中資料','ari:出典'] as const).map(k =>
        <option key={k} value={k}>{k.replace('ari:', '')}</option>)}
    </select>
    <select aria-label="傍点の種類" value="" onChange={e => { if (e.target.value) run(e.target.value as FormatKind); }}>
      <option value="">傍点の種類</option><option value="丸傍点">黒丸</option><option value="白丸傍点">白丸</option>
    </select>
    {button('解除', '書式解除')}
  </div>;
}

export const editorSample = `［＃ari:組版V1］
［＃大見出し］朝の図書室［＃大見出し終わり］

　｜栞《しおり》を挟んだままの本が、｜返却箱[@]に一冊あった。

　窓を開けると、｜貸出簿[^]の白いページが一枚めくれた。今日、最初の読者は風だった。

[@返却箱]: 図書室の扉の外に置いた、閉室中でも本を返せる箱。
[^貸出簿]: 本の貸し出しと返却を記録する帳面。`;

type Area = React.RefObject<HTMLTextAreaElement | null>;

export function EditorPanel({label,area,children}:React.PropsWithChildren<{label:string;area?:Area}>) {
  const id=React.useId();
  const dialog=useRef<HTMLDialogElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const masked=React.useContext(ViewMasked);
  const [open,setOpen]=useState(false);
  const scroll=useRef(0);
  React.useLayoutEffect(()=>{
    const panel=dialog.current;
    if (!open || masked || !panel?.isConnected) return;
    panel.showModal();
    panel.scrollTop=0;
    // Opening a modal inside a sticky bar can scroll its document to the top.
    if(window.scrollY!==scroll.current) window.scrollTo({top:scroll.current,behavior:'instant'});
    return ()=>panel.close();
  },[open,masked]);
  const close=()=>{
    dialog.current?.close();
    setOpen(false);
    const target=area?.current ?? trigger.current;
    if (!target) return;
    target.focus({preventScroll:true});
    if(!area && window.scrollY!==scroll.current) window.scrollTo({top:scroll.current,behavior:'instant'});
    const rect=target.getBoundingClientRect();
    if (rect.bottom<(area?80:0) || rect.top>window.innerHeight-40) target.scrollIntoView({block:'center'});
  };
  return <>
    <button ref={trigger} type="button" className="editor-launch" aria-haspopup="dialog"
      aria-expanded={open} aria-controls={open?id:undefined}
      onClick={()=>{if(!document.querySelector('dialog[open]')){scroll.current=window.scrollY;setOpen(true);}}}>{label}</button>
    {open && <dialog ref={dialog} id={id} aria-labelledby={id+'-heading'} className="editor-panel"
      onCancel={e=>{e.preventDefault();close();}}>
      <div className="editor-panel-head">
        <h2 id={id+'-heading'}>{label}</h2>
        <button type="button" onClick={close}>閉じる</button>
      </div>
      <div className="editor-panel-body">{children}</div>
    </dialog>}
  </>;
}

export function EditorHelp({mode,area,preview}:{preview?:boolean;mode:'local'|'post'|'draft'|'article';area:Area}) {
  const anchor=useRef<HTMLSpanElement>(null);
  React.useEffect(()=>{
    const bar=anchor.current?.closest<HTMLElement>('.commands,.post-form-toolbar,.draft-edit-actions,.admin-edit-actions');
    if (!bar) return;
    const root=document.documentElement;
    const update=()=>root.style.setProperty('--editor-inset',Math.ceil(bar.getBoundingClientRect().height+10)+'px');
    const observer=new ResizeObserver(update);
    observer.observe(bar);
    update();
    return ()=>{observer.disconnect();root.style.removeProperty('--editor-inset');};
  },[]);
  return <span ref={anchor} className="editor-help">
    <EditorPanel label="使い方">
      <h3>原稿を用意する</h3>
      {mode==='local' && <p>この画面は組版確認用です。ここから直接投稿されることはありません。タイトルと本文を入力します。副題・作者名・メッセージは「原稿情報」にあります。PCの左右分割は執筆用です。公開時の折り返しは「プレビュー」で確認できます。</p>}
      {mode==='post' && <p>空の投稿欄で「原稿を読み込む」からJSONを選ぶと、タイトルや作者情報も入ります。本文だけ貼り付ける場合はタイトルを入力してください。投稿はプレビューから行います。投稿後、ご自身での編集・削除はできません。</p>}
      {mode==='draft' && <p>「下書き保存」で非公開のまま保存します。「公開する」で確認し「一般公開する」で公開します。公開元の下書きと掲載記事は別々に保存されます。</p>}
      {mode==='article' && <p>「更新する」で変更箇所を確認し、もう一度「更新する」で確定します。公開内容が変わると新しい版が記録され、改訂の説明も公開されます。非表示の記事は非表示のままです。</p>}
      <h3>記法とエラーの直し方</h3>
      <p>スマホでは「書式」で太字や見出しを表示できます。本文の言葉を選んで「ルビ」「傍注」「脚注」を押します。「記法ガイド」に例があります。エラーが出たら「該当箇所へ」で本文を確認し、「説明欄へ」で対象語をそろえます。</p>
      <h3>プレビューから直す</h3>
      <p>本文をダブルクリックまたはダブルタップするとその位置を編集できます。注釈には編集ボタンがあります。キーボードでは編集画面に戻り、本文で検索・移動してください。</p>
      <p>本文で Ctrl＋Enter（Mac は ⌘＋Enter）または本文近くの「プレビュー」で再確認します。Esc でプレビューを閉じます。</p>
      {mode==='local' && <>
        <h3>保存と投稿</h3>
        <p>通常はこのブラウザに平文で1件保存します。「一時編集」は保存原稿に触れません。閉じる前に書き出してください。別の端末とは同期されません。編集中は本文の下から書き出せます。「原稿情報」からTXTを開くとき、別作品なら「新しい原稿として開く」を選びます。保存停止や競合が表示されたら、閉じる前に全項目を書き出し、ファイルを確認してください。別タブの原稿は自動統合されません。</p>
        <p>「全項目を書き出す（JSON）」で保存し、<a href="https://ari.denmei.org/post" target="_blank" rel="noopener noreferrer">投稿画面（別タブ）</a>の空の入力欄で「原稿を読み込む」を選びます。本文だけコピーして貼り付けることもできます。投稿前にプレビューで作者名とメッセージも確認してください。</p>
      </>}
    </EditorPanel>
    <button type="button" hidden={preview} className="skip-manuscript"
      onClick={()=>{const box=area.current;box?.focus({preventScroll:true});box?.scrollIntoView({block:'center'});}}>本文へ移動</button>
  </span>;
}

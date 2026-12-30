import React, {useRef,useState} from 'react';
import {downloadFile,readFile,type Manuscript,type Source} from '../lib/manuscriptFile';

export function FileExports({draft,compact=false}:{draft:Manuscript;compact?:boolean}) {
  const [error,fail]=useState(false);
  function save(full:boolean){
    try{fail(false);downloadFile(draft,full)}catch{fail(true)}
  }
  return <div className="export-controls">
    <button type="button" className="classic-button" onClick={()=>save(true)}>{compact?'原稿一式（JSON）':'全項目を書き出す（JSON）'}</button>
    <button type="button" className="classic-button" onClick={()=>save(false)}>{compact?'本文のみ（TXT）':'本文を書き出す（TXT）'}</button>
    <small>暗号化されません。保存先と保存結果を確認してください。</small>
    {error&&<p role="alert">書き出せません。入力欄からコピーしてください。</p>}
  </div>
}

export function FileInput({draft,apply,notice,disabled=false,limited=false}:{
  draft:Manuscript;apply:(draft:Manuscript,valid:()=>boolean)=>void|Promise<void>;notice:string;disabled?:boolean;limited?:boolean;
}){
  const input=useRef<HTMLInputElement>(null);
  const [error,report]=useState('');
  const [reading,setReading]=useState(false);
  const [choice,setChoice]=useState<Source>();
  const firstOption=useRef<HTMLButtonElement>(null);
  const choiceHint=React.useId();
  const hasInfo=!!(draft.title || draft.subtitle || draft.author || draft.authorMessage);
  React.useLayoutEffect(()=>{if(choice)firstOption.current?.focus()},[choice]);
  const version=useRef(0);
  const valid=(id:number)=>version.current===id && input.current?.isConnected && !input.current.matches(':disabled') && !input.current.closest('details:not([open])');
  React.useLayoutEffect(()=>{
    const counter=version;counter.current++;setChoice(undefined);setReading(false);report('');
    return ()=>{counter.current++};
  },[disabled,draft.content,draft.title,draft.subtitle,draft.author,draft.authorMessage,draft.authorIndentMode,draft.previewMode]);
  function cancel(){setChoice(undefined);input.current?.focus({preventScroll:true})}
  async function confirmFile(source:Source,id:number,full=source.full, fresh=false){
    if(!valid(id))return;
    const next=full??(fresh
      ? {...draft,title:'',subtitle:'',author:'',authorMessage:'',authorIndentMode:'none' as const,content:source.text}
      : {...draft,content:source.text});
    if(limited && (next.title.length>200 || next.author.length>100 || next.subtitle.length>500 ||
        next.authorMessage.length>500 || next.content.length>100000)){
      report('投稿欄の文字数上限を超えています。切り詰めずに中止しました。');return;
    }
    if(!window.confirm((full?'全項目':fresh?'原稿情報をリセットして新しい原稿':hasInfo?'現在の原稿情報を残して本文のみ':'本文のみ')+'（本文 '+next.content.length+' 文字）を読み込みます。'+notice+' 続けますか？')){
      cancel();return;
    }
    if(!valid(id))return;
    setChoice(undefined);
    try {await apply(next,()=>!!valid(id))}catch{if(valid(id))report('保存状態または原稿が変わったため読み込みを中止しました。')}
  }
  async function choose(file:File){
    const id=++version.current;
    report('');setReading(true);setChoice(undefined);
    try{
      const source=await readFile(file);
      if(!valid(id))return;
      if(source.legacy || (!source.full && hasInfo))setChoice(source);
      else await confirmFile(source,id);
    }catch{if(valid(id))report('読み込めません。UTF-8のTXTまたは原稿JSON（2 MiBまで）を選んでください。')}
    finally{if(id===version.current)setReading(false)}
  }
  return <div className="manuscript-file">
    <label>原稿を読み込む（UTF-8 TXT・JSON、2 MiBまで）
      <input type="file" ref={input} accept=".txt,.json" disabled={disabled}
        onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void choose(file)}}/>
    </label>
    {reading&&<span role="status">確認中…</span>}
    {choice?.legacy&&<div role="group" aria-label="以前のAri形式">
      <p role="status">以前のAri形式の可能性があります。すべて本文にすると作者情報も本文に入ります。</p>
      <button type="button" ref={firstOption} onClick={()=>void confirmFile(choice,version.current,choice.legacy)}>原稿情報と本文に分ける</button>
      <button type="button" onClick={()=>hasInfo?setChoice({text:choice.text}):void confirmFile(choice,version.current)}>すべて本文として開く</button>
      <button type="button" onClick={cancel}>キャンセル</button>
    </div>}
    {choice&&!choice.legacy&&<div role="group" aria-label="TXTの読み込み方法">
      <p id={choiceHint}>新しい原稿ではタイトル・副題・作者名・作者メッセージ・字下げをリセットします。本文だけ差し替えると、これらの情報が残ります。</p>
      <button type="button" ref={firstOption} aria-describedby={choiceHint}
        onClick={()=>void confirmFile(choice,version.current,undefined,true)}>新しい原稿として開く</button>
      <button type="button" aria-describedby={choiceHint}
        onClick={()=>void confirmFile(choice,version.current)}>本文だけ差し替える</button>
      <button type="button" onClick={cancel}>キャンセル</button>
    </div>}
    {error&&<p role="alert">{error}</p>}
  </div>
}

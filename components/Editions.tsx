import React,{useEffect,useRef,useState} from 'react';
import {diffArrays} from 'diff';
import {supabase} from '../services/supabaseClient';
import {BASE_PATH} from '../router';
import {ArticleLayout} from './ArticleLayout';
import type {AuthorIndentMode,Novel} from '../types';

const fields={title:'タイトル',description:'副題',author:'作者名',trip:'トリップ',authorMessage:'作者メッセージ',authorIndentMode:'字下げ',body:'本文・注釈'};
type Field=keyof typeof fields;
type Doc=Record<Field,string> & {authorIndentMode:AuthorIndentMode};
type Edition={num:number;published:string;kind:string;note?:string;restricted:boolean;stamp:string;doc?:Doc};
type History={versions:Edition[];current:number;revision:number};
const label=(e:Edition)=>e.kind==='start'?'記録開始版':e.kind==='first'?'初版':'第'+e.num+'版';
export const editionPath=(id:string,archive=false)=>BASE_PATH+(archive?'/ryuseigai':'')+'/read/'+encodeURIComponent(id);
export const editionRoute=location.pathname.slice(BASE_PATH.length).match(/^\/(ryuseigai\/)?read\/([^/]+)\/(?:history|v\/(\d+)|diff\/(\d+)\/(\d+))\/?$/);
async function load(work:string,archive:boolean,managing:boolean,wanted:number[]):Promise<History>{
 if(!supabase)throw Error();
 const {data,error}=await supabase.rpc('read_editions',{work,archive,managing,wanted});
 if(error||!data)throw Error();
 return data;
}
function Changes({a,b}:{a:Doc;b:Doc}){
 return <>{(Object.keys(fields) as Field[]).map(k=>{
   const left=a[k]??'',right=b[k]??'';
   if(left===right)return null;
   const parts=diffArrays(left.split('\n'),right.split('\n'),{maxEditLength:600,timeout:120}) ??
     [{removed:true,added:false,value:[left]},{added:true,removed:false,value:[right]}];
   return <section key={k}><h2>{fields[k]}</h2>{parts.map((part,i)=>{
     const text=part.value.map(s=>s||'（空行）').join('\n');
     return part.added?<ins key={i}>＋ 追加　{text}</ins>:part.removed?<del key={i}>− 削除　{text}</del>:
       <details key={i}><summary>変更なし（{part.value.length}行）</summary>{text}</details>;
   })}</section>;
 })}</>;
}
export function EditionPage(){
 const [,arc,raw,v,a,b]=editionRoute!;
 const work=(()=>{try{return decodeURIComponent(raw)}catch{return ''}})(),url=editionPath(work,!!arc);
 const [data,set]=useState<History|null>(),[generation,reload]=useState(0);
 useEffect(()=>{
   let live=true;
   const reset=()=>{live=false;set(undefined);reload(x=>x+1)};
   const restore=(e:PageTransitionEvent)=>{if(e.persisted)reset()};
   window.addEventListener('pageshow',restore);
   load(work,!!arc,false,[v,a,b].filter(Boolean).map(Number)).then(h=>{if(live)set(h)},()=>{if(live)set(null)});
   return ()=>{live=false;window.removeEventListener('pageshow',restore)};
 },[generation]);
 const versions=data?.versions??[],find=(n:string)=>versions.find(e=>e.num===Number(n));
 const current=find(v),doc=current?.doc,left=find(a),right=find(b);
 return <main className="site-shell editions">
   <nav><a href={url}>← 最新版を読む</a>{(v||a)&&<a href={url+'/history'}>版の履歴</a>}</nav>
   {data===undefined?<p role="status">読み込み中…</p>:!data||!versions.length||(v&&!doc)||(a&&(!left?.doc||!right?.doc))?
     <p role="alert">この版は現在閲覧できません。</p>:
    current&&doc?<><h1>{label(current)}を表示中 · 現在は第{data.current}版</h1>
      <p>{new Date(current.published).toLocaleString('ja-JP')}　{doc.author} {doc.trip}</p>
      <ArticleLayout title={doc.title} description={doc.description} content={doc.body} indentMode="author" authorIndentMode={doc.authorIndentMode} footnoteMode="scroll"/>
      <p style={{whiteSpace:'pre-wrap'}}>{doc.authorMessage}</p></>:
    left?.doc&&right?.doc?<><h1>{label(left)} → {label(right)}</h1>
      <nav><a href={url+'/v/'+a}>変更前を読む</a><a href={url+'/v/'+b}>変更後を読む</a></nav>
      <Changes a={left.doc} b={right.doc}/></>:
    <><h1>版の履歴</h1><p>公開後の変更を記録しています。記録開始版より前の変更は収録していません。プライバシー保護などのため、管理者の責任で過去の版を修正・非公開化・削除する場合があります。</p>
    {versions.map((e,i)=><section key={e.num}><h2>{label(e)} {e.num===data.current?'· 現在の版':''}</h2>
     <time>{new Date(e.published).toLocaleString('ja-JP')}</time><p>{e.note}</p>
     <nav><a href={url+'/v/'+e.num}>第{e.num}版を読む</a>{versions[i+1]&&<a href={url+'/diff/'+versions[i+1].num+'/'+e.num}>第{versions[i+1].num}版と比較</a>}</nav>
    </section>)}</>}
 </main>;
}

const actions={restore:'新しい版として復元',redact:'この版を直接修正',restrict:'閲覧を制限',allow:'閲覧制限を解除',delete:'この版を完全削除',purge:'全版・作品・感想を完全削除'};
type Action=keyof typeof actions;
export function EditionAdmin({novel,close,refresh}:{novel:Novel;close:()=>void;refresh:()=>Promise<boolean>}){
 const dialog=useRef<HTMLDialogElement>(null);
 const [data,set]=useState<History>(),[msg,message]=useState(''),[busy,lock]=useState(false);
 const [choice,choose]=useState<{e:Edition;action:Action}>();
 useEffect(()=>{let live=true;const panel=dialog.current!;panel.showModal();
  load(novel.id,false,true,[]).then(x=>{if(live)set(x)},()=>{if(live)message('版を取得できません。')});
  return ()=>{live=false;panel.close()};
 },[novel.id]);
 async function select(e:Edition,action:Action){
  lock(true);message('');
  try{
   const h=await load(novel.id,false,true,[e.num]),item=h.versions.find(x=>x.num===e.num);
   if(!item?.doc||item.stamp!==e.stamp||h.revision!==data?.revision)throw Error();
   choose({e:item,action});dialog.current?.scrollTo(0,0);
  }catch{message('再取得してください。')}finally{lock(false)}
 }
 async function apply(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault();if(!choice||!data||busy||!supabase)return;
  const {e,action}=choice;
  const entries=Object.fromEntries(new FormData(event.currentTarget));
  const replacement=action==='redact'?Object.fromEntries(Object.entries(entries).filter(([k,v])=>v!==(k==='note'?e.note??'':e.doc?.[k as Field]??''))):null;
  lock(true);
  try{
   const {error}=await supabase.rpc('manage_edition',{work:novel.id,target:e.num,expected:data.revision,token:e.stamp,action,replacement});
   if(error)throw Error();
   choose(undefined);set(undefined);message('変更済み。作品一覧を更新しています。');
   if(await refresh())close();else message('変更済み。作品一覧を再読み込みしてください。');
  }catch{message('完了を確認できません。再送せず、最新状態を確認してください。')}finally{lock(false)}
 }
 return <dialog className="editor-panel editions" ref={dialog} aria-label="版の管理" onCancel={ev=>{ev.preventDefault();if(!busy&&!choice)close()}}>
  <div className="editor-panel-head"><h2>版の管理</h2><button type="button" disabled={busy} onClick={()=>choice?choose(undefined):close()}>{choice?'キャンセル':'閉じる'}</button></div>
  <div className="editor-panel-body"><strong>{novel.title}</strong><p role="status">{msg}</p>
  {data&&!data.versions.length&&<p>公開版の記録はありません。</p>}
  {choice?<form onSubmit={apply}><h3>{label(choice.e)} · {actions[choice.action]}</h3>
   <p>対象はこの作品です。引用・別の版・バックアップには残る場合があります。削除は元に戻せません。最新版の制限は作品全体を非表示にします。</p>
   {choice.action==='redact'?[...Object.keys(fields).filter(k=>k!=='authorIndentMode'),'note'].map(k=><label key={k}>{k==='note'?'改訂の説明':fields[k as Field]}<textarea name={k} rows={k==='body'?10:2} defaultValue={k==='note'?choice.e.note??'':choice.e.doc?.[k as Field]??''}/></label>):<pre>{choice.e.doc?.body}</pre>}
   <button type="submit" disabled={busy}>{actions[choice.action]}を確定</button>
  </form>:data?.versions.map(e=>{
   const active=e.num===data.current;
   const button=(a:Action)=><button type="button" disabled={busy} onClick={()=>select(e,a)}>{actions[a]}</button>;
   return <section key={e.num}><h3>{label(e)} {active?'最新':''} {e.restricted?'制限中':''}</h3>
    {!novel.isHidden&&!novel.trashedAt&&!e.restricted&&!active&&button('restore')}
    <details><summary>例外的な管理操作</summary><p>プライバシー保護など、必要な場合に限り使用してください。</p>
    {button(e.restricted?'allow':'restrict')}{button('redact')}{!active&&button('delete')}{active&&novel.trashedAt&&button('purge')}</details>
   </section>;
  })}</div>
 </dialog>;
}

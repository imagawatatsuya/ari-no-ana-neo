import { AuthorName } from './AuthorProfile';
import { DelayedNotice } from './DelayedNotice';
import {useEffect,useState} from 'react';
import {flushSync} from 'react-dom';
import {Changes,type Doc} from './EditionChanges';
import {observeVisibility} from '../lib/cache/visibility';
import './editions.css';
import {publicReader,supabase} from '../services/supabaseClient';
import {BASE_PATH,editionRoute} from '../router';
import {ArticleLayout} from './ArticleLayout';
import type {Novel} from '../types';

export type Edition={num:number;published:string;kind:string;note?:string;restricted:boolean;stamp:string;doc?:Doc};
export type History={versions:Edition[];current:number;revision:number};
export const label=(e:Edition)=>e.kind==='start'?'記録開始版':e.kind==='first'?'初版':'第'+e.num+'版';
export const editionPath=(id:string,archive=false)=>BASE_PATH+(archive?'/ryuseigai':'')+'/read/'+encodeURIComponent(id);
export async function load(work:string,archive:boolean,managing:boolean,wanted:number[]):Promise<History>{
 const client=managing?supabase:publicReader;
 if(!client)throw Error();
 const controller=new AbortController();
 const timer=window.setTimeout(()=>controller.abort(),15000);
 try{
   const {data,error}=await client.rpc('read_editions',{work,archive,managing,wanted}).abortSignal(controller.signal);
   if(controller.signal.aborted||error||!data)throw Error();
   return data;
 }finally{window.clearTimeout(timer)}
}
export const date=(e:Edition)=>new Date(e.published).toLocaleString('ja-JP',{dateStyle:'medium',timeStyle:'short'});

export function useReaderEditions(novel:Novel){
 const {id,edition,isHidden,isRyuseigai}=novel;
 const [history,set]=useState<{id:string;archive:boolean;data:History}>();
 useEffect(()=>{
   if(!edition||isHidden)return;
   let live=true,serial=0;
   const refresh=(mask=true)=>{
     const ticket=++serial;
     if(mask)set(undefined);
     load(id,!!isRyuseigai,false,[]).then(data=>{
       if(live&&ticket===serial)set({id,archive:!!isRyuseigai,data});
     },()=>{if(live&&ticket===serial)set(undefined)});
   };
   refresh();
   const stop=observeVisibility(refresh);
   const timer=window.setInterval(()=>{if(!document.hidden)refresh(false)},30000);
   return ()=>{live=false;stop();window.clearInterval(timer)};
 },[id,edition,isHidden,isRyuseigai]);
 const versions=!isHidden&&history?.id===id&&history.archive===!!isRyuseigai&&history.data.current===edition?history.data.versions:[];
 const current=versions.find(e=>e.num===edition);
 const url=editionPath(id,!!isRyuseigai);
 const link=edition&&!isHidden?<a className="edition-link" href={url+'/history'} aria-label={`第${edition}版 · 版の履歴`}>
   <span className="edition-number">第{edition}版</span><span className="edition-separator"> · 版の</span><span className="edition-history">履歴</span>
 </a>:null;
 return {link,updated:current?.kind==='edit'?date(current)+' 改訂':null,
   comment:(num?:number)=>!num?<span>対象版不明</span>:versions.some(e=>e.num===num)?
     <a href={url+'/v/'+num} target="_blank" rel="noreferrer">第{num}版への感想（別タブ）</a>:<span>第{num}版への感想</span>};
}

function Compare({versions,url}:{versions:Edition[];url:string}){
 const [a,start]=useState(versions[1].num),[b,end]=useState(versions[0].num);
 const options=versions.map(e=><option key={e.num} value={e.num}>第{e.num}版</option>);
 return <div className="edition-pair">
   <label>比較元<select value={a} onChange={e=>start(Number(e.target.value))}>{options}</select></label>
   <label>比較先<select value={b} onChange={e=>end(Number(e.target.value))}>{options}</select></label>
   {a===b?<span role="status">異なる版を選んでください</span>:<a href={url+'/diff/'+Math.min(a,b)+'/'+Math.max(a,b)}>古い順に比較</a>}
 </div>;
}

export function EditionPage(){
 const [,arc,raw,v,a,b]=editionRoute!;
 const work=(()=>{try{return decodeURIComponent(raw)}catch{return ''}})(),url=editionPath(work,!!arc);
 const [data,set]=useState<History|null>();
 useEffect(()=>{
   let serial=0;
   const hide=()=>{serial++;set(undefined)};
   const suspend=()=>flushSync(hide);
   const visibility=()=>{if(document.hidden)suspend()};
   const fetchVersions=(mask=true)=>{
     if(mask)hide();
     if(document.hidden)return;
     const ticket=++serial;
     load(work,!!arc,false,[v,a,b].filter(Boolean).map(Number)).then(h=>{
       if(ticket===serial)set(h);
     },()=>{if(ticket===serial)set(null)});
   };
   const stop=observeVisibility(()=>flushSync(()=>fetchVersions()));
   document.addEventListener('visibilitychange',visibility);
   window.addEventListener('pagehide',suspend);
   window.addEventListener('offline',suspend);
   const timer=window.setInterval(()=>fetchVersions(false),30000);
   fetchVersions();
   return ()=>{serial++;stop();window.clearInterval(timer);document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',suspend);window.removeEventListener('offline',suspend)};
 },[work,arc,v,a,b]);
 const versions=data?.versions??[],find=(n:string)=>versions.find(e=>e.num===Number(n));
 const current=find(v),doc=current?.doc,left=find(a),right=find(b);
 return <main className="site-shell editions" id="main-content">
   <nav aria-label="作品の移動"><a href={url}>← 最新版を読む</a>{(v||a)&&<a href={url+'/history'}>版の履歴</a>}</nav>
   {data===undefined?<DelayedNotice><p role="status">読み込み中…</p></DelayedNotice>:!data||!versions.length||(v&&!doc)||(a&&(!left?.doc||!right?.doc))?
     <p role="alert">この版は現在閲覧できません。<button type="button" onClick={()=>location.reload()}>再確認</button></p>:
    current&&doc?<><h1>{label(current)}を表示中 · 現在は第{data.current}版</h1>
      <p>{new Date(current.published).toLocaleString('ja-JP')}　<AuthorName value={doc}/> {doc.trip}</p>
      <ArticleLayout title={doc.title} description={doc.description} content={doc.body} indentMode="author" authorIndentMode={doc.authorIndentMode} footnoteMode="scroll"/>
      <p style={{whiteSpace:'pre-wrap'}}>{doc.authorMessage}</p></>:
    left?.doc&&right?.doc?<><h1>{label(left)} → {label(right)}</h1>
      <nav><a href={url+'/v/'+a}>変更前を読む</a><a href={url+'/v/'+b}>変更後を読む</a></nav>
      <p>{date(left)} → {date(right)}</p>
      {right.note&&<p>改訂の説明　{right.note}</p>}
      <Changes a={left.doc} b={right.doc}/></>:
    <><h1>版の履歴</h1><p>公開後の変更を記録しています。記録開始版より前の変更は収録していません。プライバシー保護などのため、管理者の責任で過去の版を修正・非公開化・削除する場合があります。</p>
    {versions.length>1&&<Compare key={versions.map(e=>e.num).join('-')} versions={versions} url={url}/>}
    {versions.map((e,i)=><section key={e.num}><h2>{label(e)} {e.num===data.current?'· 現在の版':''}</h2>
     <time dateTime={e.published}>{date(e)}</time>{e.note&&<p>{e.note}</p>}
     <nav><a href={url+'/v/'+e.num}>第{e.num}版を読む</a>{versions[i+1]&&<a href={url+'/diff/'+versions[i+1].num+'/'+e.num}>第{versions[i+1].num}版と比較</a>}</nav>
    </section>)}</>}
 </main>;
}

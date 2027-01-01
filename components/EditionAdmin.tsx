import { AuthorName } from './AuthorProfile';
import { DelayedNotice } from './DelayedNotice';
import { manuscriptInput } from './ManuscriptEditor';
import React,{useEffect,useRef,useState} from 'react';
import {supabase} from '../services/supabaseClient';
import type {Novel} from '../types';
import {ViewMasked} from './FootnoteRenderer';
import {Changes,fields,type Field} from './EditionChanges';
import {date,label,load,type History,type Edition} from './Editions';
const actions={restore:'新しい版として復元',redact:'この版を直接修正',restrict:'閲覧を制限',allow:'閲覧制限を解除',delete:'この版を完全削除',purge:'全版・作品・感想を完全削除'};
type Action=keyof typeof actions;
type Task=Action|'read'|'compare';
export function EditionAdmin({novel,close,refresh}:{novel:Novel;close:()=>void;refresh:()=>Promise<boolean>}){
 const dialog=useRef<HTMLDialogElement>(null),cancel=useRef<HTMLButtonElement>(null);
 const masked=React.useContext(ViewMasked);
 const [data,set]=useState<History>(),[msg,message]=useState(''),[busy,lock]=useState(false);
 const [choice,choose]=useState<{e:Edition;action:Task;prior?:Edition}>();
 const [generation,reload]=useState(0);
 const [checking,check]=useState(true);
 const request=useRef(0);
 const origin=useRef('');
 const active=data?.current===choice?.e.num;
 const action=choice?.action;
 const warnings={
   restore:'この内容を新しい版として公開します。現在の版も履歴に残ります。',
   redact:'プライバシー保護のための例外操作です。版番号を変えずに内容を上書きします。他の版や控えは変わりません。',
   restrict:active?'作品全体と全版を非表示にします。':'この版を履歴と比較から隠します。ほかの版は変わりません。',
   allow:novel.isHidden||novel.trashedAt?'この版の制限を解除します。作品の再公開時に読めるようになります。':'この版を再び読者に公開します。',
   delete:'この版の本文と改訂説明は復元できなくなります。現在の版と感想は残ります。',
   purge:'この作品の全版と感想を削除します。元に戻せません。別の下書き・控えには影響しません。'
 };
 const leave=()=>{
   if(busy)return;
   if(!choice){close();return}
   choose(undefined);message('');
   requestAnimationFrame(()=>{
     const el=document.getElementById(origin.current);
     const details=el?.closest('details');
     if(details)details.open=true;
     el?.focus();
   });
 };
 React.useLayoutEffect(()=>{
   const panel=dialog.current!;
   if(masked||!panel.isConnected)return;
   panel.showModal();
   return ()=>panel.close();
 },[masked]);
 React.useLayoutEffect(()=>{
   if(choice&&!masked&&!checking)cancel.current?.focus();
 },[choice,masked,busy,checking]);
 useEffect(()=>{
   let live=true;
   if(masked){request.current++;check(true);return}
   load(novel.id,false,true,[]).then(x=>{
     if(!live)return;
     check(false);
     if(novel.revision!=null && x.revision!==novel.revision){
       set(undefined);choose(undefined);message('作品が変更されました。閉じて一覧を更新してください。');return;
     }
     set(x);
     choose(old=>old&&[old.e,old.prior].every(e=>!e||x.versions.some(y=>y.num===e.num&&y.stamp===e.stamp))?old:undefined);
   },()=>{if(live){check(false);set(undefined);choose(undefined);message('版を取得できません。ログイン状態と接続を確認してください。')}});
   return ()=>{live=false};
 },[novel.id,novel.revision,generation,masked]);
 async function select(e:Edition,action:Task,prior?:Edition){
   const ticket=++request.current;
   origin.current='version-'+e.num+'-'+action;
   lock(true);message('');
   try{
     const h=await load(novel.id,false,true,prior?[prior.num,e.num]:[e.num]);
     if(ticket!==request.current)return;
     const find=(v:Edition)=>h.versions.find(x=>x.num===v.num&&x.stamp===v.stamp);
     const item=find(e),previous=prior&&find(prior);
     if(!item?.doc||h.revision!==data?.revision||(prior&&!previous?.doc))throw Error();
     choose({e:item,action,prior:previous});
     dialog.current?.scrollTo(0,0);
   }catch{message('対象版を確認できません。版の一覧を再取得してください。')}finally{lock(false)}
 }
 async function apply(event:React.FormEvent<HTMLFormElement>){
   event.preventDefault();
   if(!choice||!data||checking||masked||busy||!supabase||!action||action==='read'||action==='compare')return;
   const {e}=choice;
   if(!data.versions.some(v=>v.num===e.num&&v.stamp===e.stamp))return;
   const entries=Object.fromEntries(new FormData(event.currentTarget));
   const replacement=action==='redact'?Object.fromEntries(Object.entries(entries).filter(([k,v])=>v!==(k==='note'?e.note??'':e.doc?.[k as Field]??'').replace(/\r\n?/g,'\n'))):null;
   if(replacement&&!Object.keys(replacement).length){message('変更箇所がありません。');return}
   lock(true);
   try{
     const {error}=await supabase.rpc('manage_edition',{work:novel.id,target:e.num,expected:data.revision,token:e.stamp,action,replacement});
     if(error){
       if(error.code==='22023'||error.code==='23514'){message('入力内容と文字数、対象版の公開状態を確認してください。');return}
       if(error.code==='40001'){choose(undefined);set(undefined);message('別の変更があります。版の一覧を再取得してください。');return}
       throw Error();
     }
     choose(undefined);set(undefined);message('変更済み。作品一覧を更新しています。');
     if(await refresh())close();else message('変更済み。作品一覧を再読み込みしてください。');
   }catch{choose(undefined);set(undefined);message('完了を確認できません。再送せず、一覧を再取得して確認してください。')}finally{lock(false)}
 }
 return <dialog className="editor-panel editions" ref={dialog} aria-label="版の管理" onCancel={ev=>{ev.preventDefault();leave()}}>
  <div className="editor-panel-head"><h2>版の管理</h2><button type="button" ref={cancel} disabled={busy} onClick={leave}>{choice?action==='read'||action==='compare'?'一覧に戻る':'キャンセル':'閉じる'}</button></div>
  {checking&&<DelayedNotice><p role="status">確認中…</p></DelayedNotice>}
  <div className="editor-panel-body" hidden={checking}><strong>{novel.title}</strong>
  <p role="status">{msg}</p>
  {msg&&!choice&&!busy&&<button type="button" onClick={()=>{message('');reload(x=>x+1)}}>版の一覧を再取得</button>}
  {!checking&&!msg&&!data&&<DelayedNotice><p role="status">読み込み中…</p></DelayedNotice>}
  {data&&!data.versions.length&&<p>公開版の記録はありません。</p>}
  {choice&&action?<><h3>{choice.prior&&label(choice.prior)+' → '}{label(choice.e)} · {date(choice.e)}</h3>
   {action==='compare'&&choice.prior?.doc?<Changes a={choice.prior.doc} b={choice.e.doc!}/>:
    action==='read'||action==='compare'?<><h3>{choice.e.doc?.title}</h3><p>{choice.e.doc && <AuthorName value={choice.e.doc}/>}</p><pre>{choice.e.doc?.body}</pre></>:
    <form onSubmit={apply}>
     <h3>{actions[action]}</h3><p>{warnings[action]}</p>
     {action==='redact' && choice.e.doc?.xHandle && <label>
       <input type="checkbox" name="removeProfile" value="yes"/>この版からXプロフィール（{choice.e.doc.xHandle}）を削除
     </label>}
     {action==='redact'?[...Object.keys(fields).filter(k=>k!=='authorIndentMode' && k!=='xHandle' && k!=='xUrl'),'note'].map(k=><label key={k}>{k==='note'?'改訂の説明':fields[k as Field]}<textarea {...manuscriptInput} name={k} rows={k==='body'?10:2} maxLength={k==='note'?200:undefined} defaultValue={k==='note'?choice.e.note??'':choice.e.doc?.[k as Field]??''}/></label>):
      action==='restore'?<><h4>{choice.e.doc?.title}</h4><p>{choice.e.doc && <AuthorName value={choice.e.doc}/>}</p><pre>{choice.e.doc?.body}</pre></>:null}
     <button type="button" disabled={busy} onClick={leave}>やめる</button>
     <button type="submit" className={action==='delete'||action==='purge'?'edition-danger':''} disabled={busy}
       onKeyDown={ev=>{if(ev.key==='Enter'&&(action==='delete'||action==='purge'))ev.preventDefault()}}>
       {action==='delete'?'第'+choice.e.num+'版を完全削除':actions[action]+'を確定'}</button>
     {(action==='delete'||action==='purge')&&<p>キーボードで確定するには削除ボタンでスペースを押します。</p>}
    </form>}</>:data?.versions.map((e,i)=>{
   const current=e.num===data.current;
   const button=(a:Task)=><button id={'version-'+e.num+'-'+a} type="button" disabled={busy} onClick={()=>select(e,a,a==='compare'?data.versions[i+1]:undefined)}>{a==='read'?'読む':a==='compare'?'変更箇所を見る':actions[a]}</button>;
   return <section key={e.num}><h3>{label(e)} {current?'最新':''} {e.restricted?'制限中':''}</h3>
    <time>{date(e)}</time><p>{e.note}</p>
    {button('read')}{data.versions[i+1]&&button('compare')}
    {!novel.isHidden&&!novel.trashedAt&&!e.restricted&&!current&&button('restore')}
    <details><summary>例外的な管理操作</summary><p>プライバシー保護など、必要な場合に限り使用してください。</p>
    {button(e.restricted?'allow':'restrict')}{button('redact')}{!current&&button('delete')}{current&&novel.trashedAt&&button('purge')}</details>
   </section>;
  })}</div>
 </dialog>;
}

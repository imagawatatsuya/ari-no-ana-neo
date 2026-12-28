import {useState,type ReactNode} from 'react';

export type LibraryEntry={id:string;title:string;updatedAt:string;trashedAt:string|null;publishedId:string|null;damaged?:boolean};
export function DraftLibrary<T extends LibraryEntry>({initialQuery,entries,current,blocked,dirty,open,action,rescue,children}:{
  initialQuery?:string;entries:T[];current?:string;blocked:boolean;dirty:boolean;open:(id:string)=>void;
  action:(entry:T,action:'restore'|'trash'|'delete')=>void;rescue:(entry:T)=>void;children:ReactNode;
}){
  const [query,setQuery]=useState(initialQuery??'');
  const match=(e:T)=>e.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const active=entries.filter(e=>!e.trashedAt && match(e));
  const trash=entries.filter(e=>e.trashedAt && match(e));
  const row=(e:T)=><li key={e.id} aria-current={current===e.id?'true':undefined}>
    {!e.damaged && !e.trashedAt ?
      <button type="button" className="draft-choice" aria-label="編集" aria-describedby={'title-'+e.id}
        disabled={blocked} onClick={()=>open(e.id)}>
        <strong id={'title-'+e.id}>{e.title||'無題'}</strong>
        <small>{current===e.id?'選択中 · ':''}{e.publishedId?'公開済み · ':''}{new Date(e.updatedAt).toLocaleDateString('ja-JP')}</small>
      </button>:<strong>{e.title||'無題'}</strong>}
    {e.damaged?<button disabled={blocked||dirty} onClick={()=>rescue(e)}>履歴から救出</button>:e.trashedAt?
      <><button disabled={blocked} onClick={()=>action(e,'restore')}>元に戻す</button>
      <button className="draft-danger" disabled={blocked} onClick={()=>action(e,'delete')}>完全削除</button></>:
      current===e.id && <button className="draft-trash" title="ごみ箱へ" aria-label="ごみ箱へ" disabled={blocked} onClick={()=>action(e,'trash')}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg></button>}
  </li>;
  return <section className="draft-list" aria-label="原稿一覧">
    <h3>原稿一覧 <small>{active.length}件</small></h3>
    <input type="search" aria-label="原稿を検索" placeholder="原稿を検索" value={query} autoComplete="off" onChange={e=>setQuery(e.target.value)}/>
    <div className="library-tools">{children}</div>
    {!active.length && <p>{query?'該当する原稿がありません':'下書きはありません'}</p>}
    <ul>{active.map(row)}</ul>
    {!!trash.length && <details open><summary>ごみ箱（{trash.length}）</summary><ul>{trash.map(row)}</ul></details>}
  </section>;
}

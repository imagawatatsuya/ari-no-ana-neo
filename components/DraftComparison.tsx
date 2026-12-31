import {useMemo,useState} from 'react';
import type {DraftFields} from '../lib/adminDraftCrypto';
import {draftChanges,labels,type Field} from '../lib/draftChanges';

function display(field:Field,value:string){
  if(field==='authorIndentMode') return value==='jisage'?'自動字下げあり':value==='raw'?'原文のまま':'自動字下げなし';
  return value || '（なし）';
}
export function Comparison({local,server,base,referenceLabel='サーバーの原稿'}:{referenceLabel?:string;base?:DraftFields;local:DraftFields;server?:DraftFields}){
  const [original,setOriginal]=useState(false);
  const [full,setFull]=useState(false);
  const [index,setIndex]=useState(0);
  const [spaces,setSpaces]=useState(false);
  const reference=original?base:server;
  const changes=useMemo(()=>reference?draftChanges(reference,local):[],[reference,local]);
  const pos=Math.min(index,Math.max(0,changes.length-1));
  const change=changes[pos];
  const both=!!reference;
  function pane(fields:DraftFields,old:boolean){
    const all=full||!change;
    return <div key={String(old)+pos+all+original}>
      <strong>{old?(original?'編集元の保存版':referenceLabel):'手元の原稿'}</strong>
      <div className="compare-scroll" tabIndex={0}>{(all?Object.keys(labels) as Field[]:[change.field]).map(field=>{
        const text=display(field,all?fields[field]??'':old?change.before:change.after);
        return <div key={field}><small>{labels[field]}</small>
          <pre className={all?'':old?'diff-old':'diff-new'}>{!all && <b>{old?'− ':'＋ '}</b>}{spaces?text.replace(/　/g,'□').replace(/ /g,'·').replace(/\t/g,'⇥').replace(/\r/g,'␍').replace(/\n/g,'↵\n'):text}</pre>
        </div>;
      })}</div>
    </div>;
  }
  return <section aria-label="原稿の比較">
    <div className="compare-controls">
      {base && server && <button onClick={()=>{setOriginal(!original);setIndex(0);}}>{original?'サーバー版と比較':'編集元と比較'}</button>}
      {both && <span role="status">{!change?'変更なし':full?'全文':(pos+1)+' / '+changes.length+'　'+labels[change.field]+(change.whole?'（全体）':change.field==='body'?' '+change.line+'行目付近':'')}</span>}
      {!full && changes.length>1 && <>
        <button onClick={()=>setIndex((pos+changes.length-1)%changes.length)}>前の変更</button>
        <button onClick={()=>setIndex((pos+1)%changes.length)}>次の変更</button></>}
      {change && <button onClick={()=>setFull(!full)}>{full?'差分を表示':'全文を表示'}</button>}
      <label><input type="checkbox" checked={spaces} onChange={e=>setSpaces(e.target.checked)}/> 空白・改行を表示</label>
    </div>
    <div className="draft-compare">{reference && pane(reference,true)}{pane(local,false)}</div>
  </section>;
}

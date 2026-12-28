import { useState } from 'react';
import { supabase } from '../services/supabaseClient';
import type { Novel } from '../types';

const key = (owner:string) => 'ari-admin-receipt:' + owner;
export function rememberOperation(owner:string, op:string) {
  if (sessionStorage.getItem(key(owner))) throw Error('未確認の操作があります。操作履歴で結果を確認してください。');
  sessionStorage.setItem(key(owner),op);
}
export function forgetOperation(owner:string, op:string) {
  if (sessionStorage.getItem(key(owner))===op) sessionStorage.removeItem(key(owner));
}
const labels = {trash:'ゴミ箱へ移動',restore:'非表示で復元',hide:'公開設定',bulk_hide:'一括公開設定',ryuseigai:'掲載先の変更'};
type Receipt = {operation_id:string; novel_id:string; created_at:string; action:keyof typeof labels;
  previous_hidden:boolean;previous_archive:boolean;previous_revision:number;
  after_revision:number|null;after_hidden:boolean|null;after_archive:boolean|null;after_trash:boolean|null;batch_size:number|null};

function batches(rows:Receipt[]) {
  const groups=new Map<string,Receipt[]>();
  for (const row of rows) {
    const group=groups.get(row.operation_id) ?? [];
    group.push(row); groups.set(row.operation_id,group);
  }
  return Array.from(groups.values());
}
function validate(rows:Receipt[]) {
  for (const group of batches(rows)) {
    const first=group[0];
    if (!first.operation_id || !Number.isFinite(Date.parse(first.created_at)) ||
        new Set(group.map(r=>r.novel_id)).size!==group.length ||
        group.some(r=>!r.novel_id || r.action!==first.action || r.created_at!==first.created_at ||
          !Number.isSafeInteger(r.previous_revision) || typeof r.previous_hidden!=='boolean' || typeof r.previous_archive!=='boolean' ||
          r.batch_size!==first.batch_size || (r.batch_size===null
            ? [r.after_revision,r.after_hidden,r.after_archive,r.after_trash].some(x=>x!==null)
            : r.batch_size!==group.length || !Number.isSafeInteger(r.after_revision) ||
              [r.after_hidden,r.after_archive,r.after_trash].some(x=>typeof x!=='boolean')))) throw Error();
  }
}
function state(hidden:boolean|null,archive:boolean|null,trash:boolean|null) {
  return trash?'ゴミ箱':(archive?'流星垓':'通常')+'・'+(hidden?'非表示':'公開');
}

export function OperationHistory({owner, novels, refresh, blocked}:{
  owner:string; novels:Novel[]; refresh:()=>Promise<boolean>; blocked:boolean
}) {
  const [items,setItems] = useState<Receipt[]>([]);
  const [message,setMessage] = useState('');
  const [loading,setLoading] = useState(false);
  let op:string|null=null;
  try { op=sessionStorage.getItem(key(owner)); } catch { /* writes fail closed */ }
  const [more,setMore]=useState(false);
  async function check(request:string|null,append=false) {
    if (!supabase || loading) return;
    const cursor=append ? items[items.length-1] : undefined;
    setLoading(true); setMore(false); if(!append) setItems([]); setMessage('');
    try {
      const session=(await supabase.auth.getSession()).data.session;
      if (!session || session.user.id!==owner) throw Error();
      const {data,error}=await supabase.rpc('admin_receipt_page',{request_id:request,before_time:cursor?.created_at??null,before_id:cursor?.operation_id??null})
        .setHeader('Authorization','Bearer '+session.access_token);
      if (error || !Array.isArray(data) || (await supabase.auth.getSession()).data.session?.user.id!==owner ||
          data.some(r=>!Object.prototype.hasOwnProperty.call(labels,r.action) || (request && r.operation_id!==request))) throw Error();
      validate(data);
      if (request && !await refresh()) throw Error();
      if ((await supabase.auth.getSession()).data.session?.user.id!==owner) throw Error();
      const next=append?[...items,...data]:data;
      validate(next);
      setMore(!request && batches(data).length===10);
      setItems(next);
      if (request && data.length) forgetOperation(owner,request);
      setMessage(request ? data.length ? '反映済みです。現在の一覧を取得しました。' :
        '記録はまだありません。処理中の可能性があります。時間を置いて再確認してください。' :
        next.length ? '操作当時の状態を新しい順に表示します。作品名は現在の一覧から表示します。' : '操作履歴はありません。');
    } catch { setMessage('結果を確認できません。操作は再送していません。'); }
    finally { setLoading(false); }
  }
  return <section aria-label="管理操作の確認">
    {op && <p>未確認の操作があります。 <button type="button" disabled={blocked||loading}
      onClick={()=>void check(op)}>再送せず操作結果を確認</button>
      {!items.length && message.startsWith('記録はまだ') && <button type="button" disabled={blocked||loading} onClick={()=>{
        if (op && window.confirm('最新の公開状態を確認しましたか？処理が後から完了する可能性があります。操作は再送せず、確認待ちを解除します。')) {
          forgetOperation(owner,op); setMessage('確認待ちを解除しました。');
        }
      }}>一覧を確認して解除</button>}</p>}
    <button type="button" disabled={blocked||loading} onClick={()=>void check(null)}>操作履歴</button>
    <span role="status">{loading?' 確認中…':message}</span>
    {items.length>0 && <><button type="button" onClick={()=>{setItems([]);setMessage('');}}>履歴を閉じる</button>
      <ol className="receipt-list">{batches(items).map(group=>{
        const first=group[0];
        const details=group.map(r=><div key={r.novel_id}>
          <strong>{novels.find(n=>n.id===r.novel_id)?.title ?? '一覧外の作品（'+r.novel_id+'）'}</strong>
          <div>{state(r.previous_hidden,r.previous_archive,r.action==='restore')}（第{r.previous_revision}版）
            → {r.after_revision===null?'記録なし':state(r.after_hidden,r.after_archive,r.after_trash)+'（第'+r.after_revision+'版）'}</div>
        </div>);
        return <li key={first.operation_id}>
          <time>{new Date(first.created_at).toLocaleString('ja-JP')}</time>　{labels[first.action]}
          {group.length===1?details:<details><summary>{first.batch_size===null?group.length+'作品の旧記録':group.length+'作品中 '+first.batch_size+'作品完了'}　対象作品を確認</summary>{details}</details>}
          <details><summary>操作番号</summary><code>{first.operation_id}</code></details>
        </li>;
      })}</ol>
      {more && <button type="button" disabled={blocked||loading} onClick={()=>void check(null,true)}>以前の操作を表示</button>}</>}
  </section>;
}

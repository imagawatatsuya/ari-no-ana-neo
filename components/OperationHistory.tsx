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
  previous_hidden:boolean;previous_archive:boolean;previous_revision:number};

export function OperationHistory({owner, novels, refresh, blocked}:{
  owner:string; novels:Novel[]; refresh:()=>Promise<boolean>; blocked:boolean
}) {
  const [items,setItems] = useState<Receipt[]>([]);
  const [message,setMessage] = useState('');
  const [loading,setLoading] = useState(false);
  let op:string|null=null;
  try { op=sessionStorage.getItem(key(owner)); } catch { /* writes fail closed */ }
  async function check(request:string|null) {
    if (!supabase || loading) return;
    setLoading(true); setItems([]); setMessage('');
    try {
      const session=(await supabase.auth.getSession()).data.session;
      if (!session || session.user.id!==owner) throw Error();
      const {data,error}=await supabase.rpc('admin_article_receipts',{request_id:request})
        .setHeader('Authorization','Bearer '+session.access_token);
      if (error || !Array.isArray(data) || (await supabase.auth.getSession()).data.session?.user.id!==owner ||
          data.some(r=>!Object.prototype.hasOwnProperty.call(labels,r.action) || (request && r.operation_id!==request))) throw Error();
      if (request && !await refresh()) throw Error();
      setItems(data);
      if (request && data.length) forgetOperation(owner,request);
      setMessage(request ? data.length ? '反映済みです。現在の一覧を取得しました。' :
        '記録はまだありません。処理中の可能性があります。時間を置いて再確認してください。' :
        data.length ? '自分の操作を新しい順に最大100件表示します。' : '操作履歴はありません。');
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
      <ol className="receipt-list">{items.map(r=>{
        const work=novels.find(n=>n.id===r.novel_id);
        return <li key={r.operation_id+':'+r.novel_id}>{new Date(r.created_at).toLocaleString('ja-JP')}　{work?.title ?? '一覧外の作品'}　
          {labels[r.action]}（操作前 第{r.previous_revision}版・{r.action==='restore'?'ゴミ箱':r.previous_hidden?'非表示':r.previous_archive?'流星垓':'公開'}）</li>;
      })}</ol></>}
  </section>;
}

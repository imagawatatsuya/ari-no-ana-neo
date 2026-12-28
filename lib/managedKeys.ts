import {supabase} from '../services/supabaseClient';
import {unsealDraft} from './adminDraftCrypto';

export async function managedKey(owner:string) {
  const client=supabase;
  if (!client || !owner) throw Error();
  const {data:{session}}=await client.auth.getSession();
  if(session?.user.id!==owner) throw Error();
  const {data,error}=await client.rpc('admin_manuscript_key')
    .setHeader('Authorization','Bearer '+session.access_token);
  const current=(await client.auth.getSession()).data.session;
  if(error || current?.user.id!==owner || current.access_token!==session.access_token ||
    typeof data!=='string' || !/^[a-f0-9]{64}$/.test(data)) throw Error('原稿の鍵を取得できません。接続と管理者権限を確認してください。');
  return data;
}
export type Entry = { damaged?: boolean; id: string; revision: number; label: string; updatedAt: string; trashedAt: string | null; publishedId: string | null };
export type NamedEntry=Entry & {title:string};
export async function decodeLabels(rows:Entry[],owner:string,key:string,valid:()=>boolean,cache:NamedEntry[]=[]){
  const decoded:NamedEntry[]=[];
  for(let i=0;valid() && i<rows.length;i+=2){
    decoded.push(...await Promise.all(rows.slice(i,i+2).map(async row=>{
      try {
        const known=cache.find(item=>!item.damaged && item.id===row.id && item.label===row.label);
        const title=known?.title ?? await unsealDraft<string>(row.label,key,JSON.stringify(['ari-draft-v1',owner,row.id,'label']));
        if(typeof title!=='string')throw Error();
        return {...row,title};
      }catch{return {...row,title:row.label.startsWith('ari2:')?'復号できない原稿':'旧形式・復旧待ち',damaged:true};}
    })));
  }
  return decoded;
}
export async function privateIndex(owner:string,valid:()=>boolean){
  if(!supabase)throw Error();
  const key=await managedKey(owner);
  const {data:{session}}=await supabase.auth.getSession();
  if(!valid() || session?.user.id!==owner)throw Error();
  const {data,error}=await supabase.rpc('admin_draft_action',{action:'list'}).setHeader('Authorization','Bearer '+session.access_token);
  if(error || !Array.isArray(data))throw Error();
  const rows=await decodeLabels(data,owner,key,valid);
  if((await supabase.auth.getSession()).data.session?.user.id!==owner)throw Error();
  return rows;
}

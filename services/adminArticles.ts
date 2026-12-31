import { profileFields } from '../lib/authorProfile';
import { supabase } from './supabaseClient';
import { normalizeAuthorIndentMode, type Novel } from '../types';
import { auditArticle } from '../lib/articleAudit';

const incomplete = () => new Error('管理データが更新されたか取得できません。一覧を再取得してください。');

async function page(owner:string, offset:number, ids?:string[]) {
  if (!supabase) throw incomplete();
  const session = (await supabase.auth.getSession()).data.session;
  if (!session || session.user.id !== owner) throw incomplete();
  const { data, error } = await supabase.rpc('admin_article_page', {start_at:offset, requested:ids ?? null})
    .setHeader('Authorization','Bearer '+session.access_token);
  if (error || !Array.isArray(data?.items) || !Number.isSafeInteger(data.total) ||
      (await supabase.auth.getSession()).data.session?.user.id !== owner) throw incomplete();
  const items: Novel[] = data.items.map((n:any) => {
    if (!n.id || !Number.isSafeInteger(n.revision) || !Number.isSafeInteger(n.comment_count) ||
        typeof n.is_hidden !== 'boolean' || typeof n.is_ryuseigai !== 'boolean' ||
        (ids && typeof n.body !== 'string')) throw incomplete();
    return {
      id:n.id, title:n.title, ...profileFields(n.x_handle), author:n.author, date:n.date, viewCount:Number(n.view_count),
      revision:n.revision, trashedAt:n.trashed_at, commentCount:n.comment_count, voteCount:0, voteSum:0,
      isHidden:n.is_hidden, isRyuseigai:n.is_ryuseigai, body:ids ? n.body : '',
      description:ids ? n.description ?? undefined : undefined,
      authorMessage:ids ? n.author_message ?? undefined : undefined,
      authorIndentMode:normalizeAuthorIndentMode(n.author_indent_mode,'raw'),
    };
  });
  return {items,total:data.total as number};
}

export async function adminIndex(owner:string) {
  const rows:Novel[] = [];
  let count: number | undefined;
  do {
    const {items,total} = await page(owner,rows.length);
    if ((count !== undefined && count !== total) || (!items.length && total > rows.length)) throw incomplete();
    count = total;
    rows.push(...items);
  } while (rows.length < count);
  if (rows.length !== count || new Set(rows.map(n=>n.id)).size !== count) throw incomplete();
  return rows;
}

export async function adminDetail(owner:string, summary:Novel) {
  if (!owner) return summary;
  const {items} = await page(owner,0,[summary.id]);
  if (items.length !== 1 || items[0].id !== summary.id || items[0].revision !== summary.revision) throw incomplete();
  return items[0];
}

export async function auditIndex(owner:string, rows:Novel[]) {
  const findings = [];
  for (let i=0;i<rows.length;i+=20) {
    const part = rows.slice(i,i+20);
    const items = owner ? (await page(owner,0,part.map(n=>n.id))).items : part;
    for (const novel of part) {
      const item = items.find(n=>n.id === novel.id);
      if (!item || item.revision !== novel.revision) throw incomplete();
      const result = auditArticle(item.body);
      if (result.count) findings.push({novel,...result});
    }
  }
  if (owner) {
    const latest = (await adminIndex(owner)).filter(n=>!n.trashedAt);
    if (latest.length !== rows.length || latest.some((n,i)=>n.id!==rows[i].id || n.revision!==rows[i].revision))
      throw incomplete();
  }
  return findings;
}

export async function latestArticle(owner:string,id:string) {
  const {items} = await page(owner,0,[id]);
  if (items.length!==1 || items[0].id!==id || items[0].trashedAt) throw incomplete();
  return items[0];
}

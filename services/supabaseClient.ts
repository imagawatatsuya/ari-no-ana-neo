import { createClient } from '@supabase/supabase-js';
import { editionRoute } from '../router';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

// キーが設定されている場合のみクライアントを作成
// 設定されていない場合はnullとなり、App.tsx側でローカルストレージモードにフォールバックする
export const supabase = (supabaseUrl && supabaseAnonKey && !editionRoute)
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;

// A null token provider uses only the configured public key, without an Auth
// client, session storage, or waiting for an in-progress session refresh.
export const publicReader = (supabaseUrl && supabaseAnonKey)
  ? createClient(supabaseUrl, supabaseAnonKey, { accessToken: async () => null })
  : null;

/** Pin the membership check and any subsequent private read to the same session. */
export async function verifiedAdminToken(owner: string) {
  if (!supabase) throw Error();
  const {data:{session},error} = await supabase.auth.getSession();
  if (error || !session || session.user.id !== owner) throw Error();
  const result = await supabase.from('admin_users').select('user_id').eq('user_id',owner)
    .maybeSingle().setHeader('Authorization','Bearer '+session.access_token);
  if (result.error) throw result.error;
  return result.data?.user_id === owner ? session.access_token : null;
}

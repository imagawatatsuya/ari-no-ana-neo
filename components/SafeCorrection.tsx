import { useRef, useState } from 'react';
import { supabase } from '../services/supabaseClient';
import { sealDraft, unsealDraft } from '../lib/adminDraftCrypto';
import type { Novel } from '../types';
import { publicationErrors } from '../lib/manuscriptValidation';

type Snapshot = { title: string; body: string; author: string; description: string;
  authorMessage: string; authorIndentMode: string; isHidden: boolean; isRyuseigai: boolean };
const recoveryKey = 'ari-correction-recovery-v1';
type Recovery = { id: string; op: string };
function remember(item: Recovery) {
  const list = JSON.parse(sessionStorage.getItem(recoveryKey) || '[]') as Recovery[];
  sessionStorage.setItem(recoveryKey, JSON.stringify([...list.filter(x => x.op !== item.op), item]));
}
function contextFor(id: string, op: string) { return JSON.stringify(['ari-correction-v1', id, op]); }
export function correctionSnapshot(n: Novel): Snapshot {
  return { title: n.title, body: n.body, author: n.author, description: n.description || '',
    authorMessage: n.authorMessage || '', authorIndentMode: n.authorIndentMode || 'raw',
    isHidden: !!n.isHidden, isRyuseigai: !!n.isRyuseigai };
}

export function SafeCorrection({ novel, patch, onDone }: {
  novel: Novel; patch: Pick<Snapshot, 'title'|'body'|'author'|'description'|'authorMessage'>;
  onDone: () => Promise<void>;
}) {
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<string | null>(null);
  const pendingPatch = useRef<string | null>(null);
  const [email, setEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [reauth, setReauth] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const expected = correctionSnapshot(novel);
  const changed = (Object.keys(patch) as (keyof typeof patch)[]).filter(k => patch[k] !== expected[k]);
  const submit = async () => {
    if (!supabase || busy || !password) return;
    if (patch.body !== novel.body && publicationErrors(patch.body).length) { setMessage('原稿の点検エラーを修正してください。'); return; }
    setBusy(true);
    const op = pending.current ?? crypto.randomUUID();
    pending.current = op;
    pendingPatch.current ??= JSON.stringify(patch);
    const context = contextFor(novel.id, op);
    try {
      remember({ id: novel.id, op });
      const prior = await supabase.rpc('admin_correct_novel', {
        target_id: novel.id, expected: {}, patch: {}, backup: '', operation_id: op, action: 'result',
      });
      if (prior.error) throw new Error('connection');
      if (pendingPatch.current !== JSON.stringify(patch)) {
        if (prior.data?.done) {
          pending.current = null; pendingPatch.current = null;
          setMessage('前の反映は完了しています。現在の編集内容を保持しています。再読み込みして確認してください。');
          return;
        }
        pending.current = null; pendingPatch.current = null;
        setMessage('前の反映は未完了です。現在の変更差分を確認してください。'); return;
      }
      if (!prior.data?.done) {
        const backup = await sealDraft(expected, password, context);
        const check = await unsealDraft<Snapshot>(backup, password, context);
        if (JSON.stringify(check) !== JSON.stringify(expected)) throw new Error('backup');
        const result = await supabase.rpc('admin_correct_novel', {
          target_id: novel.id, expected, patch: { ...expected, ...patch }, backup, operation_id: op,
        });
        if (result.error?.code === '40001') { pending.current = null; pendingPatch.current = null; setMessage('他の更新と競合しました。原稿を保持しています。'); return; }
        if (result.error?.message === 'reauth_required') {
          pending.current = null; pendingPatch.current = null; setReauth(true); setMessage('管理者の本人確認が必要です。'); return;
        }
        if (result.error) throw new Error('update');
      }
      setPassword(''); pending.current = null; pendingPatch.current = null; setConfirm(false);
      await onDone();
    } catch {
      setMessage('結果を確認できません。同じ操作で再確認してください。原稿は保持しています。');
    } finally { setBusy(false); }
  };
  return <section aria-label="安全な校正反映">
    {!confirm ? <button type="button" onClick={() => setConfirm(true)}>変更差分を確認</button> : <>
      <p>変更項目　{changed.join('、') || 'なし'}</p>
      {changed.includes('body') && <details><summary>本文の変更を確認</summary>
        <pre>{expected.body}</pre><pre>{patch.body}</pre></details>}
      <label>復元用の暗号化パスフレーズ
        <input type="password" autoComplete="off" value={password} onChange={e => setPassword(e.target.value)} />
      </label>
      <p>復元にはこのパスフレーズが必要です。安全な場所に保管してください。反映には直近の管理者ログインが必要です。</p>
      {reauth && <form onSubmit={async e => {
        e.preventDefault();
        if (!supabase) return;
        const { data: before } = await supabase.auth.getUser();
        const { data, error } = await supabase.auth.signInWithPassword({ email, password: loginPassword });
        setLoginPassword('');
        if (error || !before.user || data.user?.id !== before.user.id) {
          if (!error) await supabase.auth.signOut();
          setMessage('同じ管理者で本人確認してください。'); return;
        }
        setReauth(false); setEmail(''); setMessage('本人確認が完了しました。もう一度反映してください。');
      }}>
        <label>管理者メール<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label>管理者パスワード<input type="password" autoComplete="current-password" required value={loginPassword} onChange={e => setLoginPassword(e.target.value)} /></label>
        <button>本人確認</button>
      </form>}
      <button type="button" disabled={busy || !password || !changed.length} onClick={() => void submit()}>
        {pending.current ? '反映結果を確認' : '暗号化バックアップを作成して反映'}
      </button>
      <button type="button" disabled={busy || !!pending.current} onClick={() => { setPassword(''); setConfirm(false); }}>戻る</button>
    </>}
    <p role="status">{message}</p>
    {pending.current && <p>操作番号　{pending.current}</p>}
  </section>;
}

// Recovery only opens a local editing proposal. It never writes to a publication.
export function CorrectionRecovery({ onOpen }: { onOpen: (id: string, snapshot: Snapshot) => void }) {
  const [id, setId] = useState('');
  const [op, setOp] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<Recovery[]>(() => {
    try { return JSON.parse(sessionStorage.getItem(recoveryKey) || '[]'); } catch { return []; }
  });
  const list = async () => {
    if (!supabase || busy) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc('admin_correct_novel', {
        target_id: '0', operation_id: crypto.randomUUID(), expected: {}, patch: {}, backup: '', action: 'list',
      });
      if (error || !Array.isArray(data)) throw new Error();
      setItems(data); setMessage(data.length ? 'バックアップ一覧を取得しました。' : 'バックアップはありません。');
    } catch { setMessage('バックアップ一覧を取得できませんでした。'); }
    finally { setBusy(false); }
  };
  const restore = async () => {
    if (!supabase || busy || !id || !op || !password) return;
    setBusy(true); setMessage('');
    try {
      const { data, error } = await supabase.rpc('admin_correct_novel', {
        target_id: id, operation_id: op, expected: {}, patch: {}, backup: '', action: 'restore',
      });
      if (error || !data?.ciphertext) throw new Error();
      const snapshot = await unsealDraft<Snapshot>(data.ciphertext, password, contextFor(id, op));
      if (!snapshot.title || typeof snapshot.body !== 'string' || typeof snapshot.author !== 'string') throw new Error();
      onOpen(id, snapshot); setPassword(''); setMessage('復元候補を編集画面に開きました。');
    } catch { setMessage('復元できません。操作番号、パスフレーズ、管理者の再ログインを確認してください。'); }
    finally { setBusy(false); }
  };
  return <details><summary>校正前のバックアップを開く</summary>
    <button type="button" disabled={busy} onClick={() => void list()}>保存済み一覧を取得</button>
    {items.map(x => <button key={x.op} type="button" onClick={() => { setId(x.id); setOp(x.op); }}>{x.id}　{x.op}</button>)}
    <label>記事 ID<input value={id} onChange={e => setId(e.target.value.trim())} /></label>
    <label>操作番号<input value={op} onChange={e => setOp(e.target.value.trim())} /></label>
    <label>復元用パスフレーズ<input type="password" autoComplete="off" value={password} onChange={e => setPassword(e.target.value)} /></label>
    <button type="button" disabled={busy || !id || !op || !password} onClick={() => void restore()}>復元候補を開く</button>
    <p role="status">{message}</p>
  </details>;
}

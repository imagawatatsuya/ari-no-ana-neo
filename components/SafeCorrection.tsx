import { latestArticle } from '../services/adminArticles';
import { useLayoutEffect, useRef, useState } from 'react';
import { supabase } from '../services/supabaseClient';
import { sealDraft, unsealDraft } from '../lib/adminDraftCrypto';
import type { Novel } from '../types';
import { compatibleEdit } from '../lib/compatibleEdit';

type Snapshot = { revision?: number; title: string; body: string; author: string; description: string;
  authorMessage: string; authorIndentMode: string; isHidden: boolean; isRyuseigai: boolean };
type Recovery = { id: string; op: string };
function contextFor(id: string, op: string) { return JSON.stringify(['ari-correction-v1', id, op]); }
export function correctionSnapshot(n: Novel): Snapshot {
  return { revision:n.revision, title: n.title, body: n.body, author: n.author, description: n.description || '',
    authorMessage: n.authorMessage || '', authorIndentMode: n.authorIndentMode || 'raw',
    isHidden: !!n.isHidden, isRyuseigai: !!n.isRyuseigai };
}

export function SafeCorrection({ checkpoint, novel, patch, onDone, busy, lock, unlock, owner }: {
  checkpoint: (operation:string,password:string) => Promise<boolean>;
  novel: Novel; patch: Pick<Snapshot, 'title'|'body'|'author'|'description'|'authorMessage'>;
  onDone: () => Promise<boolean>; busy: boolean; lock: () => boolean; unlock: () => void; owner: string;
}) {
  const live = useRef(false);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const pending = useRef<string | null>(null);
  const pendingPatch = useRef<string | null>(null);
  const [retryAllowed, setRetryAllowed] = useState(false);
  const frozen = useRef<{ backup: string } | null>(null);
  const [email, setEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [reauth, setReauth] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [conflict,setConflict] = useState(false);
  const [latest,setLatest] = useState<Snapshot>();
  const expected = correctionSnapshot(novel);
  const changed = (Object.keys(patch) as (keyof typeof patch)[]).filter(k => patch[k] !== expected[k]);
  const submit = async (intent: 'initial'|'check'|'retry' = 'initial') => {
    if ((intent === 'initial') !== !pending.current || (intent === 'retry' && !retryAllowed)) return;
    const checking = intent === 'check';
    if (!supabase || busy || (!saved && !checking && !password)) return;
    if (!saved && !checking && password.length < 16) { setMessage('新しいバックアップには16文字以上のパスフレーズを使ってください。'); return; }
    if (!saved && !checking && !compatibleEdit(novel.body, patch.body)) { setMessage('新しい指摘、注釈の対応変更、文字数超過を確認してください。'); return; }
    if (!lock()) return;
    if (saved && saved !== JSON.stringify(patch)) {
      unlock(); setMessage('反映後に入力が変わりました。原稿を保持しました。最新の作品と照合してください。'); return;
    }
    if (saved) {
      try { if (!await onDone()) setMessage('反映済みです。一覧の再取得に失敗しました。'); }
      finally { unlock(); }
      return;
    }
    try {
      setRetryAllowed(false);
      if (!pending.current) frozen.current = null;
      const op = pending.current ?? crypto.randomUUID();
      pending.current = op;
      const fingerprint = JSON.stringify([owner, novel.id, expected, patch]);
      pendingPatch.current ??= fingerprint;
      const context = contextFor(novel.id, op);
      const { data: { session } } = await supabase.auth.getSession();
      if (!live.current || !session || session.user.id !== owner) { setMessage('同じ管理者でログインしてください。'); return; }
      const prior = await supabase.rpc('admin_correct_novel', {
        target_id: novel.id, expected: {}, patch: {}, backup: '', operation_id: op, action: 'result',
      }).setHeader('Authorization', 'Bearer ' + session.access_token);
      if (prior.error || typeof prior.data?.done !== 'boolean') throw new Error('connection');
      if (!live.current) return;
      if (pendingPatch.current !== fingerprint) {
        if (prior.data?.done) {
          pending.current = null; pendingPatch.current = null;
          setMessage('前の反映は完了しています。現在の編集内容を保持しています。再読み込みして確認してください。');
          return;
        }
        setMessage('前の反映を確認できません。入力が変わったため再送を停止しています。'); return;
      }
      if (!prior.data?.done) {
        if (checking) {
          setRetryAllowed(true);
          setMessage('反映の完了を確認できませんでした。再試行すると記事が更新されます。'); return;
        }
        const backup = frozen.current?.backup ?? await sealDraft(expected, password, context);
        const check = await unsealDraft<Snapshot>(backup, password, context);
        if (JSON.stringify(check) !== JSON.stringify(expected)) throw new Error('backup');
        if (!live.current) return;
        if (!frozen.current && !await checkpoint(op, password)) {
          pending.current = null; pendingPatch.current = null;
          setMessage('端末に退避できないため反映を中止しました。入力は保持しています。'); return;
        }
        frozen.current = { backup };
        const { data: active } = await supabase.auth.getSession();
        if (!live.current || active.session?.user.id !== owner) return;
        const result = await supabase.rpc('admin_correct_novel', {
          target_id: novel.id, expected, patch: { ...expected, ...patch }, backup, operation_id: op,
        }).setHeader('Authorization', 'Bearer ' + active.session.access_token);
        if (result.error?.code === '23514' || result.error?.code === '22023') {
          pending.current = null; pendingPatch.current = null;
          setMessage('保存条件を満たしていません。文字数や注釈の対応を確認してください。入力は保持しています。'); return;
        }
        if (result.error?.code === '40001') { pending.current = null; pendingPatch.current = null; setConflict(true); setMessage('他の更新と競合しました。原稿を保持しています。'); return; }
        if (result.error?.message === 'reauth_required') {
          pending.current = null; pendingPatch.current = null; setReauth(true); setMessage('管理者の本人確認が必要です。'); return;
        }
        if (result.error || result.data?.done !== true) throw new Error('update');
      }
      if (!live.current) return;
      setPassword(''); pending.current = null; pendingPatch.current = null;
      setSaved(JSON.stringify(patch));
      if (!await onDone()) setMessage('反映済みです。一覧の更新に失敗しました。再取得してください。');
    } catch {
      setMessage('結果を確認できません。同じ操作で再確認してください。原稿は保持しています。');
    } finally { unlock(); }
  };
  return <section aria-label="安全な校正反映">
    {conflict && <>
      <button type="button" disabled={busy} onClick={async()=>{
        if (!lock()) return;
        setLatest(undefined);
        try { setLatest(correctionSnapshot(await latestArticle(owner,novel.id))); }
        catch { setMessage('最新版を取得できません。入力は保持しています。'); }
        finally { unlock(); }
      }}>最新版と比較</button>
      {latest && <div className="draft-diff">{[correctionSnapshot(novel),latest,patch].map((entry,i)=><div key={i}>
        <strong>{i===0?'編集開始時':i===2?'編集中の入力':'取得時の最新版（第'+latest.revision+'版）'}</strong>
        <pre>{[entry.title,entry.author,entry.description,entry.authorMessage,entry.body].join('\n')}</pre>
      </div>)}</div>}
    </>}
    {saved ? <button type="button" disabled={busy} onClick={() => void submit()}>一覧を再取得</button> : !confirm ? <button type="button" onClick={() => setConfirm(true)}>変更差分を確認</button> : <>
      <p>変更項目　{changed.join('、') || 'なし'}</p>
      {changed.includes('body') && <details><summary>本文の変更を確認</summary>
        <pre>{expected.body}</pre><pre>{patch.body}</pre></details>}
      <label>復元用の暗号化パスフレーズ
        <input type="password" autoComplete="off" disabled={busy || !!pending.current} value={password} onChange={e => setPassword(e.target.value)} />
      </label>
      <p>復元にはこのパスフレーズが必要です。安全な場所に保管してください。反映には直近の管理者ログインが必要です。</p>
      {reauth && <form onSubmit={async e => {
        e.preventDefault();
        if (!supabase || !lock()) return;
        try {
          const { data: before } = await supabase.auth.getUser();
          if (before.user?.id !== owner || before.user.email?.toLowerCase() !== email.trim().toLowerCase()) {
            setLoginPassword(''); setMessage('同じ管理者で本人確認してください。'); return;
          }
          const { data, error } = await supabase.auth.signInWithPassword({ email, password: loginPassword });
          setLoginPassword('');
          if (error || !before.user || data.user?.id !== before.user.id) {
            if (!error) await supabase.auth.signOut();
            setMessage('同じ管理者で本人確認してください。'); return;
          }
          setReauth(false); setEmail(''); setMessage('本人確認が完了しました。もう一度反映してください。');
        } catch { setMessage('本人確認に失敗しました。'); } finally { unlock(); }
      }}>
        <label>管理者メール<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label>管理者パスワード<input type="password" autoComplete="current-password" required value={loginPassword} onChange={e => setLoginPassword(e.target.value)} /></label>
        <button disabled={busy}>本人確認</button>
      </form>}
      <button type="button" disabled={busy || reauth || (!pending.current && (!password || !changed.length))} onClick={() => void submit(pending.current ? 'check' : 'initial')}>
        {pending.current ? '反映結果を確認' : '暗号化バックアップを作成して反映'}
      </button>
      {retryAllowed && pending.current && <button type="button" disabled={busy || reauth} onClick={() => void submit('retry')}>反映を再試行</button>}
      <button type="button" disabled={busy || !!pending.current} onClick={() => { setPassword(''); setConfirm(false); }}>戻る</button>
    </>}
    <p role="status">{message}</p>
    {pending.current && <p>操作番号　{pending.current}</p>}
  </section>;
}

// Recovery only opens a local editing proposal. It never writes to a publication.
export function CorrectionRecovery({ onOpen, blocked }: { blocked: boolean;
  onOpen: (id: string, snapshot: Snapshot) => Promise<string | null> }) {
  const [id, setId] = useState('');
  const [op, setOp] = useState('');
  const live = useRef(false);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<Recovery[]>([]);
  const current = useRef(onOpen);
  useLayoutEffect(() => { current.current = onOpen; });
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
      if (!live.current) return;
      const failure = await current.current(id, snapshot);
      if (failure) { setMessage(failure); return; } setPassword(''); setMessage('復元候補を編集画面に開きました。');
    } catch { setMessage('復元できません。操作番号、パスフレーズ、管理者の再ログインを確認してください。'); }
    finally { setBusy(false); }
  };
  return <details><summary>校正前のバックアップを開く</summary>
    <fieldset disabled={busy || blocked}>
    <button type="button" disabled={busy} onClick={() => void list()}>保存済み一覧を取得</button>
    {items.map(x => <button key={x.op} type="button" onClick={() => { setId(x.id); setOp(x.op); }}>{x.id}　{x.op}</button>)}
    <label>記事 ID<input value={id} onChange={e => setId(e.target.value.trim())} /></label>
    <label>操作番号<input value={op} onChange={e => setOp(e.target.value.trim())} /></label>
    <label>復元用パスフレーズ<input type="password" autoComplete="off" disabled={busy} value={password} onChange={e => setPassword(e.target.value)} /></label>
    <button type="button" disabled={busy || !id || !op || !password} onClick={() => void restore()}>復元候補を開く</button>
    </fieldset><p role="status">{message}</p>
  </details>;
}

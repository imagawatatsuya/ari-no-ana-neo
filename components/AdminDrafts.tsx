import { useEffect, useRef, useState } from 'react';
import { supabase } from '../services/supabaseClient';
import { emptyDraft, sealDraft, unsealDraft, type DraftFields } from '../lib/adminDraftCrypto';
import { FootnoteRenderer } from './FootnoteRenderer';
import { AnnotationTools, editPreviewNote, type Revision } from './AnnotationTools';
import { ManuscriptEditor, type EditorHandle } from './ManuscriptEditor';
import { AuthorIndentModeControl } from './AuthorIndentModeControl';
import { formatReaderBody } from '../services/jisageAdapter';
import { usePreviewReturn } from './usePreviewReturn';
import { NearbyPreview } from './NearbyPreview';
import { PreviewReturnButton } from './PreviewReturnButton';
import { publicationErrors } from '../lib/manuscriptValidation';

type Entry = { id: string; revision: number; label: string; updatedAt: string; trashedAt: string | null; publishedId: string | null };
type Current = { id: string; revision: number; publishedId: string | null };
type Reply = { id: string; revision: number; body: string; label: string; novelId?: string; publishedId: string | null };
type Props = { userId: string; onPublished: () => void; leaveGuard: React.MutableRefObject<(() => Promise<boolean>) | null> };

type LockedEdit = { ciphertext: Promise<string>; current: Current | null };
// Scoped to this page, surviving a transient sign-out without writing plaintext.
const lockedEdits = new Map<string, LockedEdit>();
export function AdminDrafts({ userId, onPublished, leaveGuard }: Props) {
  const [password, setPassword] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [entries, setEntries] = useState<(Entry & { title: string })[]>([]);
  const [current, setCurrent] = useState<Current | null>(null);
  const [fields, setFields] = useState<DraftFields>(emptyDraft);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [hint, setHint] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [history, setHistory] = useState<{ revision: number; savedAt: string }[] | null>(null);
  const [dirty, setDirty] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [reauth, setReauth] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const previewReturn = usePreviewReturn(area, preview, () => { setPreview(true); setConfirm(false); });
  const returnToEdit = (position?: number, index?: number) => {
    if (uncertain || busy) return;
    previewReturn.returnAt(position, index); setPreview(false); setConfirm(false);
  };
  const [baseline, setBaseline] = useState('');
  const editor = useRef<EditorHandle>(null);
  const generation = useRef(0);
  const running = useRef(false);
  const op = useRef<string | null>(null);
  const operationKey = 'ari-draft-publication:' + userId;
  const passwordRef = useRef('');
  const recovery = useRef<LockedEdit | null>(lockedEdits.get(userId) ?? null);
  const context = (id: string, kind: string) => JSON.stringify(['ari-draft-v1', userId, id, kind]);
  async function call(action: string, args: Record<string, unknown> = {}) {
    if (!supabase) throw new Error('offline');
    const g = generation.current;
    const { data: {session} } = await supabase.auth.getSession();
    if (generation.current !== g || session?.user.id !== userId) throw new Error('同じ管理者でログインしてください。');
    const { data, error } = await supabase.rpc('admin_draft_action', { action, ...args })
      .setHeader('Authorization', 'Bearer ' + session.access_token);
    if (generation.current !== g) throw new Error('再確認してください。');
    if (error?.message === 'reauth_required') setReauth(true);
    if (error) throw new Error(error.code === '40001' ? '他の端末で更新されています。原稿を保持して一覧から確認してください。'
      : error.message === 'reauth_required' ? '公開には管理者の再ログインが必要です。原稿は保持されています。'
      : '処理できませんでした。権限と接続を確認してください。');
    return data;
  }
  const preserve = () => {
    if ((dirtyRef.current || op.current) && passwordRef.current) {
      const ciphertext = sealDraft(fieldsRef.current, passwordRef.current, context('recovery', 'body'));
      void ciphertext.catch(() => {});
      recovery.current = { ciphertext, current: currentRef.current };
      lockedEdits.set(userId, recovery.current);
    }
  };
  const lock = () => {
    preserve();
    generation.current++;
    setLoginEmail(''); setLoginPassword(''); setReauth(false);
    passwordRef.current = '';
    setPassword(''); setUnlocked(false); setEntries([]); setCurrent(null); setBaseline(''); setFields(emptyDraft());
    setPreview(false); setConfirm(false); setHistory(null); setDirty(false); setMessage('原稿を施錠しました。');
  };
  const dirtyRef = useRef(dirty);
  const fieldsRef = useRef(fields);
  const currentRef = useRef(current);
  dirtyRef.current = dirty;
  fieldsRef.current = fields;
  currentRef.current = current;
  useEffect(() => {
    const hide = () => { if (document.hidden) lock(); };
    const pagehide = () => lock();
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', pagehide);
    return () => { preserve(); generation.current++; passwordRef.current = ''; document.removeEventListener('visibilitychange', hide); window.removeEventListener('pagehide', pagehide); };
  }, []);
  useEffect(() => {
    if (!unlocked || !supabase) return;
    let active = true;
    const check = async () => {
      const { data: session } = await supabase!.auth.getSession();
      if (!active) return;
      if (session.session?.user.id !== userId) { lock(); return; }
      const { error } = await supabase!.rpc('admin_draft_action', { action: 'key_check' })
        .setHeader('Authorization', 'Bearer ' + session.session.access_token);
      if (active && error) lock();
    };
    const timer = window.setInterval(() => void check().catch(() => { if (active) lock(); }), 60000);
    return () => { active = false; window.clearInterval(timer); };
  }, [unlocked, userId]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  async function run(fn: (valid: () => boolean) => Promise<void>) {
    if (running.current) return;
    running.current = true; setBusy(true);
    const g = generation.current;
    const valid = () => generation.current === g;
    try { await fn(valid); } catch (e) {
      if (valid() && dirtyRef.current) setSaveFailed(true);
      if (valid()) setMessage(e instanceof Error && /[ぁ-んァ-ン一-龯]/.test(e.message) ? e.message : '処理に失敗しました。解除情報と接続を確認してください。');
    } finally { running.current = false; setBusy(false); }
  }
  useEffect(() => {
    leaveGuard.current = async () => {
      if (running.current) return false;
      if (op.current) {
        setMessage('公開結果を確認してから移動してください。');
        return false;
      }
      if (recovery.current && !unlocked) {
        setMessage('未保存の原稿があります。解除して保存してください。');
        return false;
      }
      if (!dirtyRef.current) return true;
      let saved = false;
      await run(async valid => { saved = !!(await save(valid)); });
      return saved;
    };
    return () => { leaveGuard.current = null; };
  });
  async function refresh(secret: string, valid: () => boolean) {
    const rows = await call('list') as Entry[];
    const decoded = await Promise.all(rows.map(async row => ({
      ...row, title: await unsealDraft<string>(row.label, secret, context(row.id, 'label')),
    })));
    if (valid()) setEntries(decoded);
  }
  const unlock = () => void run(async valid => {
    if (password.length < 16) throw new Error('16文字以上の解除用パスフレーズを入力してください。');
    let check = await call('key_check') as { ciphertext: string } | null;
    if (!check) {
      if (!window.confirm('初回の解除情報を登録します。パスワード管理アプリに保管しましたか？')) return;
      const ciphertext = await sealDraft('verified', password, context('key', 'check'));
      if (!valid()) return;
      check = await call('key_register', { encrypted_body: ciphertext }) as { ciphertext: string };
    }
    const verified = await unsealDraft<string>(check.ciphertext, password, context('key', 'check'));
    if (verified !== 'verified') throw new Error('解除情報を確認できませんでした。');
    await refresh(password, valid);
    if (!valid()) return;
    if (recovery.current) {
      const saved = recovery.current;
      const value = await unsealDraft<DraftFields>(await saved.ciphertext, password, context('recovery', 'body'));
      if (!valid()) return;
      setBaseline(value.body); setFields(value); setCurrent(saved.current); setDirty(!op.current);
      if (op.current) { setConfirm(true); setPreview(true); }
      setMessage('このタブの未保存原稿を復元しました。');
    } else setMessage('');
    const pending = sessionStorage.getItem(operationKey);
    if (pending) {
      type Pending = { operation: string; current: Current };
      const saved = pending.startsWith('{') ? JSON.parse(pending) as Pending
        : await unsealDraft<Pending>(pending, password, context('pending','operation'));
      if (!valid()) return;
      op.current = saved.operation;
      const result = await call('result', { operation_id: saved.operation });
      if (!valid()) return;
      if (result) {
        sessionStorage.removeItem(operationKey); op.current = null;
        setBaseline(''); setFields(emptyDraft()); setCurrent(null); setDirty(false); setConfirm(false); setPreview(false); setUncertain(false);
        setMessage('公開済みであることを確認しました。'); onPublished();
      } else {
        const r = await call('get', { draft_id: saved.current.id }) as Reply;
        const value = await unsealDraft<DraftFields>(r.body, password, context(saved.current.id, 'body'));
        if (!valid()) return;
        setBaseline(value.body); setFields(value); setCurrent(saved.current); setConfirm(true); setPreview(true);
      }
    }
    if (op.current) { setUncertain(true); setMessage('公開結果を確認してください。'); }
    if (!valid()) return;
    lockedEdits.delete(userId); recovery.current = null;
    passwordRef.current = password; setPassword(''); setUnlocked(true);
  });
  const editVersion = useRef(0);
  const change = (patch: Partial<DraftFields>) => {
    if (running.current || op.current || !passwordRef.current) return;
    editVersion.current++;
    fieldsRef.current = { ...fieldsRef.current, ...patch };
    dirtyRef.current = true;
    setFields(fieldsRef.current); setDirty(true); setConfirm(false); setMessage('');
  };
  async function save(valid: () => boolean, snapshot = fields, target = current, automatic = false): Promise<Current | null> {
    const version = editVersion.current;
    const id = target?.id ?? crypto.randomUUID();
    const secret = passwordRef.current;
    const [body, label] = await Promise.all([
      sealDraft(snapshot, secret, context(id, 'body')),
      sealDraft(snapshot.title, secret, context(id, 'label')),
    ]);
    if (!valid()) return null;
    const r = await call(target ? (automatic ? 'autosave' : 'save') : 'create', {
      draft_id: id, expected_revision: target?.revision ?? null, encrypted_body: body, encrypted_label: label,
    }) as Reply;
    if (!valid()) return null;
    const next = { id: r.id, revision: r.revision, publishedId: target?.publishedId ?? null };
    setCurrent(next);
    setEntries(list => list.map(row => row.id === next.id ? { ...row, revision: next.revision, title: snapshot.title } : row));
    if (version !== editVersion.current) return null;
    dirtyRef.current = false; setSaveFailed(false);
    setDirty(false); setMessage('保存済み ' + new Date().toLocaleTimeString());
    return next;
  }
  const open = (id: string) => void run(async valid => {
    if (dirtyRef.current && !await save(valid)) return;
    const r = await call('get', { draft_id: id }) as Reply;
    const value = await unsealDraft<DraftFields>(r.body, passwordRef.current, context(id, 'body'));
    if (!valid()) return;
    setBaseline(value.body); setFields(value); setCurrent({ id, revision: r.revision, publishedId: r.publishedId });
    setDirty(false); setPreview(false); setConfirm(false); setHistory(null); setMessage('');
  });
  const apply = (r: Revision) => {
    if (r.text.length > 100000) { setHint('本文は100000文字以内にしてください。'); return; }
    const scroll = area.current?.scrollTop ?? 0;
    change({ body: r.text });
    setHint(r.hint ?? '');
    requestAnimationFrame(() => editor.current?.reveal(r, scroll));
  };
  const saveClick = () => void run(async valid => { await save(valid); if (valid()) await refresh(passwordRef.current, valid); });
  useEffect(() => {
    if (!unlocked || !dirty || busy || confirm || saveFailed) return;
    const timer = window.setTimeout(() => {
      void run(async valid => { await save(valid, fields, current, true); if (valid()) await refresh(passwordRef.current, valid); });
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [unlocked, dirty, busy, confirm, fields, current, saveFailed]);
  const prepare = () => void run(async valid => {
    if (!fields.title.trim() || !fields.body.trim() || !fields.author.trim()) throw new Error('タイトル、本文、作者名を入力してください。');
    const next = dirty || !current ? await save(valid) : current;
    if (next && valid()) { if (!preview) previewReturn.capture(); setConfirm(true); setPreview(true); }
  });
  const publish = () => void run(async valid => {
    if (!current || dirty || !confirm) return;
      if (current.publishedId) throw new Error('公開済み記事の更新は作品管理の校正画面から行ってください。');
    if (publicationErrors(fields.body).length) throw new Error('原稿の点検エラーを修正してから公開してください。');
    op.current ??= crypto.randomUUID();
    const encrypted = await sealDraft({ operation: op.current, current }, passwordRef.current, context('pending','operation'));
    if (!valid()) return;
    sessionStorage.setItem(operationKey, encrypted);
    setUncertain(true);
    // An uncertain response is resolved with the same operation ID before retrying.
    let result = await call('result', { operation_id: op.current }) as Reply | null;
    if (!valid()) return;
    if (!result) result = await call('publish', {
      draft_id: current.id, expected_revision: current.revision, operation_id: op.current, publication: fields,
    }) as Reply;
    if (!valid()) return;
    sessionStorage.removeItem(operationKey);
    op.current = null; setUncertain(false); setConfirm(false); setCurrent(null); setBaseline(''); setFields(emptyDraft()); setPreview(false);
    setMessage('公開しました。'); onPublished(); await refresh(passwordRef.current, valid);
  });
  function resetEditor() {
    setCurrent(null); setBaseline(''); setFields(emptyDraft()); setDirty(false);
    setPreview(false); setConfirm(false); setHistory(null); setHint(''); setMessage(''); setSaveFailed(false);
  }
  const action = (entry: Entry, action: string) => void run(async valid => {
    if (!window.confirm(action === 'delete' ? '履歴も完全に削除しますか？' : 'この原稿を移動しますか？')) return;
    let revision = entry.revision;
    if (current?.id === entry.id && dirtyRef.current) {
      if (action !== 'trash') return;
      const saved = await save(valid);
      if (!saved) return;
      revision = saved.revision;
    }
    await call(action, { draft_id: entry.id, expected_revision: revision });
    if (!valid()) return;
    if (current?.id === entry.id) resetEditor();
    await refresh(passwordRef.current, valid);
  });
  const loadHistory = () => void run(async valid => {
    if (!current) return;
    const rows = await call('history', { draft_id: current.id }) as { revision: number; savedAt: string }[];
    if (valid()) setHistory(rows);
  });
  const restoreVersion = (revision: number) => void run(async valid => {
    if (!current || !window.confirm('選んだ版を編集欄に復元しますか？')) return;
    let target = current;
    if (dirty) { const saved = await save(valid); if (!saved) return; target = saved; }
    const r = await call('revision', { draft_id: target.id, restore_revision: revision }) as Reply;
    const value = await unsealDraft<DraftFields>(r.body, passwordRef.current, context(target.id, 'body'));
    if (valid()) { editVersion.current++; setFields(value); setDirty(true); setHistory(null); setConfirm(false); setPreview(false); }
  });
  const renewLogin = () => void run(async valid => {
    if (!supabase) return;
    const { data: before } = await supabase.auth.getUser();
    if (!valid() || before.user?.id !== userId || before.user.email?.toLowerCase() !== loginEmail.trim().toLowerCase()) {
      setLoginPassword(''); throw new Error('同じ管理者アカウントで再ログインしてください。');
    }
    const { data, error } = await supabase.auth.signInWithPassword({ email: loginEmail, password: loginPassword });
    setLoginPassword('');
    if (error || data.user?.id !== userId) {
      if (!error) await supabase.auth.signOut();
      throw new Error('同じ管理者アカウントで再ログインしてください。');
    }
    if (valid()) { setReauth(false); setLoginEmail(''); setMessage('本人確認が完了しました。操作をもう一度実行してください。'); }
  });
  if (!unlocked) return <section className="admin-drafts"><h2>自分の原稿</h2><p>専用の解除用パスフレーズを入力してください。初回は十分に長い値をパスワード管理アプリで生成し、安全に保管してください。同じ値で別端末でも開けます。紛失すると復元できません。</p>
    {reauth && <form onSubmit={e => { e.preventDefault(); renewLogin(); }}>
      <p>初回登録には管理者の再ログインが必要です。</p>
      <input type="email" autoComplete="username" required value={loginEmail} onChange={e => setLoginEmail(e.target.value)} aria-label="管理者メール" />
      <input type="password" autoComplete="current-password" required value={loginPassword} onChange={e => setLoginPassword(e.target.value)} aria-label="管理者パスワード" />
      <button disabled={busy}>本人確認</button>
    </form>}
    <form onSubmit={e => { e.preventDefault(); unlock(); }}><input type="password" autoComplete="off" value={password} onChange={e => setPassword(e.target.value)} aria-label="解除用パスフレーズ" /><button disabled={busy}>原稿を開く</button></form><p role="status">{message}</p></section>;
  return <section className="admin-drafts"><h2>自分の原稿</h2><button onClick={lock}>施錠する</button>
    <p role="status">{message} {dirty && (busy ? '処理中…' : '未保存の変更があります。')}
      {saveFailed && dirty && !busy && ' 自動保存を一時停止しました。「保存」で再試行してください。'}</p>
    {reauth && <form onSubmit={e => { e.preventDefault(); renewLogin(); }}>
      <p>公開・完全削除には管理者の再ログインが必要です。</p>
      <input type="email" autoComplete="username" required value={loginEmail} onChange={e => setLoginEmail(e.target.value)} aria-label="管理者メール" />
      <input type="password" autoComplete="current-password" required value={loginPassword} onChange={e => setLoginPassword(e.target.value)} aria-label="管理者パスワード" />
      <button disabled={busy}>本人確認</button>
    </form>}
    <button disabled={busy || uncertain} onClick={() => void run(async valid => {
      if (dirtyRef.current && !await save(valid)) return;
      resetEditor();
    })}>新しい下書き</button>
    <div className="draft-workspace"><div className="draft-list"><h3>原稿一覧</h3>
    <ul>{entries.map(e => <li key={e.id}><strong>{e.title || '無題'}</strong><div className="admin-meta">{e.trashedAt ? 'ごみ箱' : e.publishedId ? '公開済み' : '下書き'}　{new Date(e.updatedAt).toLocaleString()}</div>
      {e.trashedAt ? <><button disabled={busy || uncertain} onClick={() => action(e, 'restore')}>元に戻す</button><button disabled={busy || uncertain} onClick={() => action(e, 'delete')}>完全削除</button></>
      : <><button disabled={busy || uncertain} onClick={() => open(e.id)}>編集</button><button disabled={busy || uncertain} onClick={() => action(e, 'trash')}>ごみ箱へ</button></>}</li>)}</ul></div>
    <div className="draft-editor">
    <div className="draft-edit-actions" aria-label="下書きの操作">
      {!uncertain && <button type="button" disabled={busy} onClick={() => {
        if (preview) returnToEdit();
        else { previewReturn.capture(); setPreview(true); setConfirm(false); }
      }}>{preview ? '← 編集に戻る' : 'プレビュー'}</button>}
      <button type="button" disabled={busy || uncertain} onClick={saveClick}>保存</button>
      {!confirm && <button type="button" disabled={busy || uncertain} onClick={prepare}>公開内容を確認</button>}
      {confirm && <>
          <span>{uncertain ? '公開結果を確認してください。確認が終わるまで編集を停止しています。' : current?.publishedId ? '公開済み記事の更新は作品管理の校正画面から行ってください。' : '一般公開するとコピーは回収できません。'}</span>
          {(!current?.publishedId || uncertain) && <button type="button" disabled={busy} onClick={publish}>{uncertain ? '公開結果を確認・再試行' : '一般公開する'}</button>}
        {!uncertain && <button type="button" disabled={busy} onClick={() => setConfirm(false)}>戻る</button>}
      </>}
    </div>
    <fieldset disabled={busy || uncertain}><legend>非公開の編集欄</legend>
      {(['title','description','author','authorMessage'] as const).map((key, i) => <label key={key}>{['タイトル','副題','作者名','作者メッセージ'][i]}
        <input value={fields[key]} maxLength={key === 'title' ? 200 : key === 'author' ? 100 : 500} onChange={e => change({ [key]: e.target.value })} /></label>)}
      <AuthorIndentModeControl mode={fields.authorIndentMode} onChange={v => change({ authorIndentMode: v })} name="draft-indent" note="本文は原文のまま保存します。" />
      {!preview && <AnnotationTools area={area} apply={apply} hint={hint} setHint={setHint}>
        <ManuscriptEditor baseline={baseline} ref={editor} area={area} value={fields.body} apply={apply} setHint={setHint}>
          <textarea ref={area} aria-label="本文" maxLength={100000} value={fields.body} onChange={e => change({ body: e.target.value })} />
        </ManuscriptEditor></AnnotationTools>}
      {preview && <FootnoteRenderer content={fields.body} preview indentMode="author" authorIndentMode={fields.authorIndentMode}
        previewPosition={previewReturn.previewPosition} onPreviewEdit={uncertain || busy ? undefined : returnToEdit}
        formatBody={formatReaderBody} onEditNote={target => { setPreview(false); apply(editPreviewNote(fields.body, target)); }} />}
      {!preview && <NearbyPreview area={area} disabled={busy || uncertain} onPreview={() => { previewReturn.capture(); setPreview(true); setConfirm(false); }} />}
      {preview && !uncertain && <PreviewReturnButton footer disabled={busy} onReturn={() => returnToEdit()} />}
      {current && <button onClick={() => void run(async valid => {
        if (!window.confirm('現在の編集内容を別の下書きとして保存しますか？')) return;
        const saved = await save(valid, fields, null);
        if (saved && valid()) await refresh(passwordRef.current, valid);
      })}>別の下書きとして保存</button>}
      {current && <button onClick={loadHistory}>履歴</button>}
      {history?.map(h => <div key={h.revision}>版 {h.revision}　{new Date(h.savedAt).toLocaleString()} <button onClick={() => restoreVersion(h.revision)}>編集欄に復元</button></div>)}
    </fieldset>
    </div></div>
  </section>;
}

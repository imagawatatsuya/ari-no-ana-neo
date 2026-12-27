import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { journal, type RecordVersion } from '../lib/draftJournal';
import { recoveryWriter } from '../lib/adminRecovery';
import { unsealDraft } from '../lib/adminDraftCrypto';
import { supabase } from '../services/supabaseClient';
import { correctionSnapshot } from './SafeCorrection';
import type { Novel } from '../types';

type Fields = Pick<Novel, 'title'|'author'|'description'|'authorMessage'|'body'>;
type Copy = { id: string; base: ReturnType<typeof correctionSnapshot>; fields: Fields;
  start: number; end: number; scroll: number; operation?: string };
type Row = RecordVersion & { ciphertext: string };
const store = journal<Row>('ari-correction-recovery-v1');
const scope = (owner: string) => 'correction:' + owner;

export function CorrectionJournal({ owner, novel, fields, dirty, area, checkpoint, complete }: {
  owner: string; novel: Novel; fields: Fields; dirty: boolean; area: RefObject<HTMLTextAreaElement>;
  checkpoint: React.MutableRefObject<((operation: string, password: string) => Promise<boolean>) | null>;
  complete: React.MutableRefObject<(() => void) | null>;
}) {
  const [writer] = useState(() => recoveryWriter<Copy>(scope(owner), store));
  // Keep the last uncertain write independently of any later edits.
  const operationSlot = useRef<{id:string; writer:ReturnType<typeof recoveryWriter<Copy>>}>();
  const [secret, setSecret] = useState('');
  const [input, setInput] = useState('');
  const [status, setStatus] = useState('');
  const position = useRef({start:0,end:0,scroll:0});
  const serial = useRef(0);
  const done = useRef(false);
  const sending = useRef(false);
  const latest = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => { latest.current?.(); }, []);
  const save = async (password: string, operation?: string) => {
    if (done.current || (!operation && sending.current)) return false;
    const ticket = ++serial.current;
    const el = area.current;
    if (el) position.current = {start:el.selectionStart,end:el.selectionEnd,scroll:el.scrollTop};
    setStatus('退避中…');
    try {
      if (operation && operationSlot.current?.id !== operation) {
        operationSlot.current = {id:operation,writer:recoveryWriter<Copy>(scope(owner),store)};
      }
      const target = operation ? operationSlot.current!.writer : writer;
      const ok = await target.save({id:novel.id,base:correctionSnapshot(novel),fields,...position.current,operation}, password);
      if (ok && ticket === serial.current) {
        latest.current = null;
        setStatus('端末に暗号化して退避済み');
      }
      return ok;
    } catch { if (ticket === serial.current) setStatus('退避できません。画面を閉じずに保存領域を確認してください。'); return false; }
  };
  useLayoutEffect(() => {
    checkpoint.current = (operation, password) => {
      sending.current = true;
      return save(secret || password, operation);
    };
    complete.current = () => {
      done.current = true;
      void Promise.all([writer.clear(), operationSlot.current?.writer.clear()]).catch(() => setStatus('反映済みですが端末に退避が残っています。'));
    };
    return () => { checkpoint.current = null; complete.current = null; };
  });
  useLayoutEffect(() => {
    latest.current = null;
    serial.current++;
    if (!dirty) { setStatus(''); return; }
    if (!secret || done.current) { setStatus('編集中・最新の入力は未退避'); return; }
    sending.current = false;
    setStatus('編集中');
    const flush = () => { void save(secret); };
    latest.current = flush;
    const hide = () => { if (document.hidden) flush(); };
    const timer = setTimeout(flush, 550);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', hide);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [secret, fields, dirty]);
  return <div className="correction-journal">
    {!secret && <details><summary>校正の自動退避を有効にする（現在はオフ）</summary>
      <label>退避用パスフレーズ（16文字以上）<input type="password" autoComplete="off" value={input} onChange={e => setInput(e.target.value)} /></label>
      <button type="button" disabled={input.length < 16} onClick={() => { setSecret(input); setInput(''); }}>暗号化して退避を開始</button>
    </details>}
    <small role="status">{status || (secret ? '自動退避オン' : '')}</small>
  </div>;
}

export function CorrectionCopies({owner, novels, resume}: {
  owner: string; novels: Novel[]; resume: (novel: Novel, copy: Copy) => void;
}) {
  const [rows,setRows] = useState<Row[]>([]);
  const [password,setPassword] = useState('');
  const [opened,setOpened] = useState<{row: Row; copy: Copy; done: boolean}>();
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    store.list(scope(owner)+':').then(list => { if (active) setRows(list); },
      () => { if (active) setMessage('端末の校正履歴を読み込めません。'); });
    return () => { active = false; };
  }, [owner]);
  async function compare(row: Row) {
    if (!supabase) return;
    setBusy(true); setOpened(undefined); setMessage('');
    try {
      const copy = await unsealDraft<Copy>(row.ciphertext, password,
        JSON.stringify(['ari-recovery-v1',scope(owner),row.id,row.version,row.updated]));
      const {data:{session}} = await supabase.auth.getSession();
      if (!session || session.user.id !== owner) throw new Error();
      const membership = await supabase.from('admin_users').select('user_id').eq('user_id',owner)
        .setHeader('Authorization','Bearer '+session.access_token).maybeSingle();
      if (membership.error || membership.data?.user_id !== owner) throw new Error();
      let done = false;
      if (copy.operation) {
        const result = await supabase.rpc('admin_correct_novel',{target_id:copy.id,expected:{},patch:{},
          backup:'',operation_id:copy.operation,action:'result'}).setHeader('Authorization','Bearer '+session.access_token);
        if (result.error || typeof result.data?.done !== 'boolean') {
          setMessage('反映結果を確認できません。退避を残して再試行してください。'); return;
        }
        done = result.data.done;
      }
      setOpened({row,copy,done});
    } catch { setMessage('解除できません。管理者とパスフレーズを確認してください。'); }
    finally { setBusy(false); setPassword(''); }
  }
  const current = novels.find(n => n.id === opened?.copy.id);
  const same = current && JSON.stringify(correctionSnapshot(current)) === JSON.stringify(opened?.copy.base);
  if (!rows.length) return message ? <p>{message}</p> : null;
  return <section className="correction-journal" aria-label="退避した校正">
    <strong>退避した校正（{rows.length}件）</strong>
    <label>退避を解除するパスフレーズ<input type="password" value={password} autoComplete="off" onChange={e => setPassword(e.target.value)} /></label>
    {rows.map((row,i) => <button type="button" key={row.id} disabled={busy || !password} onClick={() => void compare(row)}>
      {i+1}　{new Date(row.updated).toLocaleString()}　内容を比較</button>)}
    <p role="status">{message}</p>
    {opened && <>
      <p>{opened.done ? '反映済みです。' : same ? '元の記事と一致しています。' : '元の記事が変更されたか取得できません。手元の内容をコピーして救出してください。'}</p>
      <div className="correction-columns">
        {Object.entries({title:'タイトル',description:'副題',authorMessage:'作者からのメッセージ',author:'名前',body:'本文'}).map(([name,label]) => {
          const key = name as keyof Fields;
          const value = opened.copy.fields[key] || '';
          return <details key={key} open={!current || (current[key] || '') !== value}>
            <summary>{label}</summary>
            {current && <><strong>現在の記事</strong><pre>{current[key]}</pre></>}
            <strong>退避した校正</strong><pre>{value}</pre>
          </details>;
        })}
      </div>
      {same && current && !opened.done && <button type="button" onClick={() => resume(current,opened.copy)}>校正を再開</button>}
      <button type="button" onClick={() => setOpened(undefined)}>閉じる</button>
      <button type="button" onClick={async () => {
        if (!window.confirm('この端末の選択した退避だけを破棄しますか？')) return;
        try {
          await store.change(opened.row.id,opened.row.version);
          setRows(items => items.filter(r => r.id !== opened.row.id)); setOpened(undefined);
        } catch { setMessage('退避が変更されています。再読み込みしてください。'); }
      }}>この退避だけを破棄</button>
    </>}
  </section>;
}

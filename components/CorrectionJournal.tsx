import {legacyRecovery} from '../lib/legacyRecovery';
import { DelayedNotice } from './DelayedNotice';
import {managedKey} from '../lib/managedKeys';
import { adminDetail } from '../services/adminArticles';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { journal, type RecordVersion } from '../lib/draftJournal';
import { recoveryWriter } from '../lib/adminRecovery';
import { unsealDraft } from '../lib/adminDraftCrypto';
import { supabase } from '../services/supabaseClient';
import { correctionSnapshot } from './SafeCorrection';
import type { Novel } from '../types';

type Fields = Pick<Novel, 'title'|'author'|'description'|'authorMessage'|'body'|'xHandle'|'xUrl'>;
type Copy = { id: string; base: ReturnType<typeof correctionSnapshot>; fields: Fields;
  start: number; end: number; scroll: number; operation?: string; preview?: boolean; marginIndex?: number };
type Row = RecordVersion & { ciphertext: string };
const store = journal<Row>('ari-correction-recovery-v1');
const scope = (owner: string) => 'correction:' + owner;

export function CorrectionJournal({ owner, novel, fields, dirty, area, checkpoint, complete, resumed, preview, marginIndex }: {
  resumed: React.MutableRefObject<{id:string; password:string; copy:Copy} | null>;
  preview:boolean; marginIndex?:number;
  owner: string; novel: Novel; fields: Fields; dirty: boolean; area: RefObject<HTMLTextAreaElement>;
  checkpoint: React.MutableRefObject<((operation: string, password: string) => Promise<boolean>) | null>;
  complete: React.MutableRefObject<(() => void) | null>;
}) {
  const [writer] = useState(() => recoveryWriter<Copy>(scope(owner), store));
  // Keep the last uncertain write independently of any later edits.
  const operationSlot = useRef<{id:string; writer:ReturnType<typeof recoveryWriter<Copy>>}>();
  const [initial] = useState(() => resumed.current?.id === novel.id ? resumed.current : null);
  useLayoutEffect(() => { resumed.current = null; }, []);
  const [secret, setSecret] = useState(initial?.password || '');
  const [savedAt,setSavedAt] = useState('');
  useEffect(()=>{
    let live=true;
    if(!secret)void managedKey(owner).then(key=>{if(live)setSecret(key);},()=>{if(live)setStatus('鍵の取得失敗・未退避');});
    return ()=>{live=false;};
  },[owner,secret]);
  const [status, setStatus] = useState('');
  const position = useRef(initial ? {start:initial.copy.start,end:initial.copy.end,scroll:initial.copy.scroll} : {start:0,end:0,scroll:0});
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
      const ok = await target.save({id:novel.id,base:correctionSnapshot(novel),fields,...position.current,preview,marginIndex,operation}, password);
      if (ok && ticket === serial.current) {
        latest.current = null;
        setSavedAt(new Date().toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'}));
        setStatus('この端末に一時保存済み');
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
      void Promise.all([writer.clear(), operationSlot.current?.writer.clear()]).catch(() => setStatus('更新済みですが端末に退避が残っています。'));
    };
    return () => { checkpoint.current = null; complete.current = null; };
  });
  useLayoutEffect(() => {
    latest.current = null;
    serial.current++;
    if (!dirty) { setStatus(''); return; }
    if (!secret || done.current) { setStatus(''); return; }
    sending.current = false;
    setStatus('編集中');
    const flush = () => { void save(secret); };
    latest.current = flush;
    const hide = () => { if (document.hidden) flush(); };
    const box = area.current;
    const remember = () => {
      if (box) position.current = {start:box.selectionStart,end:box.selectionEnd,scroll:box.scrollTop};
    };
    box?.addEventListener('select',remember);
    box?.addEventListener('scroll',remember);
    const timer = setTimeout(flush, 550);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', hide);
    return () => {
      remember();
      box?.removeEventListener('select',remember);
      box?.removeEventListener('scroll',remember);
      clearTimeout(timer);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [secret, fields, dirty, preview, marginIndex]);
  return <div className="correction-indicator">
    {!secret && !status && <DelayedNotice><small>一時保存を準備中</small></DelayedNotice>}
    <small role="status">{status.endsWith('保存済み') && '✓ '}<span>{status==='退避中…'
      ? <DelayedNotice fallback="編集中">{status}</DelayedNotice>
      : status || (secret ? '一時保存オン' : '')}</span>{status.endsWith('保存済み') && ' '+savedAt}</small>
  </div>;
}

export function CorrectionCopies({owner, novels, resume}: {
  owner: string; novels: Novel[]; resume: (novel: Novel, copy: Copy, password:string) => void;
}) {
  const [rows,setRows] = useState<Row[]>([]);
  const [opened,setOpened] = useState<{article?:Novel; row: Row; copy: Copy; done: boolean; password:string}>();
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    store.list(scope(owner)+':').then(list => { if (active) setRows(list); },
      () => { if (active) setMessage('端末の編集履歴を読み込めません。'); });
    return () => { active = false; };
  }, [owner]);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current=true;
    return () => { mounted.current=false; };
  },[owner]);
  async function compare(row: Row) {
    if (!supabase) return;
    setBusy(true); setOpened(undefined); setMessage('');
    try {
      const password=await managedKey(owner);
      const read=(key:string)=>unsealDraft<Copy>(row.ciphertext,key,
        JSON.stringify(['ari-recovery-v1',scope(owner),row.id,row.version,row.updated]));
      const copy=await read(password).catch(e=>{if(!mounted.current)throw e;return legacyRecovery(read);});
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
          setMessage('更新結果を確認できません。退避を残して再試行してください。'); return;
        }
        done = result.data.done;
      }
      if (!copy.fields || typeof copy.fields.body !== 'string' || !copy.base ||
          ['title','author','description','authorMessage'].some(k=>typeof copy.fields[k as keyof Fields] !== 'string'))
        throw new Error();
      if (!Number.isSafeInteger(copy.start) || !Number.isSafeInteger(copy.end) ||
          copy.start<0 || copy.start>copy.end || copy.end>copy.fields.body.length ||
          !Number.isFinite(copy.scroll) || copy.scroll<0) {
        copy.start=copy.end=copy.scroll=0; copy.preview=false; copy.marginIndex=undefined;
      }
      const active = await supabase.auth.getSession();
      if (!mounted.current || active.data.session?.user.id !== owner) return;
      const summary = novels.find(n=>n.id===copy.id);
      const article = summary ? await adminDetail(owner,summary) : undefined;
      if (mounted.current) setOpened({row,copy,done,password,article});
    } catch { setMessage('解除できません。管理者と接続を確認してください。'); }
    finally { setBusy(false); }
  }
  const current = opened?.article;
  const same = current && JSON.stringify(correctionSnapshot(current)) === JSON.stringify(opened?.copy.base);
  if (!rows.length) return message ? <p>{message}</p> : null;
  return <section className="correction-journal" aria-label="編集中の記事">
    <strong>編集中の記事（{rows.length}件）</strong>
    {rows.map((row,i) => <button type="button" key={row.id} disabled={busy} onClick={() => void compare(row)}>
      {i+1}　{new Date(row.updated).toLocaleString()}　内容を比較</button>)}
    <p role="status">{message}</p>
    {opened && <>
      <p><strong>{opened.copy.fields.title || '無題'}</strong>　{new Date(opened.row.updated).toLocaleString()}　本文 {Array.from(opened.copy.fields.body).length}文字</p>
      <p>{opened.done ? '更新済みです。' : same ? '元の記事と一致しています。' : '元の記事が変更されたか取得できません。手元の内容をコピーして救出してください。'}</p>
      <div className="correction-columns">
        {Object.entries({title:'タイトル',description:'副題',authorMessage:'作者からのメッセージ',author:'名前',xHandle:'Xアカウント名',xUrl:'プロフィールURL',body:'本文'}).map(([name,label]) => {
          const key = name as keyof Fields;
          const value = opened.copy.fields[key] || '';
          return <details key={key} open={!current || (current[key] || '') !== value}>
            <summary>{label}{(opened.copy.base[key] || '') !== value ? '（変更あり）' : ''}</summary>
            {current && <><strong>現在の記事</strong><pre>{current[key]}</pre></>}
            <strong>編集中の記事</strong><pre>{value}</pre>
          </details>;
        })}
      </div>
      {!same && <button type="button" disabled={busy} onClick={async () => {
        if (!supabase) return;
        setBusy(true);
        try {
          const active = await supabase.auth.getSession();
          if (!mounted.current || active.data.session?.user.id !== owner) return;
          const separate = recoveryWriter<Copy>(scope(owner),store);
          const {operation: _operation,...copy} = opened.copy;
          // Keep the original baseline. Even the rescue copy cannot overwrite a newer article.
          if (!await separate.save(copy,opened.password)) throw new Error();
          setRows(await store.list(scope(owner)+':'));
          setMessage('別の暗号化退避としてこの端末に保存しました。公開記事は変更していません。');
        } catch { setMessage('コピーできませんでした。元の退避は残っています。'); }
        finally { setBusy(false); }
      }}>暗号化したコピーを救出</button>}
      {same && current && !opened.done && <button type="button" onClick={() => resume(current,opened.copy,opened.password)}>編集を再開</button>}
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

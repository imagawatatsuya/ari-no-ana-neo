import { draftWriter, isPrior, planResume, type Resume } from '../lib/draftResume';
import { copySlots, draftCopies, isCopyId, legacyCandidates, sameCopy, sameDraftFields, type PendingCreate, type SentDraft } from '../lib/draftCopies';
import { ViewMasked } from './FootnoteRenderer';
import { DelayedNotice } from './DelayedNotice';
import { profileError } from '../lib/authorProfile';
import { AuthorName, AuthorInfo, ProfileInputs } from './AuthorProfile';
import {legacyRecovery} from '../lib/legacyRecovery';
import { exportRescue, importRescue, rescueLimit } from '../lib/draftRescue';
import { DraftLibrary } from './DraftLibrary';
import { countBodyCharacters,formatManuscriptPages } from '../utils';
import { Comparison } from './DraftComparison';
import { isAuthorIndentMode } from '../types';
import { recoveryWriter, recoveries, readRecovery, removeRecovery, type Current, type Snapshot, type RecoveryKind } from '../lib/adminRecovery';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../services/supabaseClient';
import { FileExports, FileInput } from './ManuscriptFile';
import { emptyDraft, sealManaged, sealDraft, unsealDraft, type DraftFields } from '../lib/adminDraftCrypto';
import { ArticleProof, ProofToggle, ProofSelector, countedManuscript } from './ArticleLayout';
import { EditorHelp, AnnotationTools, editPreviewNote, type Revision } from './AnnotationTools';
import { manuscriptInput, ManuscriptEditor, type EditorHandle } from './ManuscriptEditor';
import { AuthorIndentModeControl } from './AuthorIndentModeControl';
import { usePreviewReturn } from './usePreviewReturn';
import { NearbyPreview } from './NearbyPreview';
import { PreviewReturnButton } from './PreviewReturnButton';
import { JournalPdfButton } from './JournalPdfButton';
import { publicationErrors } from '../lib/manuscriptValidation';

class DraftError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}
import {managedKey,decodeLabels,type Entry,type NamedEntry} from '../lib/managedKeys';
type Reply = { trashedAt?: string | null; id: string; revision: number; body: string; label: string; novelId?: string; publishedId: string | null };
// Keep only small fingerprints when multiple requests may still commit the same revision.
async function draftFingerprint(body: string, label: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([body, label]));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).join(',');
}
type Props = { onEditArticle: (id:string)=>void; request?:{id:string;query:string;cache:NamedEntry[]}; userId: string; onPublished: () => void; leaveGuard: React.MutableRefObject<(() => Promise<boolean>) | null> };

const reasons: Record<RecoveryKind,string> = {
  editing:'編集中', history:'選択した履歴', original:'復元前の原稿', conflict:'競合時の原稿', proposal:'復元候補の編集',
};
type Recovery = Awaited<ReturnType<typeof recoveries>>['rows'][number];
function RecoveryCaption({item,owner,password}:{item:Recovery;owner:string;password:React.RefObject<string>}) {
  const label=useRef<HTMLElement>(null);
  const [caption,setCaption]=useState('退避原稿');
  useEffect(()=>{
    let active=true;
    const observer=new IntersectionObserver(entries=>{
      if(!active || !entries.some(e=>e.isIntersecting) || !password.current)return;
      observer.disconnect();
      void readRecovery(owner,item,password.current).then(snapshot=>{
        if(active)setCaption((snapshot.fields.title||'無題')+' · '+(snapshot.kind && Object.hasOwnProperty.call(reasons,snapshot.kind)?reasons[snapshot.kind]:'旧形式'));
      }).catch(()=>{if(active)setCaption('読み取り未確認');});
    });
    observer.observe(label.current!);
    return ()=>{active=false;observer.disconnect();};
  },[item,owner,password]);
  return <strong ref={label}>{caption}</strong>;
}
export function AdminDrafts({ onEditArticle, request, userId, onPublished, leaveGuard }: Props) {
  const initial=useRef(request?.id);
  const [unlocked, setUnlocked] = useState(false);
  const [compact,setCompact]=useState(()=>matchMedia('(max-width: 760px)').matches);
  useEffect(()=>{
    const media=matchMedia('(max-width: 760px)');
    const update=()=>setCompact(media.matches);
    media.addEventListener('change',update);
    return ()=>media.removeEventListener('change',update);
  },[]);
  const [editing,setEditing]=useState(false);
  const [layout, setLayout] = useState<'auto' | 'phone' | 'desktop'>('auto');
  const [collapsed,setCollapsed]=useState(false);
  const focusNext=useRef<'title'|'body'|null>(null);
  const workspace=useRef<HTMLElement>(null);
  const [entries, setEntries] = useState<(Entry & { title: string })[]>([]);
  const [current, setCurrent] = useState<Current | null>(null);
  const [copyMenu,setCopyMenu] = useState<{source:Current; existing:NamedEntry[]; candidates:NamedEntry[]; available?:string;
    checked?:{id:string; fields:DraftFields; same:boolean}}>();
  const choosingCopy = copyMenu?.source === current ? copyMenu : undefined;
  const [fields, setFields] = useState<DraftFields>(emptyDraft);
  const counted = useMemo(()=>countedManuscript(fields.body),[fields.body]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [hint, setHint] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [history, setHistory] = useState<{ owner: string; draft: Current; rows: { revision: number; savedAt: string }[] } | null>(null);
  const [proposal, setProposal] = useState<{ revision: number; original: DraftFields; candidate: DraftFields } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [retryAllowed, setRetryAllowed] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [conflict, setConflict] = useState<DraftFields | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [reauth, setReauth] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const previewReturn = usePreviewReturn(area, preview, () => { setPreview(true); setConfirm(false); });
  const returnToEdit = (position?: number, index?: number) => {
    if (uncertain || busy) return;
    previewReturn.returnAt(position, index); setPreview(false); setConfirm(false);
  };
  const baseFields = useRef<DraftFields | undefined>();
  const [baseline, setBaseline] = useState('');
  const editor = useRef<EditorHandle>(null);
  const generation = useRef(0);
  const running = useRef(false);
  const backgroundSave = useRef(false);
  const [autosaving,setAutosaving] = useState(false);
  const [composing,setComposing] = useState(false);
  const op = useRef<string | null>(null);
  const operationKey = 'ari-draft-publication:' + userId;
  const [pendingNotice,setPendingNotice] = useState('');
  const pendingKey = useRef('');
  function forgetOperation() {
    if (pendingKey.current === operationKey) sessionStorage.removeItem(operationKey);
    else if (pendingKey.current) localStorage.removeItem(pendingKey.current);
    pendingKey.current = '';
  }
  const passwordRef = useRef('');
  const [writer] = useState(() => ({ current: draftWriter(userId) }));
  // The last confirmed revision and the next write are the only two expected states.
  const pendingCreate = useRef<PendingCreate>();
  const copies = useRef<Awaited<ReturnType<typeof draftCopies>>>();
  const pendingCopy = () => !!current && !!copies.current?.has(current.id);
  const resumed = useRef<Resume>();
  const [before, setBefore] = useState<{ fields: DraftFields; revision: number }>();
  const [masked, setMasked] = useState(() => document.hidden);
  const suspended = useRef(document.hidden);
  const resumeFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!unlocked || masked || suspended.current) return;
    const target = resumeFocus.current;
    resumeFocus.current = null;
    if (target?.isConnected && workspace.current?.contains(target)) target.focus({preventScroll:true});
  }, [unlocked, masked]);
  const releaseResume = (saved = false) => {
    const active = resumed.current;
    resumed.current = undefined;
    if (!active) return;
    if (saved) {
      return removeRecovery(active.row).then(()=>true, () => {
        if (passwordRef.current) setBackup('保存済みです。端末の退避は次回確認してください。');
        return false;
      }).finally(active.release);
    } else active.release();
  };
  const durable = useRef(false);
  const [candidates, setCandidates] = useState<Recovery[]>([]);
  const [inconsistent,setInconsistent]=useState(new Set<Recovery>());
  const [origin, setOrigin] = useState<Snapshot>();
  const [selected, setSelected] = useState<Recovery | null>(null);
  const [comparison, setComparison] = useState<{ local: Snapshot; server?: DraftFields; same: boolean } | null>(null);
  const [backupFailed,setBackupFailed]=useState(false);
  const rescueFile=useRef<HTMLInputElement>(null);
  const lastCheckpoint=useRef<number>();
  const [backup, setBackup] = useState('');
  const [pendingRecovery, setPendingRecovery] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const context = (id: string, kind: string) => JSON.stringify(['ari-draft-v1', userId, id, kind]);
  async function call(action: string, args: Record<string, unknown> = {}) {
    if (!supabase) throw new Error('offline');
    const g = generation.current;
    const { data: {session} } = await supabase.auth.getSession();
    if (generation.current !== g) throw new Error('再確認してください。');
    if (session?.user.id !== userId) {
      if (passwordRef.current) lock();
      throw new Error('同じ管理者でログインしてください。');
    }
    const { data, error } = await supabase.rpc('admin_draft_action', { action, ...args })
      .setHeader('Authorization', 'Bearer ' + session.access_token);
    if (generation.current !== g) throw new Error('再確認してください。');
    if (error?.code === '42501' && error.message !== 'reauth_required' && passwordRef.current) {
      // A missing draft also yields 42501. Verify membership without reading other drafts.
      const { error: denied } = await supabase.rpc('admin_draft_action', { action: 'key_check' })
        .setHeader('Authorization', 'Bearer ' + session.access_token);
      if (generation.current !== g) throw new Error('再確認してください。');
      if (denied) {
        lock();
        throw new Error('権限を確認できません。再度解除してください。');
      }
    }
    if (error?.message === 'reauth_required') setReauth(true);
    if (error) throw new DraftError(error.code === '40001' && error.message === 'revision_conflict' ? 'conflict'
      : error.message === 'reauth_required' ? 'reauth' : error.code, error.code === '40001' ? '他の端末で更新されています。原稿を保持して一覧から確認してください。'
      : error.message === 'reauth_required' ? '公開には管理者の再ログインが必要です。原稿は保持されています。'
      : '処理できませんでした。権限と接続を確認してください。');
    return data;
  }
  const forwardPane=useRef(false);
  const showEditor=(fresh=false)=>{
    forwardPane.current=false;
    focusNext.current=fresh?'title':'body';
    setEditing(true);
    if (window.matchMedia('(max-width: 760px)').matches && !window.history.state?.draftPane) {
      const state=window.history.state;
      window.history.pushState({...state, draftPane:true,ariIndex:(state?.ariIndex??0)+1},'');
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  };
  const showList=()=>{
    setEditing(false); setCollapsed(false);
    requestAnimationFrame(()=>{
      const root=workspace.current;
      const link=root?.querySelector<HTMLElement>('[aria-current=true] .draft-choice')??root?.querySelector<HTMLElement>('input[type=search]');
      link?.focus({preventScroll:true});link?.scrollIntoView({block:'nearest'});
    });
  };
  useEffect(()=>{
    const back=(event:PopStateEvent)=>{
      if(!event.isTrusted || !unlocked)return;
      if(!event.state?.draftPane && editing){
        forwardPane.current=true;
        showList();
      }else if(event.state?.draftPane && forwardPane.current && !editing){
        forwardPane.current=false;
        setEditing(true);
        if(!preview) focusNext.current=current?'body':'title';
        else requestAnimationFrame(()=>workspace.current?.querySelector<HTMLButtonElement>('.draft-command button:not(:disabled)')?.focus());
      }
    };
    window.addEventListener('popstate',back);
    return ()=>window.removeEventListener('popstate',back);
  },[editing,unlocked,current,preview]);
  useEffect(()=>{
    if(!unlocked || busy || !focusNext.current) return;
    const el=focusNext.current==='body'?area.current:workspace.current?.querySelector<HTMLInputElement>('.draft-title input');
    focusNext.current=null;
    el?.focus({preventScroll:true});
    workspace.current?.querySelector('.draft-editor')?.scrollIntoView({block:'start'});
    if (el && el.getBoundingClientRect().top>innerHeight-120) el.scrollIntoView({block:'center'});
  },[busy,editing,unlocked,current]);
  const editVersion = useRef(0);
  const reason = useRef<RecoveryKind>('editing');
  const pending = useRef<{ slot: typeof writer.current; version: number; job: Promise<boolean> }>();
  const preserve = (): Promise<boolean> => {
    if (durable.current || !dirtyRef.current) return Promise.resolve(true);
    if (!passwordRef.current) return Promise.resolve(false);
    const generation = editVersion.current;
    const slot = writer.current;
    if (pending.current?.slot === slot && pending.current.version === generation) return pending.current.job;
    durable.current = false; setPendingRecovery(true);
    setBackup('端末に暗号化して退避中…');
    const matches = () => writer.current === slot && editVersion.current === generation;
    const createId = currentRef.current ? undefined : resumed.current?.local.createId ?? slot.createId;
    const job = slot.save({ createId, fields: fieldsRef.current, current: currentRef.current, generation, kind: reason.current }, passwordRef.current)
      .then(committed => {
        if (!committed || !matches()) return false;
        lastCheckpoint.current=Date.now(); setBackupFailed(false); durable.current = true; setPendingRecovery(false); setBackup('端末に暗号化して退避済み');
        return true;
      }, () => {
        if (matches()) {
          setBackupFailed(true);
          setBackup('端末への退避に失敗しました。画面を閉じずに保存してください。'+
            (lastCheckpoint.current ? ' 前回の退避 '+new Date(lastCheckpoint.current).toLocaleTimeString() : ''));
        }
        return false;
      }).finally(() => { if (pending.current?.job === job) pending.current = undefined; });
    pending.current = { slot, version:generation, job };
    return job;
  };
  const finishRecovery = () => {
    durable.current = false;
    lastCheckpoint.current=undefined; setBackupFailed(false);
    reason.current = 'editing';
    const old = writer.current;
    writer.current = draftWriter(userId);
    setPendingRecovery(false); setRecovering(false); setBackup('');
    const cleanup = [old.clear()];
    // Keep the source if the recovered manuscript was edited before saving.
    if (selected && recovering && origin && JSON.stringify(origin.fields) === JSON.stringify(baseFields.current)) {
      const saved = selected;
      cleanup.push(removeRecovery(saved).then(() => setCandidates(items => items.filter(r => r.id !== saved.id || r.version !== saved.version))));
    }
    setOrigin(undefined); setSelected(null); setComparison(null);
    return Promise.all(cleanup).then(()=>true, () => {
      setBackup('保存済みですが端末に退避データが残っている可能性があります。');
      return false;
    });
  };
  const lock = () => {
    forwardPane.current=false; compareTrigger.current=null; focusNext.current=null; setEditing(false); setCollapsed(false);
    writer.current.leaving(); void preserve();
    releaseResume(); pendingCreate.current=undefined; copies.current=undefined; setCopyMenu(undefined); setBefore(undefined); resumeFocus.current=null;
    generation.current++;
    setOrigin(undefined); setConflict(null); setListFailed(false); setCandidates([]); setInconsistent(new Set()); setSelected(null); setComparison(null); setRecovering(false); setProposal(null); setHint('');
    setLoginEmail(''); setLoginPassword(''); setReauth(false);
    passwordRef.current = '';
    fieldsRef.current=emptyDraft(); currentRef.current=null; dirtyRef.current=false;
    setComposing(false); setUnlocked(false); setEntries([]); setCurrent(null); baseFields.current=undefined; setBaseline(''); setFields(emptyDraft());
    setPreview(false); setConfirm(false); setHistory(null); setDirty(false); setMessage('原稿を施錠しました。');
  };
  const manualLock = () => void run(async valid => {
    if (await preserve() && valid()) lock();
    else if (valid()) setMessage('最新の編集を退避できないため施錠を中止しました。');
  });
  const dirtyRef = useRef(dirty);
  const fieldsRef = useRef(fields);
  const currentRef = useRef(current);
  dirtyRef.current = dirty;
  fieldsRef.current = fields;
  currentRef.current = current;
  useEffect(() => {
    const pagehide = () => lock();
    window.addEventListener('pagehide', pagehide);
    return () => {
      writer.current.leaving(); void preserve(); releaseResume();
      generation.current++; passwordRef.current = '';
      window.removeEventListener('pagehide', pagehide);
    };
  }, []);
  useEffect(() => {
    if (!unlocked || !supabase) return;
    const client = supabase;
    let active = true;
    let epoch = 0;
    let deadline = 0;
    let timeout: number | undefined;
    const check = async (resume: boolean) => {
      const ticket = ++epoch;
      const currentCheck = () => active && epoch === ticket && !!passwordRef.current;
      try {
        const { data: {session} } = await client.auth.getSession();
        if (!currentCheck()) return;
        if (session?.user.id !== userId) { lock(); return; }
        const { error } = await client.rpc('admin_draft_action', { action: 'key_check' })
          .setHeader('Authorization', 'Bearer ' + session.access_token);
        if (!currentCheck()) return;
        if (error) { lock(); return; }
        if (resume) {
          const key = await managedKey(userId);
          if (!currentCheck() || document.hidden) return;
          if (key !== passwordRef.current || Date.now() >= deadline) { lock(); return; }
          suspended.current = false;
          setMasked(false);
        }
      } catch { if (currentCheck()) lock(); }
    };
    const visibility = () => {
      if (document.hidden) {
        if (!suspended.current) resumeFocus.current = document.activeElement as HTMLElement;
        suspended.current = true; setMasked(true); ++epoch;
        void preserve();
        if (!deadline) deadline = Date.now() + 30 * 60_000;
        window.clearTimeout(timeout);
        timeout = window.setTimeout(lock, Math.max(0, deadline - Date.now()));
      } else if (suspended.current) {
        if (!deadline || Date.now() >= deadline) { lock(); return; }
        void check(true).then(() => {
          if (active && !suspended.current) { window.clearTimeout(timeout); deadline = 0; }
        });
      }
    };
    suspended.current = document.hidden; setMasked(document.hidden);
    if (document.hidden) visibility();
    document.addEventListener('visibilitychange', visibility);
    const timer = window.setInterval(() => {
      if (!suspended.current || document.hidden) void check(false);
    }, 60000);
    return () => {
      active = false;
      window.clearInterval(timer); window.clearTimeout(timeout);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [unlocked, userId]);
  useEffect(() => {
    if ((!dirty || durable.current) && !pendingRecovery && !uncertain) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, pendingRecovery, uncertain, fields, backup]);
  async function run(fn: (valid: () => boolean) => Promise<void>, automatic = false) {
    if (running.current) return;
    running.current = true; backgroundSave.current = automatic; setAutosaving(automatic); setBusy(true);
    const g = generation.current;
    const valid = () => generation.current === g;
    try { await fn(valid); } catch (e) {
      if (valid() && dirtyRef.current) setSaveFailed(true);
      if (valid() && e instanceof DraftError && e.code === 'conflict' && currentRef.current && !op.current && !pendingCopy()) {
        reason.current = 'conflict'; durable.current = false; void preserve();
        const id = currentRef.current.id;
        setSaveFailed(true); setConfirm(false); setPreview(false);
        try {
          const latest = await call('get', { draft_id: id }) as Reply;
          if (!valid()) return;
          const server = await unsealDraft<DraftFields>(latest.body, passwordRef.current, context(id, 'body'));
          if (valid()) setConflict(server);
        } catch { /* The local copy remains available even if the comparison fails. */ }
      }
      if (valid()) setMessage(e instanceof Error && /[ぁ-んァ-ン一-龯]/.test(e.message) ? e.message : '処理に失敗しました。解除情報と接続を確認してください。');
    } finally { running.current = false; backgroundSave.current = false; setAutosaving(false); setBusy(false); }
  }
  useEffect(() => {
    leaveGuard.current = async () => {
      if (running.current) return false;
      if (op.current) {
        setMessage('公開結果を確認してから移動してください。');
        return false;
      }
      if (pendingRecovery && !unlocked && !durable.current) {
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
    const decoded=await decodeLabels(rows,userId,secret,valid,entries.length?entries:request?.cache);
    if (valid()) { setEntries(decoded); setListFailed(false); }
    return decoded;
  }
  async function refreshAfter(valid: () => boolean) {
    if (!valid()) return;
    try { await refresh(passwordRef.current, valid); }
    catch { if (valid()) setListFailed(true); }
  }
  const unlock = () => void run(async valid => {
    const password=await managedKey(userId);
    if (!valid()) return;
    const listed = await refresh(password, valid);
    if (!valid()) return;
    await writer.current.flush();
    const local = await recoveries(userId);
    const copyLog = await draftCopies(userId).catch(()=>undefined);
    if (!valid()) return;
    copies.current = copyLog;
    lastCheckpoint.current=undefined; setBackupFailed(false);
    writer.current = draftWriter(userId);
    reason.current = 'editing'; setCandidates(local.rows); setInconsistent(local.conflicts);
    setBackup(local.offline ? '一部の退避を確認できません。画面を閉じる前に復旧候補を確認してください。' :
      pendingRecovery && !durable.current ? '直前の退避が未確認です。保存済みの版と比較してください。' : '');
    durable.current = false; setPendingRecovery(local.rows.length > 0 && local.offline); setSaveFailed(false);
    setMessage('');
    const keys: string[] = [];
    try { if (sessionStorage.getItem(operationKey)) keys.push(operationKey); } catch { /* legacy only */ }
    try { keys.push(...Object.keys(localStorage).filter(k => k.startsWith(operationKey + ':'))); }
    catch { setMessage('端末の保存領域を利用できないため公開できません。'); }
    type Pending = { operation: string; current: Current };
    const retry: { key:string; saved:Pending; value:DraftFields }[] = [];
    let unresolved = 0;
    let published = 0;
    op.current = null; setRetryAllowed(false);
    setUncertain(false);
    for (const key of keys) {
      if (!valid()) return;
      try {
        const pending = (key === operationKey ? sessionStorage : localStorage).getItem(key);
        if (!pending) continue;
        const saved = key === operationKey && pending.startsWith('{') ? JSON.parse(pending) as Pending
          : await unsealDraft<Pending>(pending,password,context('pending','operation'));
        if (!valid()) return;
        if (!saved?.current?.id || !saved.operation || (key !== operationKey &&
          key !== operationKey + ':' + saved.operation)) throw new Error();
        let result = await call('result', {operation_id:saved.operation});
        if (!valid()) return;
        if (!result) {
          const r = await call('get', {draft_id:saved.current.id}) as Reply;
          if (!valid()) return;
          if (r.revision === saved.current.revision && sameCopy(saved.current,r.label) && !r.publishedId && !r.trashedAt) {
            const value = await unsealDraft<DraftFields>(r.body,password,context(saved.current.id,'body'));
            retry.push({key,saved,value});
            continue;
          }
          result = await call('result',{operation_id:saved.operation});
          if (!valid()) return;
          if (!result) { unresolved++; continue; }
        }
        if (!(result as Reply).novelId) throw new Error();
        pendingKey.current = key;
        forgetOperation();
        published++;
      } catch { unresolved++; }
    }
    if (!valid()) return;
    if (published) { setMessage('公開済みであることを確認しました。'); onPublished(); }
    setPendingNotice([
      !copyLog ? '複製記録を確認できないため、複製を停止しています。端末の保存設定を確認してください。' : '',
      unresolved ? '公開記録を確認できません（'+unresolved+'件）。記録を残しています。公開済み作品を確認してください。' : '',
      retry.length > 1 ? 'ほかに未確定の公開が'+(retry.length-1)+'件あります。確認後に再度解除してください。' : '',
    ].join(' '));
    if (retry.length) {
      const {key,saved,value} = retry[0];
      pendingKey.current = key;
      op.current = saved.operation;
      baseFields.current=value; setBaseline(value.body); setFields(value); setCurrent(saved.current); setConfirm(true); setPreview(true);
    }
    if (op.current) { setUncertain(true); setMessage('公開結果を確認してください。'); }
    if (!valid()) return;

    let auto: Resume | undefined;
    let review = false;
    if (copyLog && !keys.length && !unresolved && !op.current && !published && !document.hidden) {
      try {
        const plan = await planResume(userId, local, password, initial.current, id => listed.some(e=>e.id===id), async id => {
          const entry = listed.find(e=>e.id===id);
          if (!entry || entry.damaged || entry.trashedAt || entry.publishedId) throw Error();
          return await call('get',{draft_id:id}) as Reply;
        }, valid);
        if (plan && 'server' in plan) {
          if (!valid()) return;
          initial.current = undefined; review = true;
          setSelected(plan.row);
          setComparison({local:plan.local,server:plan.server,same:false});
        } else auto = plan;
      } catch { /* Keep every candidate available for explicit comparison. */ }
    }
    if (!valid()) { auto?.release(); return; }
    if (auto) {
      initial.current = undefined;
      const { fields: restored, current: target } = auto.local;
      showEditor(); setFields(restored); setCurrent(target); setBaseline(auto.prior?.body ?? restored.body);
      baseFields.current = auto.prior ?? (target ? restored : undefined);
      setCandidates(local.rows.filter(item=>item!==auto.row));
      resumed.current = auto;
      if (auto.identical) {
        releaseResume(true);
        setMessage('保存済みの原稿を開きました。');
      } else {
        if (target && auto.prior) setBefore({fields:auto.prior, revision:target.revision});
        editVersion.current++; dirtyRef.current=true; fieldsRef.current=restored; currentRef.current=target;
        durable.current=true; setDirty(true);
        setMessage('未保存の編集内容を復旧しました。');
      }
    } else if(!review && (op.current || initial.current==='new' || location.search==='?draft=new')) showEditor(true);
    else setEditing(false);
    suspended.current=document.hidden; setMasked(document.hidden);
    passwordRef.current = password; setUnlocked(true);
  });
  const change = (patch: Partial<DraftFields>) => {
    if (suspended.current || (running.current && !backgroundSave.current) || op.current || !passwordRef.current) return;
    setEditing(true);
    editVersion.current++;
    fieldsRef.current = { ...fieldsRef.current, ...patch };
    dirtyRef.current = true;
    setBackup(''); durable.current = false; setFields(fieldsRef.current); setDirty(true); setConfirm(false); setMessage('');
  };
  // After permanent deletion a slot can be occupied by a new draft at the
  // same revision. Its randomized encrypted label must match the opened copy.
  async function checkCopy(draft:Current) {
    if (!isCopyId(draft.id)) return;
    const live=await call('get',{draft_id:draft.id}) as Reply;
    if (live.id!==draft.id || live.revision!==draft.revision || !sameCopy(draft,live.label))
      throw new DraftError('conflict','複製先が変更されています。上書きせずに一覧から確認してください。');
  }
  async function save(valid: () => boolean, snapshot = fields, target = current, automatic = false, accept = false, extraCopy?:string): Promise<Current | null> {
    if (proposal && !accept && target) {
      setMessage('復元内容を保存するか、復元を取り消してください。'); return null;
    }
    if (!proposal && recovering && !window.confirm('確認した復旧内容を保存しますか？')) return null;
    const version = editVersion.current;
    if (target && entries.some(e => e.id === target.id && e.damaged)) throw new Error('復号できない原稿には上書きできません。');
    // An uncertain copy must never cause autosave or navigation to update its source.
    const copyLog = copies.current;
    const source = !target ? current : null;
    if (source && !copyLog) throw Error('複製記録を保存できないため複製を中止しました。');
    if (target && (pendingCopy() || choosingCopy)) {
      if (automatic || !accept || !window.confirm('複製先ではなく元の下書きに保存しますか？')) return null;
    }
    const secret = passwordRef.current;
    const savedCopy = source ? await copyLog!.read(source.id, secret) : undefined;
    if (!valid()) return null;
    let destination = savedCopy?.attempt.id;
    if (source && !destination) {
      await copyLog!.checkSource(source.id);
      if (!valid()) return null;
      // Explicit additional copies keep the slot selected from the displayed
      // list. Never advance to a new slot on a conflict or a late response.
      if (extraCopy && choosingCopy?.available===extraCopy) destination=extraCopy;
      else {
        const slots=await copySlots(userId,source.id);
        if (!valid()) return null;
        const listed=await refresh(secret,valid).catch(()=>{throw Error('複製先を確認できません。接続を確認して再試行してください。');});
        if (!valid()) return null;
        const byId=new Map(listed.map(entry=>[entry.id,entry]));
        const existing=slots.flatMap(id=>byId.get(id)??[]);
        destination=slots.find(id=>!byId.has(id));
        const candidates=legacyCandidates(listed,source.id,snapshot.title);
        if (existing.length || candidates.length) {
          setCopyMenu({source,existing,candidates,available:destination});
          setMessage(candidates.length?'旧版の複製が含まれる可能性があります。新しい下書きは作成していません。':'保存済みの複製があります。新しい下書きは作成していません。');
          return null;
        }
      }
      if (!destination) throw Error('複製先がありません。原稿一覧を確認してください。');
    }
    if (source) setCopyMenu(undefined);
    // Reopening a clean source must not replace an unacknowledged copy with
    // the source's older (or subsequently changed) text.
    if (savedCopy && !dirtyRef.current) snapshot = savedCopy.fields;
    else if (savedCopy && JSON.stringify(snapshot)!==JSON.stringify(savedCopy.fields) &&
      !window.confirm('前回の複製時から内容が変わっています。現在の編集内容を同じ複製先に保存しますか？')) return null;
    const id = target?.id ?? (source ? destination!
      : resumed.current?.local.createId ?? writer.current.createId);
    const attempt = source ? savedCopy?.attempt :
      !target && pendingCreate.current?.id === id ? pendingCreate.current : undefined;
    // Edit counters start over on reload. Only an identical snapshot can
    // acknowledge a previous copy without another revision.
    const sentVersion = source ? await draftFingerprint(JSON.stringify(snapshot), id) : version;
    if (!valid()) return null;
    setMessage('サーバーに保存中…');
    let confirmed: Reply | undefined;
    let expectedRevision = target?.revision ?? null;
    let expectedCopyLabel = target?.copyLabel;
    let base: SentDraft | undefined;
    const readPending = async (pending: PendingCreate) => {
      const row = await call('get', { draft_id: id }) as Reply;
      const fingerprint = await draftFingerprint(row?.body, row?.label);
      const matched = [...pending.sent, pending.base].find(item => item && item.revision === row?.revision &&
        item.fingerprint === fingerprint);
      if (!matched || row.id !== id || row.trashedAt || row.publishedId) {
        throw new Error('保存内容と一致しません。上書きせずに原稿を保持しました。退避後に施錠して開き直し、内容を比較してください。');
      }
      expectedCopyLabel = row.label;
      return { row, matched };
    };
    if (attempt) {
      try {
        const { row, matched } = await readPending(attempt);
        if (!valid()) return null;
        base = matched;
        if (matched.version === sentVersion) confirmed = row;
        else expectedRevision = matched.revision;
      } catch (error) {
        if (!valid()) return null;
        // The RPC also returns 42501 for a missing row. call() checks membership.
        // A same-ID INSERT cannot overwrite a concurrent create.
        if (attempt.base || !(error instanceof DraftError && error.code === '42501')) throw error;
      }
    }
    const [body, label] = confirmed ? [confirmed.body, confirmed.label] : await Promise.all([
      sealManaged(snapshot, secret, context(id, 'body')),
      sealManaged(snapshot.title, secret, context(id, 'label')),
    ]);
    const fingerprint = !target && !confirmed ? await draftFingerprint(body, label) : undefined;
    if (target && copyLog && valid()) await copyLog.checkSource(target.id);
    if (target && valid()) await checkCopy(target);
    if (!valid()) return null;
    const write = async (revision: number | null): Promise<Reply> => {
      if (fingerprint) {
        const nextRevision = (revision ?? 0) + 1;
        const sent = attempt?.sent.filter(item => item.revision === nextRevision) ?? [];
        sent.push({ revision: nextRevision, fingerprint, version:sentVersion });
        const next = { id, source, base, sent };
        if (source) {
          await copyLog!.write(source.id, {attempt:next,fields:snapshot}, secret, valid);
          if (!valid()) throw Error();
        } else pendingCreate.current = next;
      }
      return call(revision !== null ? (automatic ? 'autosave' : 'save') : 'create', {
        draft_id: id, expected_revision: revision, encrypted_body: body, encrypted_label: label,
        ...(revision !== null && isCopyId(id) ? {publication:{expectedCopyLabel}} : {}),
      });
    };
    let r: Reply;
    try {
      r = confirmed ?? await write(expectedRevision);
    } catch (error) {
      if (!valid()) return null;
      if (expectedRevision !== null || !(error instanceof DraftError && error.code === '23505')) throw error;
      if (source && !attempt) {
        // A different device won the INSERT. Independently encrypted bytes
        // differ. Accept only a verified identical draft, never update it here.
        const row = await call('get',{draft_id:id}) as Reply;
        if (!valid()) return null;
        if (row.id!==id || row.trashedAt || row.publishedId ||
          JSON.stringify(await unsealDraft<DraftFields>(row.body,secret,context(id,'body')))!==JSON.stringify(snapshot))
          throw Error('別の端末で複製されました。上書きせずに原稿を保持しました。一覧を確認してください。');
        r=row;
      } else {
        if (!attempt) throw error;
        // The original INSERT may have committed between the missing-row check and our retry.
        if (!source) pendingCreate.current = attempt;
        const { row, matched } = await readPending(attempt);
        if (!valid()) return null;
        if (matched.version === sentVersion) r = row;
        else {
          base = matched;
          expectedRevision = matched.revision;
          r = await write(expectedRevision);
        }
      }
    }
    if (!valid()) return null;
    if (r?.id !== id || !Number.isInteger(r.revision) || r.revision <= (expectedRevision ?? 0))
      throw new Error('保存結果を確認できません。原稿を保持しています。');
    if (source) { fieldsRef.current=snapshot; setFields(snapshot); }
    pendingCreate.current = undefined;
    const next = { id: r.id, revision: r.revision, publishedId: target?.publishedId ?? null,
      copyLabel:isCopyId(id)?r.label??label:undefined };
    setHistory(null); setProposal(null); baseFields.current=snapshot; currentRef.current = next; setCurrent(next);
    setEntries(list => {
      const entry = { ...next, title: snapshot.title, label:r.label??label, updatedAt: new Date().toISOString(), trashedAt: null };
      return [entry, ...list.filter(row => row.id !== next.id)];
    });
    // The acknowledged revision is the base for the next save. A newer local
    // edit still needs its own checkpoint and must not be marked clean.
    if (version !== editVersion.current) {
      setMessage('');
      if (automatic) {
        // A checkpoint written during the request still points at the old
        // revision (or no id for a new draft). Queue a fresh encrypted copy.
        editVersion.current++;
        durable.current = false;
        void preserve();
      }
      return null;
    }
    const released = releaseResume(true);
    if (!target && current) setBefore(undefined);
    dirtyRef.current = false; setConflict(null); setSaveFailed(false);
    const cleaned = finishRecovery();
    setDirty(false); setMessage('保存済み ' + new Date().toLocaleTimeString());
    if (source) {
      // A stale recovery could otherwise autosave copy-only edits to the
      // source if the tab closes between these two storage transactions.
      const results = await Promise.all([released, cleaned]);
      if (valid() && !results.includes(false)) {
        try { await copyLog!.clear(source.id); }
        catch { if (valid()) setBackup('複製は保存済みです。端末の複製記録を確認してください。'); }
      }
    }
    return next;
  }
  const compareCandidate = (entry:NamedEntry) => void run(async valid=>{
    const row=await call('get',{draft_id:entry.id}) as Reply;
    if(!valid())return;
    if(row.id!==entry.id || row.revision!==entry.revision || row.label!==entry.label || row.trashedAt || row.publishedId)
      throw Error('候補が変更されました。「別の下書きとして保存」で一覧を再取得してください。');
    const value=await unsealDraft<DraftFields>(row.body,passwordRef.current,context(entry.id,'body'));
    if(!valid())return;
    const checked={id:entry.id,fields,same:sameDraftFields(fields,value)};
    setCopyMenu(menu=>menu && menu===choosingCopy?{...menu,checked}:menu);
  });
  const open = (id: string, fromCopies=false) => void run(async valid => {
    if (fromCopies && dirtyRef.current) return;
    if (dirtyRef.current && !await save(valid)) return;
    if (!valid()) return;
    const r = await call('get', { draft_id: id }) as Reply;
    if (!valid()) return;
    if (r.id!==id || (fromCopies && r.publishedId)) throw Error('複製先を確認できません。一覧を再取得してください。');
    if (r.trashedAt) throw new Error('ごみ箱に移動済みです。一覧を再取得してください。');
    let value: DraftFields;
    try { value = await unsealDraft<DraftFields>(r.body, passwordRef.current, context(id, 'body')); }
    catch {
      if (valid()) setEntries(items => items.map(item => item.id === id ? { ...item, damaged: true } : item));
      throw new Error('本文を復号できません。履歴から別の下書きに復旧できます。');
    }
    if (!valid()) return;
    if (fromCopies && dirtyRef.current) throw Error('未保存の編集があるため、原稿の切り替えを中止しました。');
    setBefore(undefined); showEditor(); setConflict(null); setSaveFailed(false); baseFields.current=value; setBaseline(value.body); setFields(value); setCurrent({ id, revision: r.revision, publishedId: r.publishedId, copyLabel:isCopyId(id)?r.label:undefined });
    setDirty(false); setPreview(false); setConfirm(false); setHistory(null); setMessage('');
  });
  const apply = (r: Revision) => {
    if (r.text.length > 100000) { setHint('本文は100000文字以内にしてください。'); return; }
    const scroll = area.current?.scrollTop ?? 0;
    change({ body: r.text });
    setHint(r.hint ?? '');
    requestAnimationFrame(() => editor.current?.reveal(r, scroll));
  };
  useEffect(()=>{
    const timer=setTimeout(unlock,0);
    return ()=>clearTimeout(timer);
  },[userId]);
  useEffect(()=>{
    if(!unlocked || busy || !initial.current)return;
    const id=initial.current;
    initial.current=undefined;
    if(id!=='new' && !op.current)open(id);
  },[unlocked,busy]);
  const saveClick = () => void run(async valid => { await save(valid, fields, current, false, true); if (valid()) await refreshAfter(valid); });
  useEffect(() => {
    if (!unlocked || !dirty) return;
    const timer = window.setTimeout(() => void preserve(), 350);
    return () => window.clearTimeout(timer);
  }, [unlocked, dirty, fields, current]);
  // Continuous typing must not postpone every checkpoint until the writer pauses.
  useEffect(() => {
    if (!unlocked || !dirty) return;
    const timer = window.setInterval(() => { if (!pending.current) void preserve(); }, 2500);
    return () => window.clearInterval(timer);
  }, [unlocked, dirty]);
  useEffect(() => {
    if (!unlocked || masked || !dirty || busy || composing || confirm || saveFailed || recovering || pendingCopy() || choosingCopy) return;
    const timer = window.setTimeout(() => {
      if (suspended.current || fieldsRef.current !== fields || !dirtyRef.current) return;
      void run(async valid => { await save(valid, fields, current, true); }, true);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [unlocked, masked, dirty, busy, composing, confirm, fields, current, saveFailed, recovering, choosingCopy]);
  const prepare = () => void run(async valid => {
    if (current?.publishedId || suspended.current) return;
    const error = profileError(fields) || ((!fields.title.trim() || !fields.body.trim() || !fields.author.trim())
      ? 'タイトル、本文、作者名を入力してください。' : '');
    if (error) { setMessage(error); return; }
    const next = dirty || !current ? await save(valid) : current;
    if (next && valid()) { if (!preview) previewReturn.capture(); setConfirm(true); setPreview(true); }
  });
  const publish = (intent: 'initial' | 'check' | 'retry') => void run(async valid => {
    if ((intent === 'initial') !== !op.current || (intent === 'retry' && !retryAllowed)) return;
    setRetryAllowed(false);
    if (!current || dirty || !confirm) return;
    if (current.publishedId) throw new Error('「掲載記事を編集」から最新版を開いてください。');
    if (intent !== 'check' && publicationErrors(fields.body).length) throw new Error('原稿の点検エラーを修正してから公開してください。');
    if (!op.current) {
      const operation = crypto.randomUUID();
      const encrypted = await sealDraft({ operation, current }, passwordRef.current, context('pending','operation'));
      if (!valid()) return;
      pendingKey.current = operationKey + ':' + operation;
      localStorage.setItem(pendingKey.current, encrypted);
      op.current = operation;
    }
    setUncertain(true);
    // An uncertain response is resolved with the same operation ID before retrying.
    let result = await call('result', { operation_id: op.current }) as Reply | null;
    if (!valid()) return;
    if (result === null && intent === 'check') {
      setRetryAllowed(true); setMessage('公開の完了を確認できませんでした。再試行すると一般公開されます。'); return;
    }
    if (result === null && intent !== 'check') {
      try {
        await checkCopy(current);
        if (!valid()) return;
        result = await call('publish', {
          draft_id: current.id, expected_revision: current.revision, operation_id: op.current, publication: isCopyId(current.id) ? {...fields,expectedCopyLabel:current.copyLabel} : fields,
        }) as Reply;
      } catch (error) {
        if (!valid() || !(error instanceof DraftError) ||
          !['conflict','reauth','22023','42501','23514'].includes(error.code)) throw error;
        // A retry can conflict with a successful request whose reply got lost.
        result = await call('result', { operation_id: op.current }) as Reply | null;
        if (!valid()) return;
        if (!result) {
          forgetOperation();
          op.current = null; setUncertain(false); setConfirm(false); setPreview(false);
          if (error.code === 'conflict') {
            editVersion.current++; dirtyRef.current = true; setDirty(true); setSaveFailed(true);
          }
          throw error;
        }
      }
    }
    if (!result?.novelId) throw new Error('公開結果を確認できません。');
    if (!valid()) return;
    forgetOperation(); setBefore(undefined);
    setHistory(null); op.current = null; setUncertain(false); setConfirm(false); setCurrent(null); baseFields.current=undefined; setBaseline(''); setFields(emptyDraft()); setPreview(false);
    setMessage('公開しました。'); onPublished(); await refreshAfter(valid);
  });
  function resetEditor() {
    setBefore(undefined);
    forwardPane.current=false; setConflict(null); setCurrent(null); baseFields.current=undefined; setBaseline(''); setFields(emptyDraft()); setDirty(false);
    setPreview(false); setConfirm(false); setHistory(null); setHint(''); setMessage(''); setSaveFailed(false);
  }
  const action = (entry: Entry & {title:string}, action: string) => void run(async valid => {
    const prompt=action==='delete'?'履歴を含めて完全に削除しますか？ この操作は取り消せません。':action==='trash'?'ごみ箱に移動しますか？':'ごみ箱から元に戻しますか？';
    if (!window.confirm('「'+(entry.title||'無題')+'」を'+prompt)) return;
    let revision = entry.revision;
    let copyLabel = entry.label;
    if (current?.id === entry.id && dirtyRef.current) {
      if (action !== 'trash') return;
      const saved = await save(valid);
      if (!saved) return;
      revision = saved.revision;
      copyLabel = saved.copyLabel ?? copyLabel;
    }
    if (!valid()) return;
    await checkCopy({id:entry.id,revision,copyLabel,publishedId:entry.publishedId});
    if (!valid()) return;
    const result = await call(action, { draft_id: entry.id, expected_revision: revision,
      ...(isCopyId(entry.id) ? {publication:{expectedCopyLabel:copyLabel}} : {}) });
    if (action === 'delete' ? !result?.deleted : result?.id !== entry.id || !Number.isInteger(result.revision) || result.revision <= revision)
      throw new Error('移動結果を確認できません。一覧を再取得してください。');
    if (!valid()) return;
    if (current?.id === entry.id) { resetEditor(); showList(); }
    setMessage('操作が完了しました。');
    await refreshAfter(valid);
  });
  const loadHistory = () => void run(async valid => {
    if (!current) return;
    const rows = await call('history', { draft_id: current.id }) as { revision: number; savedAt: string }[];
    if (valid() && currentRef.current === current) setHistory({ owner: userId, draft: current, rows });
  });
  const restoreVersion = (revision: number, prior = false) => void run(async valid => {
    if (!current || recovering || uncertain || confirm) return;
    if (prior ? before?.revision !== revision : history?.owner !== userId || history.draft !== current ||
        !history.rows.some(row => row.revision === revision)) return;
    if (!window.confirm('選んだ版を編集欄に復元しますか？')) return;
    const version = editVersion.current;
    const active = () => valid() && currentRef.current === current && version === editVersion.current;
    let value = prior ? before?.fields : undefined;
    if (!value) {
      const r = await call('revision', { draft_id: current.id, restore_revision: revision });
      if (!active()) return;
      value = await unsealDraft<DraftFields>(r.body, passwordRef.current, context(current.id, 'body'));
    }
    if (!active()) return;
    if (!value || !isAuthorIndentMode(value.authorIndentMode) ||
        !Object.keys(emptyDraft()).every(k => typeof value[k as keyof DraftFields] === 'string'))
      throw new Error('版の内容を確認できません。現在の原稿を保持しています。');
    // Pin a separate, copy-only recovery before a manual save can prune the chosen revision.
    const pin = recoveryWriter(userId);
    if (!await pin.save({ kind:'history', sourceId:current.id, sourceRevision:revision, fields: value, current: null, generation: version }, passwordRef.current))
      throw new Error('復元候補を退避できません。現在の原稿を保持しています。');
    if (!active()) return;
    // A clean draft can be an autosave that has never entered the ten manual revisions.
    if (!dirtyRef.current) {
      const original = recoveryWriter(userId);
      if (!await original.save({ kind:'original', sourceId:current.id, sourceRevision:current.revision, fields, current: null, generation: version }, passwordRef.current))
        throw new Error('元の原稿を退避できません。復元を中止しました。');
      if (!active()) return;
    }
    const target = dirtyRef.current ? await save(active) : current;
    if (!target || !valid() || currentRef.current !== target) return;
    reason.current = 'proposal'; setProposal({ revision, original: fields, candidate: value });
    setRecovering(true); setSelected(null); setComparison(null);
    setBackup('選択した版を端末に暗号化して退避しました。'); durable.current = false;
    editVersion.current++; dirtyRef.current = true; fieldsRef.current = value;
    setFields(value); setDirty(true); setHistory(null); setConfirm(false); setPreview(false);
    setMessage('自動保存を停止しています。保存するまで元の原稿は変わりません。');
  });
  const cancelRestore = () => {
    if (!proposal || running.current || (fields !== proposal.candidate &&
        !window.confirm('復元後の編集を破棄し、元の原稿に戻しますか？'))) return;
    editVersion.current++; dirtyRef.current = false; fieldsRef.current = proposal.original;
    setFields(proposal.original); setDirty(false); setProposal(null); setPreview(false);
    setConflict(null); setSaveFailed(false); finishRecovery();
    setMessage('元の原稿に戻しました。選択した版は端末の退避に残っています。');
  };
  const compareTrigger=useRef<HTMLButtonElement|null>(null);
  const comparisonHeading=useRef<HTMLParagraphElement>(null);
  useEffect(()=>{
    if(comparison) comparisonHeading.current?.focus();
  },[comparison,unlocked]);
  const inspect = (item: Recovery) => void run(async valid => {
    if (dirty || uncertain) return;
    setSelected(null); setComparison(null);
    const secret = passwordRef.current;
    const local = await readRecovery(userId, item, secret).catch(e=>{
      if(!valid())throw e;
      return legacyRecovery(key=>readRecovery(userId,item,key));
    });
    if (!valid()) return;
    let server: DraftFields | undefined;
    let same = false;
    if (local.current) {
      try {
        const r = await call('get', { draft_id: local.current.id }) as Reply & { trashedAt?: string };
        if (!valid()) return;
        server = await unsealDraft<DraftFields>(r.body, secret, context(r.id, 'body'));
        same = r.id === local.current.id && sameCopy(local.current,r.label) && !r.trashedAt && r.revision === local.current.revision && !r.publishedId;
      } catch { /* Missing, unreadable or inaccessible originals can only be copied. */ }
    }
    if (valid()) { setSelected(item); setComparison({ local, server, same: same && !inconsistent.has(item) }); }
  });
  const resume = (copy = false) => {
    if (!comparison || dirty || busy || uncertain) return;
    const { local } = comparison;
    const same = !copy && comparison.same && !!selected && !inconsistent.has(selected);
    showEditor(); setOrigin(local);
    resetEditor(); setComparison(null); setRecovering(true); reason.current='proposal';
    setBaseline(local.fields.body); setFields(local.fields); setCurrent(same ? local.current : null);
    editVersion.current++; dirtyRef.current = true; fieldsRef.current = local.fields; currentRef.current = same ? local.current : null; setDirty(true);
    setMessage(same ? '復旧内容を確認して保存してください。' : '新しい下書きとして復旧しました。確認して保存してください。');
  };
  const downloadRescue = () => void run(async valid=>{
    const version=editVersion.current;
    const encrypted=await exportRescue(fieldsRef.current,userId,passwordRef.current);
    if (!valid() || version!==editVersion.current) return;
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([encrypted],{type:'application/octet-stream'}));
    link.download='ari-rescue-'+crypto.randomUUID()+'.asc';
    try { link.click(); setMessage('ダウンロード先を確認してください。救出ファイルは「救出ファイルを開く」で読み込めます。'); }
    finally { window.setTimeout(()=>URL.revokeObjectURL(link.href),30000); }
  });
  const openRescue = (file:File) => void run(async valid=>{
    if (dirtyRef.current || op.current || !passwordRef.current) return;
    try {
      if (file.size>rescueLimit) throw Error();
      const contents=await file.text();
      const read=(key:string)=>importRescue(contents,userId,key);
      const value=await read(passwordRef.current).catch(e=>{if(!valid())throw e;return legacyRecovery(read);});
      if (!valid() || dirtyRef.current || op.current) return;
      showEditor(); resetEditor(); setOrigin(undefined); setSelected(null); setComparison(null);
      setRecovering(true); durable.current=false; reason.current='proposal';
      editVersion.current++; fieldsRef.current=value; currentRef.current=null; dirtyRef.current=true;
      setFields(value); setDirty(true);
      setMessage('別の下書きとして開きました。内容を確認して保存してください。');
    } catch { if(valid()) setMessage('救出ファイルを開けません。同じ管理者と解除情報で作成したファイルを選んでください。'); }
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
  if (!unlocked) return <section className="admin-drafts"><h2>自分の原稿</h2><DelayedNotice pending={!message && !reauth}><p>{busy?"管理者権限を確認中…":"原稿を閉じています。"}</p></DelayedNotice>
    {reauth && <form onSubmit={e => { e.preventDefault(); renewLogin(); }}>
      <p>初回登録には管理者の再ログインが必要です。</p>
      <input type="email" autoComplete="username" required value={loginEmail} onChange={e => setLoginEmail(e.target.value)} aria-label="管理者メール" />
      <input type="password" autoComplete="current-password" required value={loginPassword} onChange={e => setLoginPassword(e.target.value)} aria-label="管理者パスワード" />
      <button disabled={busy}>本人確認</button>
    </form>}
    <button disabled={busy} onClick={unlock}>原稿を開く</button><p role="status">{message} {backup}</p></section>;
  const pendingCount = candidates.filter(item=>!isPrior(item)).length;
  return <ViewMasked.Provider value={masked}>
    {masked && <DelayedNotice><p role="status">管理者権限を確認中…</p></DelayedNotice>}
    <section ref={workspace} className="admin-drafts draft-studio" style={masked ? {visibility:'hidden',opacity:0,pointerEvents:'none'} : undefined} aria-hidden={masked}><header className="draft-heading"><h2>自分の原稿</h2><button disabled={busy} onClick={manualLock}>施錠する</button></header>
    {listFailed && <p role="alert">一覧の更新に失敗しました。<button disabled={busy} onClick={() => void run(refreshAfter)}>一覧を再取得</button></p>}
    {conflict && <details open><summary>別の端末の変更と比較</summary>
      <Comparison base={baseFields.current} local={fields} server={conflict} />
      <p>手元の内容は「別の下書きとして保存」で残せます。</p></details>}
    {compact && !editing && <div className="draft-list-status" role="status">{message} {backup}</div>}
    {pendingNotice.trim() && <p>{pendingNotice}</p>}
    {!uncertain && entries.filter(e=>!e.trashedAt && !e.damaged && copies.current?.has(e.id) && e.id!==current?.id).map(e=>
      <p key={e.id}>未確認の複製があります。
        <button disabled={busy || dirty} onClick={()=>open(e.id)}>複製元を開く（{e.title||'無題'}）</button>
      </p>)}
    {candidates.length > 0 && !uncertain && !recovering && <details className="draft-recovery" open={pendingCount>0}>
      <summary>{pendingCount ? '退避原稿を確認' : '自動復旧前の控え'}（{candidates.length}件）</summary>
      {candidates.map((item,index) => <div key={item.id+item.version+index}>
        <RecoveryCaption item={item} owner={userId} password={passwordRef} />
        {inconsistent.has(item) && <strong>同じ版に異なる内容があります。両方を保全しています。 </strong>}{new Date(item.updated).toLocaleString()}
        <button disabled={busy || dirty} onClick={event => {compareTrigger.current=event.currentTarget;inspect(item);}}>内容を比較</button>
      </div>)}
      {comparison && selected && <>
        <p ref={comparisonHeading} tabIndex={-1}>{comparison.local.kind && Object.hasOwnProperty.call(reasons,comparison.local.kind) ? reasons[comparison.local.kind] : '旧形式の退避'}　{comparison.local.fields.title || '無題'}　{comparison.local.sourceRevision && '第'+comparison.local.sourceRevision+'版'}</p>
        <p>{comparison.same ? '保存元と同じ版です。' : '元の原稿を変更せず、別の下書きとして復旧します。'}</p>
        <button disabled={busy} onClick={()=>{setSelected(null);setComparison(null);compareTrigger.current?.focus();}}>比較を閉じる</button>
        <Comparison local={comparison.local.fields} server={comparison.server} />
        <button disabled={busy || dirty} onClick={()=>resume()}>続きを編集する</button>
        {comparison.same && <button disabled={busy || dirty} onClick={()=>resume(true)}>新しい下書きとして復旧</button>}
        <button disabled={busy || dirty || inconsistent.has(selected)} onClick={() => void run(async valid => {
          if (inconsistent.has(selected) || !window.confirm('この端末の選択した退避データだけを破棄しますか？')) return;
          try { await removeRecovery(selected); } catch {
            if (valid()) setMessage('破棄を確認できません。再解除して退避を確認してください。');
            return;
          }
          if (valid()) { setCandidates(rows => rows.filter(r => r.id !== selected.id || r.version !== selected.version)); setSelected(null); setComparison(null); }
        })}>この退避だけを破棄</button>
      </>}
    </details>}
    {reauth && <form onSubmit={e => { e.preventDefault(); renewLogin(); }}>
      <p>公開・完全削除には管理者の再ログインが必要です。</p>
      <input type="email" autoComplete="username" required value={loginEmail} onChange={e => setLoginEmail(e.target.value)} aria-label="管理者メール" />
      <input type="password" autoComplete="current-password" required value={loginPassword} onChange={e => setLoginPassword(e.target.value)} aria-label="管理者パスワード" />
      <button disabled={busy}>本人確認</button>
    </form>}
    <div className={'draft-workspace'+(editing?' editing':'')+(preview&&(!compact||editing)?' proofing':collapsed?' expanded':'')}>
    <DraftLibrary initialQuery={request?.query} entries={entries} current={current?.id} blocked={busy||uncertain} dirty={dirty}
      open={open} action={action} rescue={e=>void run(async valid=>{
          const versions = await call('history', { draft_id: e.id }) as { revision: number }[];
          for (const { revision } of versions) {
            if (!valid()) return;
            const row = await call('revision', { draft_id: e.id, restore_revision: revision }) as Reply;
            if (!valid()) return;
            let value: DraftFields;
            try { value = await unsealDraft<DraftFields>(row.body, passwordRef.current, context(e.id, 'body')); }
            catch { continue; }
            if (!valid() || !window.confirm('版 ' + revision + ' を新しい下書きの編集欄に復元しますか？')) return;
            resetEditor(); setSelected(null); setComparison(null); reason.current='proposal';
            editVersion.current++; fieldsRef.current = value; currentRef.current = null; dirtyRef.current = true;
            showEditor(); setFields(value); setDirty(true); setRecovering(true);
            return;
          }
          throw new Error('復号できる履歴がありません。元の原稿は保持されています。');

      })}>
    <button disabled={busy || uncertain} onClick={() => void run(async valid => {
      if (dirtyRef.current && !await save(valid)) return;
      if (valid()) { resetEditor(); showEditor(true); }
    })}>新しい下書き</button>
    <input ref={rescueFile} type="file" hidden accept=".asc" onChange={event=>{
      const file=event.target.files?.[0]; event.target.value='';
      if(file) openRescue(file);
    }} />
    <button disabled={busy || uncertain || dirty} onClick={()=>rescueFile.current?.click()}>救出ファイルを開く</button>

    </DraftLibrary>
    <div className="draft-editor">
    <div className="draft-edit-actions" aria-label="下書きの操作">
      <div className="draft-context">
          <EditorHelp mode="draft" area={area} preview={preview} />
        <button type="button" className="mobile-library" disabled={busy||uncertain}
          onClick={()=>window.history.state?.draftPane?window.history.back():void leaveGuard.current?.().then(ok=>{if(ok)showList();})}>‹ 原稿一覧</button>
        {preview ? <ProofSelector layout={layout} setLayout={setLayout} /> : <button className="desktop-library" aria-expanded={!collapsed} onClick={()=>setCollapsed(!collapsed)}>{collapsed?'一覧を表示':'一覧を隠す'}</button>}
        <strong title={fields.title}>{fields.title||'新しい原稿'}</strong>
        <small>{countBodyCharacters(counted)}字 {formatManuscriptPages(counted)}</small>
      </div>
      <div className="draft-state" hidden={compact&&!editing} data-error={saveFailed||backupFailed}>
    <p role={saveFailed||backupFailed?"alert":"status"}>{autosaving && message==='サーバーに保存中…'
      ? <DelayedNotice fallback="未保存の変更があります。">{message}</DelayedNotice>
      : <>{message} {dirty && (busy && !autosaving ? '処理中…' : '未保存の変更があります。')}</>}
      {!busy && (pendingCopy() ? ' 複製の保存結果が未確認です。「別の下書きとして保存」で再試行してください。' :
        saveFailed && dirty && ' 自動保存を一時停止しました。「下書き保存」で再試行してください。')}</p>
    {backup && <DelayedNotice pending={backup==='端末に暗号化して退避中…'}><p role={backupFailed?'alert':'status'}>{backup}</p></DelayedNotice>}
    {dirty && (backupFailed || saveFailed) && <div role="group" aria-label="原稿の救出">
      <button disabled={busy || uncertain} onClick={()=>void preserve()}>退避を再試行</button>
      <button disabled={busy} onClick={downloadRescue}>暗号化して救出</button>
    </div>}

      </div>
      <div className="draft-command">
      <button type="button" disabled={busy || uncertain} onClick={saveClick}>{proposal ? 'この内容で保存' : '下書き保存'}</button>
      {!uncertain && <ProofToggle disabled={busy} preview={preview} onToggle={()=>{
        if (preview) returnToEdit();
        else { previewReturn.capture(); setPreview(true); setConfirm(false); }
      }} />}
      {proposal && <><span>版 {proposal.revision} を確認中</span><button type="button" disabled={busy} onClick={cancelRestore}>復元を取り消す</button></>}
      {!confirm && !proposal && current?.publishedId && <button type="button" className="admin-primary" disabled={busy || uncertain} onClick={()=>onEditArticle(current.publishedId!)}>掲載記事を編集</button>}
      {!confirm && !proposal && !current?.publishedId && <button type="button" className="admin-primary" disabled={busy || uncertain} onClick={prepare}>公開する</button>}
      {confirm && <>
          <span>{uncertain ? '公開結果を確認してください。確認が終わるまで編集を停止しています。' : current?.publishedId ? '「掲載記事を編集」から最新版を開いてください。' : '一般公開するとコピーは回収できません。'}</span>
          {(!current?.publishedId || uncertain) && <button type="button" className="admin-primary" disabled={busy} onClick={() => publish(uncertain ? 'check' : 'initial')}>{uncertain ? '公開結果を確認' : '一般公開する'}</button>}
          {uncertain && retryAllowed && <button type="button" disabled={busy} onClick={() => publish('retry')}>公開を再試行</button>}
        {!uncertain && <button type="button" disabled={busy} onClick={() => setConfirm(false)}>戻る</button>}
      </>}
      </div>
      {confirm && <strong className="draft-confirm">{fields.title}　／　<AuthorName value={fields}/></strong>}
    </div>
    {before && current && !confirm && !recovering && <details className="draft-recovery">
      <summary>復旧前と比較</summary>
      <Comparison local={fields} server={before.fields} referenceLabel="復旧前の原稿" />
      <button type="button" disabled={busy || !!conflict} onClick={()=>restoreVersion(before.revision,true)}>復旧前に戻す</button>
    </details>}
    {current?.publishedId && <p>公開元の下書きです。下書き保存では掲載記事は変わりません。「掲載記事を編集」で掲載中の最新版を開きます。</p>}
    <fieldset disabled={(busy && !autosaving) || uncertain} onCompositionStart={()=>setComposing(true)} onCompositionEnd={()=>setComposing(false)} onBlur={()=>setComposing(false)}><legend>非公開の編集欄</legend>
      {!preview && <>
      {!preview && <details className="draft-files"><summary>原稿ファイル</summary>
        <FileExports compact draft={{title:fields.title,subtitle:fields.description,author:fields.author,
          authorMessage:fields.authorMessage,authorIndentMode:fields.authorIndentMode,content:fields.body,previewMode:'production'}}/>
        {!current&&!busy&&!uncertain&&!dirty&&!recovering&&!proposal&&!confirm&&
          !fields.title&&!fields.description&&!fields.author&&!fields.xHandle&&!fields.xUrl&&!fields.body&&!fields.authorMessage&&
          <FileInput limited draft={{title:'',subtitle:'',author:'',authorMessage:'',content:'',authorIndentMode:fields.authorIndentMode,previewMode:'production'}}
            notice="新しい非公開の下書きとして扱います。" apply={next=>change({title:next.title,description:next.subtitle,author:next.author,
              authorMessage:next.authorMessage,body:next.content,authorIndentMode:next.authorIndentMode})}/>}
      </details>}
      <label className="draft-title"><span>タイトル</span><input {...manuscriptInput} placeholder="タイトル" value={fields.title} maxLength={200} onChange={e=>change({title:e.target.value})}/></label>
      <label className="draft-author">作者名<input {...manuscriptInput} value={fields.author} maxLength={100} onChange={e=>change({author:e.target.value})}/></label>
      <ProfileInputs value={fields} change={change}/>
      <details className="draft-meta"><summary>副題・作者メッセージ・字下げ{(fields.description||fields.authorMessage)?'（設定あり）':''}</summary>
      <label>副題<input {...manuscriptInput} value={fields.description} maxLength={500} onChange={e=>change({description:e.target.value})}/></label>
      <label>作者メッセージ<textarea aria-label="作者メッセージ" rows={3} className="manuscript-message" {...manuscriptInput} value={fields.authorMessage} maxLength={500} onChange={e=>change({authorMessage:e.target.value})}/></label>
      <AuthorIndentModeControl mode={fields.authorIndentMode} onChange={v => change({ authorIndentMode: v })} name="draft-indent" note="本文は原文のまま保存します。" />
      </details></>}
      {!preview && <AnnotationTools area={area} apply={apply} hint={hint} setHint={setHint}>
        <ManuscriptEditor baseline={baseline} ref={editor} area={area} value={fields.body} apply={apply} setHint={setHint}>
          <textarea {...manuscriptInput} ref={area} aria-label="本文" aria-describedby="annotation-hint" maxLength={100000} value={fields.body} onChange={e => change({ body: e.target.value })} />
        </ManuscriptEditor></AnnotationTools>}
      {preview && <ArticleProof layout={layout} title={fields.title} description={fields.description} content={fields.body} preview indentMode="author" authorIndentMode={fields.authorIndentMode}
            previewPosition={previewReturn.previewPosition} onPreviewEdit={uncertain || busy ? undefined : returnToEdit}
            onEditNote={busy || uncertain ? undefined : target => { setPreview(false); apply(editPreviewNote(fields.body, target)); }}>
          <JournalPdfButton manuscript={fields} />
          <AuthorInfo value={fields} preview />
        </ArticleProof>}
      {!preview && <NearbyPreview area={area} pointer={previewReturn.pointer} disabled={(busy && !autosaving) || uncertain} onPreview={() => { previewReturn.capture(); setPreview(true); setConfirm(false); }} />}
      {preview && !uncertain && <PreviewReturnButton footer disabled={busy} onReturn={() => returnToEdit()} />}
      {current && <button disabled={busy} onClick={() => void run(async valid => {
        if (!window.confirm('現在の編集内容を別の下書きとして保存しますか？')) return;
        const saved = await save(valid, fields, null);
        if (saved && valid()) await refreshAfter(valid);
      })}>別の下書きとして保存</button>}
      {choosingCopy && <div>
        {dirty && <p>未保存の編集があるため、ほかの原稿は開けません。</p>}
        {choosingCopy.existing.length>0 && <div role="group" aria-label="保存済みの複製">
        <p>保存済みの複製を選んでください。</p>
        {choosingCopy.existing.map(e=><div key={e.id}>
          {e.title||'無題'} · 第{e.revision}版 · {new Date(e.updatedAt).toLocaleString('ja-JP')}　
          {e.trashedAt?'ごみ箱':e.publishedId?'公開済み':e.damaged?'復号できません':
            <button disabled={busy||dirty||uncertain} onClick={()=>open(e.id,true)}>複製を開く</button>}
        </div>)}
        </div>}
        {choosingCopy.candidates.length>0 && <div role="group" aria-label="複製元を確認できない下書き">
          <p>旧版の複製と通常の下書きは区別できません。候補を確認してください。</p>
          {choosingCopy.candidates.map(e=><div key={e.id}>
            {e.title||'無題'} · 第{e.revision}版 · {new Date(e.updatedAt).toLocaleString('ja-JP')}　
            {e.trashedAt?'ごみ箱':e.publishedId?'公開済み':e.damaged?'復号できません':<>
              <button disabled={busy||uncertain} onClick={()=>compareCandidate(e)}>内容を照合</button>
              <button disabled={busy||dirty||uncertain} onClick={()=>open(e.id,true)}>候補を開く</button>
              {choosingCopy.checked?.id===e.id && choosingCopy.checked.fields===fields &&
                <span role="status">{choosingCopy.checked.same?'編集内容と一致します':'編集内容と異なります'}</span>}
            </>}
          </div>)}
        </div>}
        {choosingCopy.available && <button disabled={busy||uncertain} onClick={()=>void run(async valid=>{
          if (!window.confirm('一覧に同じ原稿がないことを確認しましたか？ 現在の編集内容でもう1件作成します。')) return;
          if (await save(valid,fields,null,false,false,choosingCopy.available) && valid()) await refreshAfter(valid);
        })}>もう1件複製する</button>}
        <button disabled={busy} onClick={()=>{setCopyMenu(undefined);setMessage('');}}>元の下書きに戻る</button>
      </div>}
      {pendingCopy() && current && !dirty && <button disabled={busy || uncertain} onClick={()=>void run(async valid=>{
        if (!window.confirm('端末の複製記録とその中の編集内容を破棄しますか？ サーバーの原稿は残ります。複製済みの場合は、再度複製すると重複します。一覧と本文を確認してから破棄してください。')) return;
        await copies.current!.clear(current.id);
        if (valid()) setMessage('この端末の複製記録を破棄しました。');
      })}>複製記録を破棄</button>}
      {current && !recovering && <button disabled={busy} onClick={loadHistory}>履歴</button>}
      {history && history.draft === current && history.owner === userId && history.rows.map(h => <div key={h.revision}>版 {h.revision}　{new Date(h.savedAt).toLocaleString()} <button disabled={busy} onClick={() => restoreVersion(h.revision)}>編集欄に復元</button></div>)}
    </fieldset>
    </div></div>
  </section></ViewMasked.Provider>;
}

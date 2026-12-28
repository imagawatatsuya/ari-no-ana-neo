import { useEffect, useReducer, useRef, useState, type MutableRefObject } from 'react';
import { loadLocalDrafts, postWriter, preference, privateMode, rememberPrivate, type PostDraft, type LocalDraft } from '../lib/draftStorage';
import { StaleVersion, StorageTimeout } from '../lib/draftJournal';

type Status = 'loading' | 'empty' | 'saving' | 'saved' | 'failed' | 'conflict' | 'private';
export function usePostDraft(fields: PostDraft, restore: (fields: PostDraft, sending?:string) => void,
  guard: MutableRefObject<(() => Promise<boolean>) | null> | undefined, submitting: boolean) {
  const [writer] = useState(postWriter);
  const [damaged,setDamaged] = useState<(PostDraft|null)[]>([]);
  const [rows, setRows] = useState<LocalDraft[]>([]);
  // A storage preference or a completed write must never acknowledge a conflict.
  const conflict = useRef(false);
  const [state, dispatch] = useReducer((prev: {storage: Status; conflict:boolean}, action: Status | 'resolve') =>
    action === 'conflict' ? {...prev,conflict:true} :
    action === 'resolve' ? {...prev,conflict:false} : {...prev,storage:action},
    {storage:'loading',conflict:false});
  const status = state.conflict ? 'conflict' : state.storage;
  function setStatus(next: Status | 'resolve') {
    if (next === 'conflict' || next === 'resolve') conflict.current = next === 'conflict';
    dispatch(next);
  }
  const [disabled, setDisabled] = useState(privateMode);
  const [switching, setSwitching] = useState(false);
  const [notice, setNotice] = useState('');
  const version = useRef(0);
  const last = useRef(JSON.stringify(fields));
  const saved = useRef(last.current);
  const serialized = JSON.stringify(fields);
  const [delayed,setDelayed] = useState(false);
  const [temporary,setTemporary] = useState(false);
  const [unknown,setUnknown] = useState(false);
  const submitted = useRef<LocalDraft>();
  const storageProblem = useRef(false);
  const unsaved = useRef(false);
  const active = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const empty = !fields.body && !fields.title && !fields.description && !fields.name && !fields.authorMessage && fields.authorIndentMode === 'none';

  async function readItems() {
    const { items, legacyFailed, damaged } = await loadLocalDrafts();
    if (active.current) setDamaged(damaged);
    if (legacyFailed && active.current) setNotice('以前の下書きを読み込めません。旧データは残しています。');
    return items;
  }
  const select = (row?: LocalDraft) => {
    setTemporary(false); setUnknown(false); setStatus('resolve'); writer.select(row);
    version.current++;
    unsaved.current = false;
    setStatus(row ? 'saved' : 'empty');
    if (row) {
      last.current = saved.current = JSON.stringify(row.fields);
      restore(row.fields,row.sending);
    }
  };
  useEffect(() => {
    active.current = true;
    let cancelled = false;
    const slow = setTimeout(()=>setDelayed(true),3000);
    const fallback = setTimeout(()=>{
      if (cancelled || disabled || privateMode()) return;
      cancelled = true;
      storageProblem.current=true; setTemporary(true); setStatus('failed');
      setNotice('下書きの確認に時間がかかっています。一時編集で続けられます。');
    },5000);
    if (disabled) { clearTimeout(slow); clearTimeout(fallback); setStatus('private'); }
    else void readItems().then(items => {
      if (cancelled) return;
      if (privateMode()) { setDisabled(true); setStatus('private'); return; }
      setRows(items);
      select(items[0]);
    }, () => {
      if (!cancelled) { setTemporary(true); storageProblem.current = true; setStatus('failed'); setNotice('保存領域を読み込めません。以前の原稿は上書きしません。'); }
    }).finally(()=>{ clearTimeout(slow); clearTimeout(fallback); });
    return () => { clearTimeout(slow); clearTimeout(fallback); cancelled = true; active.current = false; };
  }, []);
  useEffect(() => {
    if (disabled || typeof BroadcastChannel === 'undefined') return;
    try {
      const bus = new BroadcastChannel('ari-post-changed');
      channel.current = bus;
      bus.onmessage = () => {
        const observed = writer.current();
        void readItems().then(items => {
          if (channel.current !== bus) return;
          setRows(items);
          const row = writer.current();
          if (row && row === observed && !items.some(r => r.id === row.id && r.version === row.version)) {
            setNotice('別のタブで変更されました。手元の内容は別の原稿として保存できます。');
            setStatus('conflict'); unsaved.current = true;
          }
        }).catch(() => {});
      };
      return () => { channel.current = null; bus.close(); };
    } catch { /* The atomic version check remains authoritative. */ }
  }, [disabled]);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== preference || !privateMode()) return;
      version.current++;
      setDisabled(true); setRows([]); setStatus('private');
      unsaved.current = !empty;
      setNotice('別のタブで保存を停止しました。保存済みの原稿は残っています。');
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [empty]);
  function save(copy = false) {
    if (copy) { void rescue(fields); return; }
    if (conflict.current || disabled) return;
    if (!writer.uncertain() && storageProblem.current && empty && !writer.current()) {
      void readItems().then(items => {
        if (!active.current || last.current !== serialized) return;
        if (privateMode()) return;
        storageProblem.current = false; setTemporary(false); setRows(items); setStatus('empty');
        select(items[0]); setNotice('保存領域に接続しました。');
      }).catch(() => setStatus('failed'));
      return;
    }
    if (privateMode()) {
      setStatus('private'); setDisabled(true); setRows([]); unsaved.current = !empty; return;
    }

    const ticket = ++version.current;
    unsaved.current = true;
    setStatus('saving');
    const slow = setTimeout(()=>{
      if (ticket===version.current && active.current) setNotice('保存に時間がかかっています。完了前に画面を閉じないでください。');
    },5000);
    void writer.save(fields).then(() => {
      if (ticket !== version.current || !active.current) return;
      const row = writer.current();
      if (!row) { setStatus('failed'); return; }
      storageProblem.current = false; setTemporary(false); setUnknown(false);
      setNotice(prev=>prev.includes('時間がかかって') || prev.includes('保存領域') ? '' : prev);
      saved.current = serialized; unsaved.current = conflict.current;
      setStatus('saved');
      setRows(items => [row, ...items.filter(r => r.id !== row.id)]);
      channel.current?.postMessage(null);
    }, error => {
      if (ticket !== version.current) return;
      if (error instanceof StorageTimeout) {
        setUnknown(true); setNotice('保存結果を確認できません。端末の下書きを確認してから再試行してください。');
      }
      if (error instanceof StaleVersion) {
        void readItems().then(items=>{if (ticket===version.current) setRows(items);}).catch(()=>{});
      } else if (!writer.current() && !writer.uncertain() && !(error instanceof StorageTimeout)) setTemporary(true);
      setStatus(error instanceof StaleVersion ? 'conflict' : 'failed');
    }).finally(()=>clearTimeout(slow));
  }
  useEffect(() => {
    if (switching || status === 'loading' || last.current === serialized) return;
    last.current = serialized;
    if (disabled || temporary || unknown || status === 'conflict') { unsaved.current = !empty; return; }
    if (empty && !writer.current() && !unsaved.current) { saved.current = serialized; return; }
    save();
  }, [serialized, status, disabled, switching]);

  async function leave() {
    if (submitting || switching) return false;
    await writer.flush();
    return !unsaved.current || window.confirm('この画面の未保存の変更を破棄して移動しますか？');
  }
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (unsaved.current || submitting) { event.preventDefault(); event.returnValue = ''; }
    };
    window.addEventListener('beforeunload', warn);
    if (guard) guard.current = leave;
    return () => { window.removeEventListener('beforeunload', warn); if (guard) guard.current = null; };
  });
  async function clear(posted: boolean) {
    await writer.flush();
    const previous = writer.current();
    try {
      if (posted && (previous !== submitted.current || writer.uncertain())) return false;
      if (!disabled && (!posted || saved.current === serialized)) await writer.clear();
      else writer.select();
      if (previous && !disabled) channel.current?.postMessage(null);
      if (previous) setRows(items => items.filter(r => r.id !== previous.id));
    } catch (error) {
      if (!(error instanceof StaleVersion)) {
        setNotice('端末に保存された下書きを削除できませんでした。');
        return false;
      }
      writer.select();
      setNotice('別のタブが保存した版は残しました。');
    }
    version.current++; unsaved.current = false;
    setUnknown(false); setStatus('resolve'); setStatus(disabled ? 'private' : 'empty');
    return true;
  }
  async function toggle(value: boolean) {

    setSwitching(true);
    if (value) {
      await writer.flush();
      setNotice('保存済みの下書きは残っています。消去する場合は保存を再開し、対象を選んでクリアしてください。');
    }
    try { rememberPrivate(value); } catch { setNotice('この設定は今回の画面でのみ有効です。'); }
    setDisabled(value);
    if (value) { setRows([]); setStatus('private'); unsaved.current = !empty; }
    else {
      setNotice('');
      try {
        const items = await readItems();
        if (privateMode()) { setDisabled(true); setStatus('private'); return; }
        setRows(items);
        const row = writer.current();
        if (writer.uncertain()) { setUnknown(true); setStatus('failed'); return; }
        if (conflict.current || (row && !items.some(r=>r.id===row.id && r.version===row.version))) {
          setStatus('conflict'); unsaved.current=true;
        } else if (!empty && (!row || saved.current !== serialized)) {
          await rescue(fields, true);
        } else if (row && saved.current === serialized) {
          unsaved.current=false; setStatus('saved');
        } else { select(items[0]); }
      } catch { setStatus('failed'); }
      finally { setSwitching(false); }
    }
    setSwitching(false);
  }
  async function rejected() {
    if (!submitted.current) return;
    await writer.rejectSending(submitted.current);
    const row = writer.current()!;
    setRows(items=>[row,...items.filter(r=>r.id!==row.id)]);
    submitted.current=undefined;
    channel.current?.postMessage(null);
  }
  async function submissionId() {
    await writer.flush();
    const row = writer.current();
    if (conflict.current || writer.uncertain()) throw new StaleVersion();
    submitted.current = undefined;
    if ((disabled || temporary) && !row && !unknown) return;
    if (!row || (!disabled && (unsaved.current || serialized !== saved.current)))
      throw new Error('unsaved');
    // One stable identity per committed version, shared by tabs and reloads.
    const latest = (await loadLocalDrafts()).items.find(item => item.id === row.id);
    if (conflict.current || !latest || latest.version !== row.version) {
      setStatus('conflict'); unsaved.current = true;
      throw new StaleVersion();
    }
    if (disabled) return saved.current === serialized ? row.sending ?? row.version : undefined;
    await writer.markSending();
    const marked = writer.current()!;
    submitted.current = marked;
    setRows(items=>[marked,...items.filter(r=>r.id!==marked.id)]);
    return marked.sending;
  }
  async function rescue(copy: PostDraft, reenabling = false) {
    const ticket = version.current;
    if (!reenabling && (disabled || (copy !== fields && !await leave()))) return;
    if (ticket !== version.current || !active.current || privateMode()) return;
    setSwitching(true);
    try {
      const separate = postWriter(true);
      await separate.save(copy);
      const row = separate.current()!;
      if (!active.current || ticket !== version.current || privateMode() || last.current !== serialized) return;
      setRows(items => [row,...items]); select(row);
      channel.current?.postMessage(null);
      setNotice(copy === fields ? '別の原稿として保存しました。' : '読み取れた項目だけを新しい下書きに保存しました。投稿前に内容を確認してください。');
    } catch { setNotice('救出できませんでした。元のデータは残しています。'); }
    finally { setSwitching(false); }
  }
  // A previous acknowledgement can still be present before the save effect runs.
  const displayedStatus: Status = status === 'saved' && saved.current !== serialized ? 'saving' : status;
  const other = rows.find(r=>r.id===(writer.current()?.id ?? 'single'));
  return { other,delayed,temporary,unknown,blocked: unknown || state.conflict || switching || submitting, damaged,rescue,rejected,submissionId, status: displayedStatus, switching, notice, rows, disabled, save, clear, leave, toggle, current: writer.current(),
    choose: async (row: LocalDraft) => {
      const ticket = version.current;
      if (switching || !await leave() || ticket !== version.current) return;
      setSwitching(true);
      try {
        const items = await readItems();
        setRows(items);
        if (!active.current || ticket !== version.current || privateMode() || last.current !== serialized) return;
        const latest = items.find(x => x.id === row.id);
        if (!latest) { setNotice('別のタブで削除されました。'); return; }
        setNotice(''); select(latest);
      } catch { setNotice('下書きを読み込めません。編集中の内容は保持しています。'); }
      finally { setSwitching(false); }
    } };
}

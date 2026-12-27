import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { loadLocalDrafts, postWriter, privateMode, rememberPrivate, type PostDraft, type LocalDraft } from '../lib/draftStorage';
import { StaleVersion } from '../lib/draftJournal';

type Status = 'loading' | 'empty' | 'saving' | 'saved' | 'failed' | 'conflict' | 'private';
export function usePostDraft(fields: PostDraft, restore: (fields: PostDraft) => void,
  guard: MutableRefObject<(() => Promise<boolean>) | null> | undefined, submitting: boolean) {
  const [writer] = useState(postWriter);
  const [rows, setRows] = useState<LocalDraft[]>([]);
  const [status, setStatus] = useState<Status>('loading');
  const [disabled, setDisabled] = useState(privateMode);
  const [switching, setSwitching] = useState(false);
  const [notice, setNotice] = useState('');
  const version = useRef(0);
  const last = useRef(JSON.stringify(fields));
  const saved = useRef(last.current);
  const serialized = JSON.stringify(fields);
  const storageProblem = useRef(false);
  const unsaved = useRef(false);
  const active = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const empty = !fields.body && !fields.title && !fields.description && !fields.name && !fields.authorMessage && fields.authorIndentMode === 'none';

  async function readItems() {
    const { items, legacyFailed } = await loadLocalDrafts();
    if (legacyFailed && active.current) setNotice('以前の下書きを読み込めません。旧データは残しています。');
    return items;
  }
  const select = (row?: LocalDraft) => {
    writer.select(row);
    version.current++;
    unsaved.current = false;
    setStatus(row ? 'saved' : 'empty');
    if (row) {
      last.current = saved.current = JSON.stringify(row.fields);
      restore(row.fields);
    }
  };
  useEffect(() => {
    active.current = true;
    let cancelled = false;
    if (disabled) setStatus('private');
    else void readItems().then(items => {
      if (cancelled) return;
      setRows(items);
      select(items[0]);
    }, () => {
      if (!cancelled) { storageProblem.current = true; setStatus('failed'); setNotice('保存領域を読み込めません。以前の原稿は上書きしません。'); }
    });
    return () => { cancelled = true; active.current = false; };
  }, []);
  useEffect(() => {
    if (disabled || typeof BroadcastChannel === 'undefined') return;
    try {
      const bus = new BroadcastChannel('ari-post-changed');
      channel.current = bus;
      bus.onmessage = () => {
        void readItems().then(items => {
          if (channel.current !== bus) return;
          setRows(items);
          const row = writer.current();
          if (row && !items.some(r => r.id === row.id && r.version === row.version)) {
            setNotice('別のタブで変更されました。手元の内容は別の原稿として保存できます。');
            setStatus('conflict'); unsaved.current = true;
          }
        }).catch(() => {});
      };
      return () => { channel.current = null; bus.close(); };
    } catch { /* The atomic version check remains authoritative. */ }
  }, [disabled]);

  function save(copy = false) {
    if (storageProblem.current && empty && !writer.current()) {
      void readItems().then(items => {
        if (!active.current || last.current !== serialized) return;
        storageProblem.current = false; setRows(items); select(items[0]); setNotice('');
      }).catch(() => setStatus('failed'));
      return;
    }
    if (copy) { writer.select(); setNotice(''); }
    const ticket = ++version.current;
    unsaved.current = true;
    setStatus('saving');
    void writer.save(fields).then(() => {
      if (ticket !== version.current || !active.current) return;
      const row = writer.current();
      if (!row) { setStatus('failed'); return; }
      saved.current = serialized; unsaved.current = false;
      setStatus('saved');
      setRows(items => [row, ...items.filter(r => r.id !== row.id)]);
      channel.current?.postMessage(null);
    }, error => {
      if (ticket !== version.current) return;
      setStatus(error instanceof StaleVersion ? 'conflict' : 'failed');
    });
  }
  useEffect(() => {
    if (switching || status === 'loading' || last.current === serialized) return;
    last.current = serialized;
    if (disabled || status === 'conflict') { unsaved.current = !empty; return; }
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
    setStatus(disabled ? 'private' : 'empty');
    return true;
  }
  async function toggle(value: boolean) {
    if (value && writer.current() && !window.confirm('この原稿の端末保存分を消去して、自動保存を停止しますか？入力欄には残ります。')) return;
    setSwitching(true);
    if (value) {
      setDisabled(true);
      if (!await clear(false)) { setDisabled(false); setSwitching(false); return; }
    }
    try { rememberPrivate(value); } catch { setNotice('この設定は今回の画面でのみ有効です。'); }
    setDisabled(value);
    if (value) { setRows([]); setStatus('private'); unsaved.current = !empty; }
    else {
      setStatus('empty');
      try { setRows(await readItems()); } catch { setStatus('failed'); }
      if (!empty) save(true);
    }
    setSwitching(false);
  }
  return { status, switching, notice, rows, disabled, save, clear, leave, toggle, current: writer.current(),
    choose: async (row: LocalDraft) => {
      if (!await leave()) return;
      setSwitching(true);
      try {
        const items = await readItems();
        setRows(items);
        const latest = items.find(x => x.id === row.id);
        if (!latest) { setNotice('別のタブで削除されました。'); return; }
        setNotice(''); select(latest);
      } catch { setNotice('下書きを読み込めません。編集中の内容は保持しています。'); }
      finally { setSwitching(false); }
    } };
}

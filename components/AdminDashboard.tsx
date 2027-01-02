import { AuthorInfo, ProfileInputs } from './AuthorProfile';
import { DelayedNotice } from './DelayedNotice';
import {EditionAdmin} from './EditionAdmin';
import { ArticleProof, ProofToggle, ProofSelector, type ProofWidth } from './ArticleLayout';
import {privateIndex,type NamedEntry} from '../lib/managedKeys';
import { OperationHistory } from './OperationHistory';
import { adminDetail, auditIndex } from '../services/adminArticles';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Comment, Novel } from '../types';
import { formatDate } from '../utils';
import { FootnoteMode, FootnoteRenderer } from './FootnoteRenderer';
import { compatibleEdit, bodyLimit } from '../lib/compatibleEdit';
import { CorrectionCopies, CorrectionJournal } from './CorrectionJournal';
import { SafeCorrection, CorrectionRecovery } from './SafeCorrection';
import { EditorHelp, AnnotationTools, editPreviewNote, type Revision } from './AnnotationTools';
import { manuscriptInput, ManuscriptEditor, type EditorHandle } from './ManuscriptEditor';
import { formatReaderBody } from '../services/jisageAdapter';
import { usePreviewReturn } from './usePreviewReturn';
import { NearbyPreview } from './NearbyPreview';
import { PreviewReturnButton } from './PreviewReturnButton';
import { JournalPdfButton } from './JournalPdfButton';

type FilterTab = 'drafts' | 'all' | 'published' | 'hidden' | 'archive' | 'trash';
type EditFields = Pick<Novel, 'title' | 'description' | 'authorMessage' | 'author' | 'body' | 'xHandle' | 'xUrl'>;
// Only in this tab's memory, never in web storage. Release on explicit discard.
type Interrupted = { original: Novel; fields: EditFields };
const interrupted = new Map<string, Interrupted>();
const PAGE_SIZE = 25;
const MAX_DESCRIPTION = 500;
const MAX_AUTHOR_MESSAGE = 500;
const rowControl = (id: string, control: string) => 'admin-' + control + '-' + encodeURIComponent(id);

interface AdminDashboardProps {
  previous?:{id:string;query:string;filter:'all'|'drafts'};
  onDraft:(id:string,query:string,cache:NamedEntry[],filter:'all'|'drafts')=>void;
  requestedArticle?: string; consumeRequest: () => void;
  onCorrected?: (id: string) => Promise<boolean>;
  owner: string;
  complete: boolean; pending?: boolean; refreshIndex: () => Promise<boolean>;
  leaveGuard: React.MutableRefObject<(() => Promise<boolean>) | null>;
  novels: Novel[];
  comments: Comment[];
  hiddenNovelIds: string[];
  onEditNovel: (id: string, patch: EditFields, original: EditFields) => Promise<void>;
  onDeleteNovel: (id: string) => Promise<void>;
  onToggleHideNovel: (id: string, nextHidden: boolean) => Promise<void>;
  onBulkToggleHide: (ids: string[], nextHidden: boolean) => Promise<void>;
  onToggleRyuseigai: (id: string, nextRyuseigai: boolean) => Promise<void>;
  onResetSeedData: () => void;
  footnoteMode: FootnoteMode;
  onChangeFootnoteMode: (mode: FootnoteMode) => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  requestedArticle,consumeRequest,previous,onDraft,onCorrected, owner, complete, leaveGuard,
  novels: allRows, pending, refreshIndex, comments, hiddenNovelIds, onEditNovel, onDeleteNovel, onToggleHideNovel,
  onBulkToggleHide, onToggleRyuseigai, footnoteMode, onChangeFootnoteMode,
}) => {
  const [resume, setResume] = useState(() => owner ? interrupted.get(owner) : undefined);
  const [editingId, setEditingId] = useState<string | null>(null);
  const novels = useMemo(()=>allRows.filter(n=>!n.trashedAt),[allRows]);
  const trash = allRows.filter(n=>n.trashedAt);
  const [editionWork,setEditionWork]=useState<Novel>();
  const [inspected,setInspected] = useState<Novel>();
  const [auditData,setAuditData] = useState<{rows:Novel[];results:Awaited<ReturnType<typeof auditIndex>>}>();
  const [audit, setAudit] = useState(false);
  const [scope, setScope] = useState('');
  const [kind, setKind] = useState('');
  const audited = complete && auditData?.rows === novels;
  const auditResults = audited ? auditData.results : [];
  const [fields, setFields] = useState<EditFields>({ title: '', author: '', body: '' });
  const [original, setOriginal] = useState<EditFields>(fields);
  const [editNovel, setEditNovel] = useState<Novel | null>(null);
  const [recoveryGeneration, setRecoveryGeneration] = useState(0);
  const [awaitingRefresh, setAwaitingRefresh] = useState(false);
  const [busy, setBusy] = useState(false);
  const [filterTab, setFilterTab] = useState<FilterTab>(previous?.filter??'all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState(previous?.query??'');
  const [privateRows,setPrivateRows]=useState<NamedEntry[]>();
  const [indexFailed,setIndexFailed]=useState(false);
  const [reload,setReload]=useState(0);
  useEffect(()=>{
    let live=true;
    if(owner){
      setIndexFailed(false);setPrivateRows(undefined);
      void privateIndex(owner,()=>live).then(rows=>{
        if(!live)return;
        setPrivateRows(rows);
        if(previous && !reload)requestAnimationFrame(()=>{
          if(live)document.getElementById('private-'+previous.id)?.focus();
        });
      },()=>{if(live)setIndexFailed(true);});
    }
    return ()=>{live=false;};
  },[owner,reload]);
  const manuscripts=privateRows?.filter(r=>!r.trashedAt)??[];
  const matches=manuscripts.filter(r=>r.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const showPrivate=owner && (filterTab==='all'||filterTab==='drafts');
  const [page, setPage] = useState(1);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [rowNotice, setRowNotice] = useState<{ id: string; text: string } | null>(null);
  const [selectionNotice, setSelectionNotice] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(false);
  const [layout,setLayout]=useState<ProofWidth>("auto");
  const [directEdit, setDirectEdit] = useState(true);
  const [hint, setHint] = useState('');
  const resumed = useRef<React.ComponentProps<typeof CorrectionJournal>['resumed']['current']>(null);
  const checkpoint = useRef<((operation:string,password:string) => Promise<boolean>) | null>(null);
  const completeCopy = useRef<(() => void) | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const editor = useRef<EditorHandle>(null);
  const previewReturn = usePreviewReturn(area, preview, () => setPreview(true));
  const returnToEdit = (position?: number, index?: number) => { previewReturn.returnAt(position, index); setPreview(false); };
  const apply = (revision: Revision) => {
    if (revision.text.length > 100000 && Array.from(revision.text).length > bodyLimit(original.body)) { setHint('本文が保存可能な長さを超えています。'); return; }
    const scroll = area.current?.scrollTop ?? 0;
    setFields(current => ({ ...current, body: revision.text }));
    setHint(revision.hint ?? '');
    requestAnimationFrame(() => editor.current?.reveal(revision, scroll));
  };
  const search = useRef<HTMLInputElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const editActions = useRef<HTMLDivElement>(null);
  const [actionsFloating, setActionsFloating] = useState(false);
  const selectAll = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<string | null>(null);
  const focusRow = useRef<string | null>(null);
  const selectedRow = useRef<string | null>(null);
  const latest = useRef({ fields, editNovel });
  useLayoutEffect(() => { latest.current = { fields, editNovel }; });
  const running = useRef(false);
  const hiddenSet = useMemo(() => new Set(hiddenNovelIds), [hiddenNovelIds]);
  const visibility = (n: Novel) => hiddenSet.has(n.id) ? '非表示' : n.isRyuseigai ? '流星垓' : '公開中';
  const findings = auditResults.filter(n => (!scope || visibility(n.novel) === scope)
    && (!kind || (kind === 'エラー' ? n.errors > 0 : kind === '移行候補' ? n.category.startsWith('B') : n.kinds.some(k => k === kind))));
  const commentCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const comment of comments) counts.set(comment.novelId, (counts.get(comment.novelId) || 0) + 1);
    return counts;
  }, [comments]);
  const filtered = useMemo(() => {
    if(filterTab==="drafts")return [];
    const term = query.trim().toLocaleLowerCase();
    return (filterTab==='trash' ? allRows.filter(n=>n.trashedAt) : novels).filter(n => (n.title + ' ' + n.author).toLocaleLowerCase().includes(term)
      && (filterTab === 'all' || filterTab==='trash' || (filterTab==='archive' ? n.isRyuseigai :
        filterTab==='hidden' ? hiddenSet.has(n.id) : !hiddenSet.has(n.id) && !n.isRyuseigai)));
  }, [allRows, novels, query, filterTab, hiddenSet]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const allSelected = visible.length > 0 && visible.every(n => selectedIds.has(n.id));
  const someSelected = visible.some(n => selectedIds.has(n.id));
  const dirty = JSON.stringify(fields) !== JSON.stringify(original);
  const preserveOnExit = useRef(false);
  useLayoutEffect(() => {
    preserveOnExit.current = !!owner && dirty && !awaitingRefresh;
  }, [owner, dirty, awaitingRefresh]);
  useLayoutEffect(() => () => {
    const { fields: input, editNovel: base } = latest.current;
    if (preserveOnExit.current && base) interrupted.set(owner, { fields: input, original: base });
  }, [owner]);
  useLayoutEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = someSelected && !allSelected;
    if (selectedRow.current) {
      const row = document.getElementById(rowControl(selectedRow.current, 'menu'))?.closest('tr');
      const bounds = row?.getBoundingClientRect();
      const bar = selectAll.current?.closest('.admin-selection')?.getBoundingClientRect();
      if (bounds && bar && bar.top <= 1 && bounds.top < bar.bottom) {
        row?.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
      selectedRow.current = null;
    }
    if (pendingFocus.current) {
      let target = document.getElementById(pendingFocus.current);
      if (target && !target.getClientRects().length && target.id.startsWith('admin-edit-')) {
        target = document.getElementById(target.id.replace('admin-edit-', 'admin-menu-'));
      }
      target ??= search.current;
      pendingFocus.current = null;
      if (focusRow.current) {
        const row = document.getElementById(rowControl(focusRow.current, 'menu'))?.closest('tr');
        const bounds = row?.getBoundingClientRect();
        target?.focus({ preventScroll: true });
        const bar = selectAll.current?.closest('.admin-selection')?.getBoundingClientRect();
        const topInset = bar && bar.top <= 1 ? bar.bottom + 12 : 12;
        if (!bounds && onCorrected) {
          setNotice('対象の記事は現在の一覧にありません。検索条件を確認してください。');
          target?.scrollIntoView({block:'center'});
        }
        if (bounds && (bounds.top < topInset || bounds.bottom > window.innerHeight - 12)) {
          row?.scrollIntoView({ block: 'center', behavior: 'instant' });
        }
        focusRow.current = null;
      } else target?.focus();
    }
  });
  useEffect(() => {
    if (!rowNotice) return;
    const timer = window.setTimeout(() => setRowNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [rowNotice]);
  useEffect(() => {
    if (!selectionNotice) return;
    const timer = window.setTimeout(() => setSelectionNotice(''), 4000);
    return () => window.clearTimeout(timer);
  }, [selectionNotice]);
  const showRowNotice = (id: string, text: string) => {
    setRowNotice({ id, text });
    focusRow.current = id;
    pendingFocus.current = onCorrected ? rowControl(id,'edit') : editControl(id);
  };
  useLayoutEffect(() => {
    if (!editingId || !titleInput.current) return;
    const input = titleInput.current;
    const row = document.getElementById(rowControl(editingId, 'menu'))?.closest('tr');
    const rowBounds = row?.getBoundingClientRect();
    const inputBounds = input.getBoundingClientRect();
    const bar = selectAll.current?.closest('.admin-selection')?.getBoundingClientRect();
    const topInset = bar && bar.top <= 1 ? bar.bottom + 12 : 12;
    input.focus({ preventScroll: true });
    if (onCorrected) {
      const box = input.closest('.article-editor');
      if (box && (box.getBoundingClientRect().top < 0 || inputBounds.bottom > window.innerHeight * .65)) {
        box.scrollIntoView({block:'start'});
      }
      return;
    }
    if (rowBounds && (rowBounds.top < topInset || inputBounds.bottom > window.innerHeight - 12)) {
      row?.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
  }, [editingId]);
  useLayoutEffect(() => {
    if (!editingId) { setActionsFloating(false); return; }
    let frame = 0;
    const measure = () => {
      frame = 0;
      const anchor = editActions.current;
      const box = anchor?.closest('.admin-edit-box');
      if (!anchor || !box) return;
      const bounds = box.getBoundingClientRect();
      const anchorBounds = anchor.getBoundingClientRect();
      const selection = selectAll.current?.closest('.admin-selection')?.getBoundingClientRect();
      const topInset = selection && selection.top <= 0 ? selection.bottom : 0;
      setActionsFloating(anchorBounds.top < topInset && bounds.bottom > topInset && bounds.top < window.innerHeight);
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(measure); };
    measure();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [editingId]);
  useLayoutEffect(() => {
    if (menuId) {
      const first = [...(menu.current?.querySelectorAll('button') || [])].find(button => button.getClientRects().length > 0);
      first?.focus();
    }
  }, [menuId]);
  useLayoutEffect(() => {
    if (!busy && (!editingId || !dirty)) return;
    leaveGuard.current = async () => {
      if (running.current || !canLeaveEdit()) return false;
      preserveOnExit.current = false;
      return true;
    };
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', unload);
    return () => { leaveGuard.current = null; window.removeEventListener('beforeunload', unload); };
  }, [editingId, dirty, busy]);
  const editControl = (id: string) => {
    const button = document.getElementById(rowControl(id, 'edit'));
    return button?.getClientRects().length ? rowControl(id, 'edit') : rowControl(id, 'menu');
  };
  useEffect(() => {
    if (!menuId) return;
    const close = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest('.admin-actions')) {
        if (menu.current?.contains(document.activeElement)) {
          document.getElementById(rowControl(menuId, 'menu'))?.focus();
        }
        setMenuId(null);
      }
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        pendingFocus.current = rowControl(menuId, 'menu');
        setMenuId(null);
      } else if (e.key === 'Tab' && menu.current && window.matchMedia('(max-width: 760px)').matches) {
        const buttons = [...menu.current.querySelectorAll('button')];
        const last = buttons[buttons.length - 1];
        if (e.shiftKey && document.activeElement === buttons[0]) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); buttons[0]?.focus(); }
      }
    };
    document.addEventListener('click', close);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('click', close); document.removeEventListener('keydown', key); };
  }, [menuId]);
  const closeMenu = () => {
    if (menuId) pendingFocus.current = rowControl(menuId, 'menu');
    setMenuId(null);
  };
  const canLeaveEdit = () => !editingId || !dirty || window.confirm('未保存の変更を破棄しますか？');
  const resetEdit = () => { resumed.current=null; setAwaitingRefresh(false); setEditingId(null); setEditNovel(null); setError(''); setPreview(false); setHint(''); };
  const changeView = (change: () => void) => {
    if (busy || !canLeaveEdit()) return;
    setInspected(undefined); resetEdit(); setMenuId(null); setSelectedIds(new Set()); setRowNotice(null); setSelectionNotice(''); setPage(1); change();
  };
  const startEdit = (n: Novel, fromAudit = false, confirmed = false) => {
    if (busy || (!confirmed && editingId !== n.id && !canLeaveEdit())) { closeMenu(); return; }
    if (editingId === n.id) { setMenuId(null); titleInput.current?.focus(); return; }
    if (fromAudit && !visible.some(item => item.id === n.id)) {
      setQuery('');
      setFilterTab('all');
      setSelectedIds(new Set());
      setPage(Math.floor(novels.findIndex(item => item.id === n.id) / PAGE_SIZE) + 1);
    }
    setPreview(false); setHint('');
    const value = { title: n.title, description: n.description || '', authorMessage: n.authorMessage || '', author: n.author, xHandle: n.xHandle, xUrl: n.xUrl, body: n.body };
    setAwaitingRefresh(false); setEditNovel({ ...n });
    setMenuId(null); setFields(value); setOriginal(value); setError(''); setNotice(''); setRowNotice(null);
    setEditingId(n.id);
  };
  const requestEdit = (n:Novel, issue=false, linked=false) => {
    if (!owner || n.id===editingId) { startEdit(n,issue); return; }
    let detail:Novel;
    void run(async()=>{detail=await adminDetail(owner,n);},()=>{
      startEdit(detail,issue || linked);
      if (issue) requestAnimationFrame(()=>editor.current?.firstIssue());
    });
  };
  const cancelEdit = () => {
    if (!canLeaveEdit()) return;
    if (editingId) showRowNotice(editingId, '編集をキャンセルしました');
    resetEdit();
  };
  const run = async (action: () => Promise<void>, success: () => void, focusId?: string) => {
    if (running.current) return;
    running.current = true; setBusy(true); setError(''); setNotice('');
    try { await action(); success(); if (focusId) pendingFocus.current = focusId; }
    catch (e) {
      pendingFocus.current = 'admin-operation-error';
      setError(e instanceof Error ? e.message : '処理に失敗しました。もう一度お試しください。');
    }
    finally {
      running.current = false; setBusy(false);
    }
  };
  useEffect(() => {
    if (!requestedArticle || !onCorrected || !owner || !complete || pending || busy || running.current || editingId || resume) return;
    consumeRequest();
    const article = novels.find(n=>n.id === requestedArticle);
    if (article) requestEdit(article, false, true);
    else setError('掲載記事が見つかりません。公開元の下書きは残っています。');
  }, [requestedArticle,owner,complete,pending,busy,editingId,resume,novels]);
  const save = () => {
    if (!editingId) return;
    if (!compatibleEdit(original.body, fields.body)) {
      setError('上限を超える加筆や、新しい点検エラーがないか確認してください。'); return;
    }
    if (!fields.title.trim() || !fields.body.trim()) {
      setError('タイトルと本文は必須です。');
      if (!fields.title.trim()) titleInput.current?.focus();
      else document.getElementById('admin-edit-body')?.focus();
      return;
    }
    const id = editingId;
    void run(() => onEditNovel(id, { ...fields, title: fields.title.trim(), author: fields.author.trim() || '名無し',
      description: fields.description?.trim() || undefined, authorMessage: fields.authorMessage?.trim() || undefined }, original),
      () => { resetEdit(); showRowNotice(id, '保存しました'); });
  };
  const toggleSelect = (id: string) => {
    selectedRow.current = id;
    setSelectionNotice(selectedIds.size === 1 && selectedIds.has(id) ? '選択を解除しました' : '');
    setSelectedIds(prev => {
      const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next;
    });
  };
  const clearSelection = () => {
    setSelectedIds(new Set()); setSelectionNotice('選択を解除しました'); selectAll.current?.focus();
  };
  const toggleAll = () => { setSelectionNotice(allSelected ? '選択を解除しました' : ''); setSelectedIds(prev => {
    const next = new Set(prev);
    for (const n of visible) { if (allSelected) next.delete(n.id); else next.add(n.id); }
    return next;
  }); };
  const bulk = (hide: boolean) => {
    if (selectedIds.size>100) { setError('一括変更は100件までです。選択数を減らしてください。'); return; }
    const removesEditor = !!editingId && selectedIds.has(editingId)
      && (filterTab === 'hidden' && !hide || filterTab === 'published' && hide);
    if (removesEditor && !canLeaveEdit()) return;
    if (!selectedIds.size || !window.confirm('選択した ' + selectedIds.size + ' 件を' + (hide ? '非表示' : '公開') + 'にしますか？')) return;
    void run(() => onBulkToggleHide([...selectedIds], hide), () => {
      if (removesEditor) resetEdit();
      setSelectedIds(new Set()); setNotice('一括操作が完了しました。');
    }, 'admin-list-heading');
  };
  const operate = (n: Novel, action: 'hide' | 'ryuseigai' | 'delete') => {
    if (action === 'delete' && !window.confirm(!owner ? 'この投稿を削除します。関連コメントも削除されます。よろしいですか？' :
        n.trashedAt ? '「'+n.title+'」を非表示で復元しますか？' :
        '「'+n.title+'」と感想'+n.commentCount+'件をゴミ箱に移動しますか？ 後で復元できます。')) { closeMenu(); return; }
    if (owner && action==='ryuseigai' && !n.isRyuseigai && !window.confirm(hiddenSet.has(n.id)
      ? '非表示のまま流星垓へ移動しますか？再公開すると一般に閲覧できます。'
      : '流星垓に移動しても一般に公開されます。閲覧を止めるには「非表示」を選んでください。移動しますか？')) return;
    if (owner && action==='hide' && hiddenSet.has(n.id) && !window.confirm('「'+n.title+'」を再公開しますか？')) return;
    const removesEditor = editingId === n.id && (action === 'delete' || action === 'hide' && filterTab !== 'all');
    if (removesEditor && !canLeaveEdit()) { closeMenu(); return; }
    setMenuId(null);
    const operation = action === 'delete' ? () => onDeleteNovel(n.id)
      : action === 'hide' ? () => onToggleHideNovel(n.id, !hiddenSet.has(n.id))
      : () => onToggleRyuseigai(n.id, !n.isRyuseigai);
    void run(operation, () => {
      if (removesEditor) resetEdit();
      if (action === 'delete' || (action === 'hide' && filterTab !== 'all')) {
        setSelectedIds(prev => { const next = new Set(prev); next.delete(n.id); return next; });
      }
      setInspected(undefined);
      setNotice(action === 'delete' ? !owner ? '投稿を削除しました。' : n.trashedAt ? '非表示で復元しました。' : 'ゴミ箱に移動しました。' : '状態を更新しました。');
    }, action === 'delete' || (action === 'hide' && filterTab !== 'all') ? adjacent(n) : rowControl(n.id, 'menu'));
  };
  const editForm = editingId && <div className={onCorrected ? 'admin-edit-box article-editor' : 'admin-edit-box'}>
    <h2>{onCorrected ? '記事の編集' : '投稿を編集'}</h2>
    {bodyLimit(original.body) > 100000 && <p>長文の既存記事です。元の長さ（{bodyLimit(original.body)}文字）まで保存できます。</p>}
    {audit && <small>既存の指摘を残して誤字を直せます。注釈の対象語・順序・説明欄を変える場合は対応を確認してください。</small>}
    {audit && <button type="button" onClick={() => {
      const target = document.getElementById(rowControl(editingId, 'audit'))?.querySelector('button') ?? document.getElementById('audit-heading');
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'center' });
    }}>点検結果に戻る</button>}
      <div ref={editActions} className={'admin-edit-actions' + (actionsFloating ? ' is-floating' : '')}>
        <div className="admin-edit-buttons">
          <EditorHelp mode="article" area={area} preview={preview} />
          {onCorrected && <div className="draft-context">
            <strong>{editNovel?.isHidden ? '非表示' : editNovel?.isRyuseigai ? '流星垓' : '公開中'}</strong>
            {preview && <ProofSelector layout={layout} setLayout={setLayout} />}
          </div>}
          {owner && editNovel && onCorrected && <CorrectionJournal key={JSON.stringify([editingId,recoveryGeneration])}
            resumed={resumed} preview={preview} marginIndex={previewReturn.previewPosition?.marginIndex} owner={owner} novel={editNovel} fields={fields} area={area} dirty={dirty} checkpoint={checkpoint} complete={completeCopy} />}

          {onCorrected && <button type="button" disabled={busy || awaitingRefresh} onClick={cancelEdit}>キャンセル</button>}
          <ProofToggle disabled={busy || awaitingRefresh} preview={preview} onToggle={()=>{
            if (preview) returnToEdit();
            else { previewReturn.capture(); setPreview(true); }
          }} />
          {!onCorrected && <button type="button" className="admin-primary" disabled={busy} onClick={save}>{busy ? '保存中...' : '保存'}</button>}
          {!onCorrected && <button type="button" disabled={busy} onClick={cancelEdit}>キャンセル</button>}
          {onCorrected && editNovel && editingId && <SafeCorrection checkpoint={(op,password) => checkpoint.current?.(op,password) ?? Promise.resolve(false)} key={JSON.stringify([editingId,recoveryGeneration])} owner={owner} busy={busy}
              lock={() => {
                if (running.current) return false;
                running.current = true; setBusy(true); return true;
              }}
              unlock={() => { running.current = false; setBusy(false); }} novel={editNovel} patch={{
              title: fields.title, body: fields.body, author: fields.author, xHandle: fields.xHandle, xUrl: fields.xUrl,
              description: fields.description || '', authorMessage: fields.authorMessage || '',
            }} onDone={async () => {
              if (latest.current.fields === fields && latest.current.editNovel === editNovel) completeCopy.current?.();
              setAwaitingRefresh(true);
              if (!await onCorrected(editingId)) return false;
              if (latest.current.fields !== fields || latest.current.editNovel !== editNovel) {
                setError('更新後の入力を保持しました。最新の原稿と照合してください。');
                return true;
              }
              resetEdit(); showRowNotice(editingId, '記事を更新しました');
              return true;
            }} />}
        </div>
      </div>
    <fieldset className="admin-edit-fields" disabled={busy || awaitingRefresh} aria-label="投稿の編集">
      {(!preview || !onCorrected) && <>
      <label>タイトル<input {...manuscriptInput} ref={titleInput} type="text" value={fields.title} onChange={e => setFields({ ...fields, title: e.target.value })} /></label>
      <label>{onCorrected ? '作者名' : '名前'}<input {...manuscriptInput} type="text" value={fields.author} onChange={e => setFields({ ...fields, author: e.target.value })} /></label>
      {onCorrected && <ProfileInputs value={fields} change={p=>setFields({...fields,...p})}/>}
      <details open={!onCorrected} className="draft-meta"><summary>副題・作者メッセージ{(fields.description||fields.authorMessage)?'（設定あり）':''}</summary>
      <label>副題<input {...manuscriptInput} type="text" maxLength={MAX_DESCRIPTION} value={fields.description || ''} onChange={e => setFields({ ...fields, description: e.target.value })} /></label>
      <label>作者からのメッセージ<textarea {...manuscriptInput} maxLength={MAX_AUTHOR_MESSAGE} value={fields.authorMessage || ''} onChange={e => setFields({ ...fields, authorMessage: e.target.value })} /></label>
      </details></>}
      {preview && onCorrected ? <ArticleProof layout={layout} title={fields.title} description={fields.description}
        content={fields.body} indentMode="author" authorIndentMode={editNovel?.authorIndentMode}
        previewPosition={previewReturn.previewPosition} footnoteMode={footnoteMode}
        onPreviewEdit={directEdit && !busy && !awaitingRefresh ? returnToEdit : undefined}
        onEditNote={busy || awaitingRefresh ? undefined : target => { setPreview(false); apply(editPreviewNote(fields.body, target)); }}>
          <JournalPdfButton manuscript={fields} />
          <AuthorInfo value={fields} preview />
        </ArticleProof>
        : preview ? <FootnoteRenderer content={fields.body} preview indentMode="author" authorIndentMode={novels.find(n => n.id === editingId)?.authorIndentMode} formatBody={formatReaderBody}
        previewPosition={previewReturn.previewPosition}
        onPreviewEdit={directEdit ? returnToEdit : undefined}
        footnoteMode={footnoteMode} onEditNote={target => { setPreview(false); apply(editPreviewNote(fields.body, target)); }} />
        : <AnnotationTools area={area} apply={apply} hint={hint} setHint={setHint}>
          <ManuscriptEditor key={editingId} baseline={original.body} ref={editor} area={area} value={fields.body} apply={apply} setHint={setHint}>
            <textarea {...manuscriptInput} id="admin-edit-body" aria-label="本文" aria-describedby="annotation-hint" ref={area} value={fields.body}
              onChange={e => { setFields({ ...fields, body: e.target.value }); setHint(''); }} />
          </ManuscriptEditor>
        </AnnotationTools>}
      {!preview && <NearbyPreview area={area} pointer={previewReturn.pointer} disabled={busy} onPreview={() => { previewReturn.capture(); setPreview(true); }} />}
      {preview && <PreviewReturnButton footer disabled={busy} onReturn={() => returnToEdit()} />}
    </fieldset>
    {awaitingRefresh && !busy && <button type="button" onClick={cancelEdit}>更新済みの編集を閉じる</button>}

  </div>;
  const changePage = (next: number) => {
    if (busy || !canLeaveEdit()) return;
    resetEdit(); setMenuId(null); setPage(next);
    pendingFocus.current = 'admin-list-heading';
  };
  const adjacent = (n:Novel) => {
    const i = filtered.indexOf(n);
    const next = filtered[i+1] ?? filtered[i-1];
    return next ? rowControl(next.id,'menu') : 'admin-list-heading';
  };
  if (pending && !editingId) return null;
  return <section className="admin-dashboard">
    {editionWork && onCorrected && <EditionAdmin novel={editionWork} close={()=>{setEditionWork(undefined);requestAnimationFrame(()=>document.getElementById(rowControl(editionWork.id,'menu'))?.focus())}} refresh={()=>onCorrected(editionWork.id)}/>}
    <h1 id="admin-list-heading" tabIndex={-1}>作品管理</h1>
    {owner && !editingId && <OperationHistory owner={owner} novels={allRows} refresh={refreshIndex} blocked={busy || !!pending} />}
    {owner && onCorrected && complete && !editingId && !resume && !busy && <CorrectionCopies owner={owner} novels={novels}
      resume={(n,copy,password) => {
        resumed.current={id:n.id,password,copy};
        startEdit(n,true,true);
        setFields(copy.fields);
        previewReturn.restore(copy);
        setPreview(!!copy.preview);
        setRecoveryGeneration(v => v+1);
        requestAnimationFrame(() => {
          const el = area.current;
          if (!el || latest.current.editNovel?.id !== n.id) return;
          el.focus(); el.setSelectionRange(copy.start,copy.end); el.scrollTop = copy.scroll;
        });
      }} />}
    {resume && <section aria-label="未保存の編集">
      <p>このタブに未保存の編集があります。元の記事との競合は更新時に確認します。</p>
      <button disabled={busy || !complete} onClick={() => {
        const n = novels.find(row => row.id === resume.original.id);
        if (!n) { setError('元の記事を確認できません。入力は保持しています。'); return; }
        if (!canLeaveEdit()) return;
        startEdit(n, true, true); setPreview(false); setAwaitingRefresh(false);
        const b = resume.original;
        setEditNovel(b);
        setOriginal({ title:b.title, description:b.description || '', authorMessage:b.authorMessage || '', author:b.author, xHandle: b.xHandle, xUrl: b.xUrl, body:b.body });
        setFields(resume.fields); setRecoveryGeneration(v => v + 1);
        interrupted.delete(owner); setResume(undefined);
      }}>未保存の編集を再開</button>
      <button disabled={busy} onClick={() => {
        if (window.confirm('未保存の編集を破棄しますか？')) { interrupted.delete(owner); setResume(undefined); }
      }}>未保存の編集を破棄</button>
    </section>}
    <fieldset disabled={!!resume} style={{border:0, padding:0, margin:0, minWidth:0}}>
    {onCorrected && <CorrectionRecovery owner={owner} blocked={busy || awaitingRefresh} onOpen={async (id, snapshot) => {
      const summary = novels.find(item => item.id === id);
      const n = summary && await adminDetail(owner,summary);
      if (!n) return '対象記事を確認できません。';
      if (running.current || awaitingRefresh) return '別の処理が進行中です。';
      if (!canLeaveEdit()) return '現在の編集内容を保持しました。';
      setPreview(false); setHint('');
      if (editingId !== id) startEdit(n, true, true);
      else { setEditNovel({ ...n }); setOriginal({ title: n.title, body: n.body, author: n.author, xHandle: n.xHandle, xUrl: n.xUrl,
        description: n.description || '', authorMessage: n.authorMessage || '' }); }
      setRecoveryGeneration(v => v+1);
      setFields({ title: snapshot.title, body: snapshot.body, author: snapshot.author, xHandle: snapshot.xHandle, xUrl: snapshot.xUrl,
        description: snapshot.description, authorMessage: snapshot.authorMessage });
      requestAnimationFrame(() => titleInput.current?.focus());
      return null;
    }} />}
    <button type="button" aria-expanded={audit} disabled={busy} onClick={() => {
      if (audit) { setAudit(false); return; }
      setAudit(true); setAuditData(undefined);
      void run(async()=>{setAuditData({rows:novels,results:await auditIndex(owner,novels)});},()=>{});
    }}>全記事を点検</button>
    {audit && <section className="article-audit" aria-label="原稿の点検結果" id="audit-heading" tabIndex={-1}>
      {!audited ? <p role="status">全件の取得を確認できません。点検は未完了です。</p> : <>
        <p role="status">保存済み {novels.length}件を点検　正常 {novels.length - auditResults.length}件　
          エラー {auditResults.filter(n => n.errors).length}件　警告のみ {auditResults.filter(n => !n.errors).length}件</p>
        <div className="audit-filters">
          <select aria-label="公開状態" value={scope} onChange={e => setScope(e.target.value)}>
            <option value="">すべての状態</option>
            {['公開中','非表示','流星垓'].map(v => <option key={v}>{v}</option>)}
          </select>
          <select aria-label="指摘の種類" value={kind} onChange={e => setKind(e.target.value)}>
            <option value="">すべての指摘</option>
            {['エラー','脚注','傍注','書式','移行候補'].map(v => <option key={v}>{v}</option>)}
          </select>
          <span>{findings.length}件を表示</span>
        </div>
        <ul>{findings.map(({ novel: n, category, count, kinds, first }) =>
          <li key={n.id} id={rowControl(n.id, 'audit')}>
            <div><small>{visibility(n)}　{category}　{kinds.join('・')} {count}件</small>
              <strong>{n.title}</strong>{first}</div>
            <button type="button" disabled={busy} onClick={() => {
              requestEdit(n, true);
              requestAnimationFrame(() => {
                if (latest.current.editNovel?.id === n.id) editor.current?.firstIssue();
              });
            }}>{editingId === n.id ? '編集中の原稿へ' : '編集して確認'}</button>
          </li>)}</ul>
        <small>点検による変更はありません。暗号化下書きは対象外です。</small>
      </>}
    </section>}
    {onCorrected && editForm}
    {onCorrected && editingId && error && <p className="admin-error" role="alert">{error}</p>}
    <div hidden={!!(onCorrected && editingId)}>
    <label className="admin-search">作品名・投稿者を検索
      <input ref={search} type="search" autoComplete="off" value={query} placeholder="作品名・投稿者を検索"
        onChange={e => { const value = e.target.value; changeView(() => setQuery(value)); }} />
    </label>
    <details className="admin-settings"><summary>表示設定</summary><div>
      <label><input type="checkbox" checked={directEdit} onChange={e => setDirectEdit(e.target.checked)} /> プレビューのダブルクリックで編集</label>
      <b>脚注クリック動作</b>{' '}
      <label><input type="radio" name="footnoteMode" checked={footnoteMode === 'scroll'} onChange={() => onChangeFootnoteMode('scroll')} /> スクロール</label>{' '}
      <label><input type="radio" name="footnoteMode" checked={footnoteMode === 'tooltip'} onChange={() => onChangeFootnoteMode('tooltip')} /> ツールチップ</label>
    </div></details>
    <div className="admin-filter-tabs" aria-label="状態で絞り込み">
      {([['all', '全て', novels.length+manuscripts.length], ['published', '公開中', novels.filter(n=>!n.isRyuseigai && !hiddenSet.has(n.id)).length], ['hidden', '非表示', novels.filter(n=>hiddenSet.has(n.id)).length], ['archive','流星垓',novels.filter(n=>n.isRyuseigai).length]] as const).map(([key, label, count]) =>
        <button key={key} type="button" aria-pressed={filterTab === key} className={'admin-tab' + (filterTab === key ? ' admin-tab-active' : '')}
          onClick={() => { if (key !== filterTab) changeView(() => setFilterTab(key)); }}>{label} ({count})</button>)}
      {owner && <button type="button" className="admin-tab" aria-pressed={filterTab==='drafts'} onClick={()=>changeView(()=>setFilterTab('drafts'))}>下書き・原稿 ({privateRows?manuscripts.length:indexFailed?'!':'…'})</button>}
      {owner && <button className="admin-tab" type="button" aria-pressed={filterTab==='trash'} onClick={()=>changeView(()=>setFilterTab('trash'))}>ゴミ箱 ({trash.length})</button>}
      {owner && !editingId && <button type="button" className="admin-tab" disabled={busy} onClick={()=>void run(async()=>{
        setReload(n=>n+1);if (!await refreshIndex()) throw Error('一覧を取得できません。');
      },()=>{setSelectedIds(new Set());setInspected(undefined);setAudit(false);})}>一覧を再取得</button>}
    </div>
    {inspected && <section><button onClick={()=>setInspected(undefined)}>閉じる</button><h2>{inspected.title}</h2><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{inspected.body}</pre></section>}
    <p className="admin-feedback" role="status">{notice}</p>
    {error && <p id="admin-operation-error" className="admin-error" role="alert" tabIndex={-1}>{error}</p>}
    {showPrivate && <section className="private-index" aria-label="自分の原稿">
      <header><strong>自分の原稿{privateRows?' · '+matches.length:''}</strong>
      <button type="button" disabled={busy} onClick={()=>onDraft('',query,[],filterTab==='drafts'?'drafts':'all')}>履歴・退避・ごみ箱</button></header>
      {indexFailed?<p role="alert">原稿を取得できません。<button onClick={()=>setReload(n=>n+1)}>再試行</button></p>:!privateRows?<DelayedNotice><p role="status">原稿を確認中…</p></DelayedNotice>:!matches.length?<p>{query?'該当する原稿がありません':'下書きはありません'}</p>:
        <div>{matches.map(row=><button key={row.id} id={'private-'+row.id} type="button" disabled={busy}
          onClick={()=>onDraft(row.damaged?'':row.id,query,privateRows,filterTab==='drafts'?'drafts':'all')}>
          <small>{row.damaged?'要確認':row.publishedId?'公開元原稿':'下書き'}</small><strong>{row.title||'無題'}</strong>
          <time>{new Date(row.updatedAt).toLocaleDateString('ja-JP')}</time><span aria-hidden="true">›</span>
        </button>)}</div>}
    </section>}
    {filterTab!=='drafts' && <div hidden={!!showPrivate && !filtered.length && matches.length>0}>
    <div style={filterTab==='trash'?{display:'none'}:undefined} className={'admin-selection' + (selectedIds.size ? ' has-selection' : '')}>
      <label><input ref={selectAll} type="checkbox" checked={allSelected} disabled={!visible.length || busy} onChange={toggleAll} /> このページを全選択</label>
      {selectedIds.size > 0 && <>
        <span className="admin-selection-count" role="status">{selectedIds.size} 件選択中</span>
        <button type="button" disabled={busy} onClick={() => bulk(true)}>非表示にする</button>
        <button type="button" disabled={busy} onClick={() => bulk(false)}>公開にする</button>
        <button type="button" disabled={busy} onClick={clearSelection}>選択解除</button>
      </>}
      {selectedIds.size === 0 && selectionNotice && <span className="admin-selection-count" role="status">{selectionNotice}</span>}
    </div>
    <p className="admin-result-count">{filtered.length ? ((currentPage - 1) * PAGE_SIZE + 1) + '〜' + Math.min(currentPage * PAGE_SIZE, filtered.length) + ' / ' + filtered.length + ' 件' : '0 件'}</p>
    <div className="admin-table-wrap"><table className="admin-table">
      <thead><tr><th>選択</th><th>タイトル</th><th>投稿日</th><th>状態</th><th>操作</th></tr></thead>
      <tbody>{visible.map(n => {
        const hidden = hiddenSet.has(n.id);
        if (n.trashedAt) return <tr key={n.id} className="admin-row-hidden">
          <td></td><td><b>{n.title}</b><div className="admin-meta">{n.isRyuseigai?'流星垓':'通常一覧'} · 感想 {n.commentCount}件 · {formatDate(n.trashedAt)}</div></td>
          <td></td><td>ゴミ箱</td><td className="admin-actions">
          <button type="button" style={{display:'inline-block'}} id={rowControl(n.id,'menu')} disabled={busy} onClick={()=>void run(async()=>setInspected(await adminDetail(owner,n)),()=>{})}>内容を確認</button>
          {onCorrected && <button type="button" disabled={busy} onClick={()=>setEditionWork(n)}>版の管理</button>}
          <button type="button" disabled={busy} onClick={()=>operate(n,'delete')}>復元</button></td></tr>;
        return <React.Fragment key={n.id}>
          <tr className={[
            hidden && 'admin-row-hidden',
            selectedIds.has(n.id) && 'admin-row-selected',
            editingId === n.id && 'admin-row-editing',
            rowNotice?.id === n.id && 'admin-row-result',
          ].filter(Boolean).join(' ')}>
            <td><input type="checkbox" aria-label={n.title + ' を選択'} checked={selectedIds.has(n.id)} onChange={() => toggleSelect(n.id)} /></td>
            <td><b>{n.title}</b><div className="admin-meta">{n.author} · 閲覧 {n.viewCount} · 感想 {owner ? n.commentCount : commentCounts.get(n.id) || 0}</div>
              {editingId === n.id && <span className="admin-row-badge">編集中</span>}
              {rowNotice?.id === n.id && <span className="admin-row-badge admin-result-badge" role="status">{rowNotice.text}</span>}
            </td>
            <td className="admin-date">{formatDate(n.date)}</td>
            <td><span className={hidden ? 'score-neg' : n.isRyuseigai ? 'ryuseigai-badge' : 'score-pos'}>{hidden ? '非表示' : n.isRyuseigai ? '流星垓' : '公開'}</span></td>
            <td className="admin-actions">
              <button className={onCorrected ? 'article-edit-link' : undefined} id={rowControl(n.id, 'edit')} type="button" aria-label={n.title + ' を編集'} disabled={busy} onClick={() => requestEdit(n)}>編集</button>
              <button id={rowControl(n.id, 'menu')} type="button" aria-label={n.title + ' の操作'} aria-expanded={menuId === n.id}
                disabled={busy} onClick={() => menuId === n.id ? closeMenu() : setMenuId(n.id)}>⋯</button>
              {menuId === n.id && <>
                <div className="admin-menu-backdrop" onClick={closeMenu} aria-hidden="true" />
                <div ref={menu} className="admin-menu" role="group" aria-label={n.title + ' の操作'}>
                  <strong className="admin-menu-title">{n.title}</strong>
                  {!onCorrected && <button type="button" className="admin-mobile-edit" onClick={() => requestEdit(n)}>編集</button>}
                  <button type="button" onClick={() => operate(n, 'hide')}>{hidden ? (owner ? '再公開する' : '表示する') : '非表示にする'}</button>
                  <button type="button" onClick={() => operate(n, 'ryuseigai')}>{n.isRyuseigai ? '流星垓から戻す' : '流星垓へ移動'}</button>
                  <button type="button" className="admin-danger" onClick={() => operate(n, 'delete')}>{owner ? 'ゴミ箱へ移動' : '削除'}</button>
                  {onCorrected && <button type="button" onClick={()=>{closeMenu();setEditionWork(n)}}>版の管理</button>}
                  <button type="button" onClick={closeMenu}>閉じる</button>
                </div>
              </>}
            </td>
          </tr>
          {!onCorrected && editingId === n.id && <tr className="admin-editor-row"><td colSpan={5}>{editForm}</td></tr>}
        </React.Fragment>;
      })}
      {!visible.length && <tr className="admin-empty"><td colSpan={5}>該当する作品がありません。{' '}
        {query && <button type="button" onClick={() => { changeView(() => setQuery('')); search.current?.focus(); }}>検索をクリア</button>}
        {filterTab !== 'all' && <button type="button" onClick={() => changeView(() => setFilterTab('all'))}>全ての状態を表示</button>}
      </td></tr>}
      </tbody></table></div>
    {pageCount > 1 && <nav className="admin-pagination" aria-label="作品一覧のページ">
      <button type="button" disabled={currentPage === 1 || busy} onClick={() => changePage(currentPage - 1)}>前へ</button>
      <span aria-current="page">{currentPage} / {pageCount} ページ</span>
      <button type="button" disabled={currentPage === pageCount || busy} onClick={() => changePage(currentPage + 1)}>次へ</button>
    </nav>}
    </div>}
    </div>
    </fieldset>
  </section>;
};

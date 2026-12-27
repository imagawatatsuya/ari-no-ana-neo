import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Comment, Novel } from '../types';
import { formatDate } from '../utils';
import { FootnoteMode, FootnoteRenderer } from './FootnoteRenderer';
import { auditArticle } from '../lib/articleAudit';
import { compatibleEdit, bodyLimit } from '../lib/compatibleEdit';
import { CorrectionCopies, CorrectionJournal } from './CorrectionJournal';
import { SafeCorrection, CorrectionRecovery } from './SafeCorrection';
import { AnnotationTools, editPreviewNote, type Revision } from './AnnotationTools';
import { ManuscriptEditor, type EditorHandle } from './ManuscriptEditor';
import { formatReaderBody } from '../services/jisageAdapter';
import { usePreviewReturn } from './usePreviewReturn';
import { NearbyPreview } from './NearbyPreview';
import { PreviewReturnButton } from './PreviewReturnButton';

type FilterTab = 'all' | 'published' | 'hidden';
type EditFields = Pick<Novel, 'title' | 'description' | 'authorMessage' | 'author' | 'body'>;
// Only in this tab's memory, never in web storage. Release on explicit discard.
type Interrupted = { original: Novel; fields: EditFields };
const interrupted = new Map<string, Interrupted>();
const PAGE_SIZE = 25;
const MAX_DESCRIPTION = 500;
const MAX_AUTHOR_MESSAGE = 500;
const rowControl = (id: string, control: string) => 'admin-' + control + '-' + encodeURIComponent(id);

interface AdminDashboardProps {
  onCorrected?: (id: string) => Promise<boolean>;
  owner: string;
  complete: boolean;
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
  onCorrected, owner, complete, leaveGuard,
  novels, comments, hiddenNovelIds, onEditNovel, onDeleteNovel, onToggleHideNovel,
  onBulkToggleHide, onToggleRyuseigai, footnoteMode, onChangeFootnoteMode,
}) => {
  const [resume, setResume] = useState(() => owner ? interrupted.get(owner) : undefined);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [audit, setAudit] = useState(false);
  const [scope, setScope] = useState('');
  const [kind, setKind] = useState('');
  const auditResults = useMemo(() => audit && complete
    ? novels.map(n => ({ novel: n, ...auditArticle(n.body) })).filter(n => n.count)
    : [], [audit, novels, complete]);
  const [fields, setFields] = useState<EditFields>({ title: '', author: '', body: '' });
  const [original, setOriginal] = useState<EditFields>(fields);
  const [editNovel, setEditNovel] = useState<Novel | null>(null);
  const [recoveryGeneration, setRecoveryGeneration] = useState(0);
  const [awaitingRefresh, setAwaitingRefresh] = useState(false);
  const [busy, setBusy] = useState(false);
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [rowNotice, setRowNotice] = useState<{ id: string; text: string } | null>(null);
  const [selectionNotice, setSelectionNotice] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(false);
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
  const visibility = (n: Novel) => n.isRyuseigai ? '流星垓' : hiddenSet.has(n.id) ? '非表示' : '公開中';
  const findings = auditResults.filter(n => (!scope || visibility(n.novel) === scope)
    && (!kind || (kind === 'エラー' ? n.errors > 0 : kind === '移行候補' ? n.category.startsWith('B') : n.kinds.some(k => k === kind))));
  const commentCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const comment of comments) counts.set(comment.novelId, (counts.get(comment.novelId) || 0) + 1);
    return counts;
  }, [comments]);
  const filtered = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    return novels.filter(n => (n.title + ' ' + n.author).toLocaleLowerCase().includes(term)
      && (filterTab === 'all' || (filterTab === 'hidden') === hiddenSet.has(n.id)));
  }, [novels, query, filterTab, hiddenSet]);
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
    pendingFocus.current = editControl(id);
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
    resetEdit(); setMenuId(null); setSelectedIds(new Set()); setRowNotice(null); setSelectionNotice(''); setPage(1); change();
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
    const value = { title: n.title, description: n.description || '', authorMessage: n.authorMessage || '', author: n.author, body: n.body };
    setAwaitingRefresh(false); setEditNovel({ ...n });
    setMenuId(null); setFields(value); setOriginal(value); setError(''); setNotice(''); setRowNotice(null);
    setEditingId(n.id);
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
    if (action === 'delete' && !window.confirm('この投稿を削除します。関連コメントも削除されます。よろしいですか？')) { closeMenu(); return; }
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
      setNotice(action === 'delete' ? '投稿を削除しました。' : '状態を更新しました。');
    }, action === 'delete' || (action === 'hide' && filterTab !== 'all') ? 'admin-list-heading' : rowControl(n.id, 'menu'));
  };
  const editForm = editingId && <div className="admin-edit-box">
    <h2>投稿を編集</h2>
    {bodyLimit(original.body) > 100000 && <p>長文の既存記事です。元の長さ（{bodyLimit(original.body)}文字）まで保存できます。</p>}
    {audit && <small>既存の指摘を残して誤字を直せます。注釈の対象語・順序・説明欄を変える場合は対応を確認してください。</small>}
    {audit && <button type="button" onClick={() => {
      const target = document.getElementById(rowControl(editingId, 'audit'))?.querySelector('button') ?? document.getElementById('audit-heading');
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'center' });
    }}>点検結果に戻る</button>}
    <fieldset className="admin-edit-fields" disabled={busy || awaitingRefresh} aria-label="投稿の編集">
      <div ref={editActions} className={'admin-edit-actions' + (actionsFloating ? ' is-floating' : '')}>
        <div className="admin-edit-buttons">
          {owner && editNovel && onCorrected && <CorrectionJournal key={JSON.stringify([editingId,recoveryGeneration])}
            resumed={resumed} preview={preview} marginIndex={previewReturn.previewPosition?.marginIndex} owner={owner} novel={editNovel} fields={fields} area={area} dirty={dirty} checkpoint={checkpoint} complete={completeCopy} />}

          <button type="button" disabled={busy} onClick={() => {
            if (preview) returnToEdit();
            else { previewReturn.capture(); setPreview(true); }
          }}>{preview ? '← 編集に戻る' : 'プレビュー'}</button>
          {!onCorrected && <button type="button" className="admin-primary" disabled={busy} onClick={save}>{busy ? '保存中...' : '保存'}</button>}
          <button type="button" disabled={busy} onClick={cancelEdit}>キャンセル</button>
        </div>
      </div>
      <label>タイトル<input ref={titleInput} type="text" value={fields.title} onChange={e => setFields({ ...fields, title: e.target.value })} /></label>
      <label>副題<input type="text" maxLength={MAX_DESCRIPTION} value={fields.description || ''} onChange={e => setFields({ ...fields, description: e.target.value })} /></label>
      <label>作者からのメッセージ<textarea maxLength={MAX_AUTHOR_MESSAGE} value={fields.authorMessage || ''} onChange={e => setFields({ ...fields, authorMessage: e.target.value })} /></label>
      <label>名前<input type="text" value={fields.author} onChange={e => setFields({ ...fields, author: e.target.value })} /></label>
      {preview ? <FootnoteRenderer content={fields.body} preview indentMode="author" authorIndentMode={novels.find(n => n.id === editingId)?.authorIndentMode} formatBody={formatReaderBody}
        previewPosition={previewReturn.previewPosition}
        onPreviewEdit={directEdit ? returnToEdit : undefined}
        footnoteMode={footnoteMode} onEditNote={target => { setPreview(false); apply(editPreviewNote(fields.body, target)); }} />
        : <AnnotationTools area={area} apply={apply} hint={hint} setHint={setHint}>
          <ManuscriptEditor key={editingId} baseline={original.body} ref={editor} area={area} value={fields.body} apply={apply} setHint={setHint}>
            <textarea id="admin-edit-body" aria-label="本文" ref={area} value={fields.body}
              onChange={e => { setFields({ ...fields, body: e.target.value }); setHint(''); }} />
          </ManuscriptEditor>
        </AnnotationTools>}
      {!preview && <NearbyPreview area={area} disabled={busy} onPreview={() => { previewReturn.capture(); setPreview(true); }} />}
      {preview && <PreviewReturnButton footer disabled={busy} onReturn={() => returnToEdit()} />}
    </fieldset>
    {awaitingRefresh && !busy && <button type="button" onClick={cancelEdit}>反映済みの編集を閉じる</button>}
    {onCorrected && editNovel && editingId && (() => {
      return <SafeCorrection checkpoint={(op,password) => checkpoint.current?.(op,password) ?? Promise.resolve(false)} key={JSON.stringify([editingId,recoveryGeneration])} owner={owner} busy={busy}
        lock={() => {
          if (running.current) return false;
          running.current = true; setBusy(true); return true;
        }}
        unlock={() => { running.current = false; setBusy(false); }} novel={editNovel} patch={{
        title: fields.title, body: fields.body, author: fields.author,
        description: fields.description || '', authorMessage: fields.authorMessage || '',
      }} onDone={async () => {
        if (latest.current.fields === fields && latest.current.editNovel === editNovel) completeCopy.current?.();
        setAwaitingRefresh(true);
        if (!await onCorrected(editingId)) return false;
        if (latest.current.fields !== fields || latest.current.editNovel !== editNovel) {
          setError('反映後の入力を保持しました。最新の原稿と照合してください。');
          return true;
        }
        resetEdit(); showRowNotice(editingId, '変更を反映しました');
        return true;
      }} />;
    })()}
  </div>;
  const changePage = (next: number) => {
    if (busy || !canLeaveEdit()) return;
    resetEdit(); setMenuId(null); setPage(next);
    pendingFocus.current = 'admin-list-heading';
  };
  return <section className="admin-dashboard">
    <h1 id="admin-list-heading" tabIndex={-1}>作品管理</h1>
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
    {resume && <section aria-label="未保存の校正">
      <p>このタブに未保存の校正があります。元の記事との競合は反映時に確認します。</p>
      <button disabled={busy || !complete} onClick={() => {
        const n = novels.find(row => row.id === resume.original.id);
        if (!n) { setError('元の記事を確認できません。入力は保持しています。'); return; }
        if (!canLeaveEdit()) return;
        startEdit(n, true, true); setPreview(false); setAwaitingRefresh(false);
        const b = resume.original;
        setEditNovel(b);
        setOriginal({ title:b.title, description:b.description || '', authorMessage:b.authorMessage || '', author:b.author, body:b.body });
        setFields(resume.fields); setRecoveryGeneration(v => v + 1);
        interrupted.delete(owner); setResume(undefined);
      }}>未保存の校正を再開</button>
      <button disabled={busy} onClick={() => {
        if (window.confirm('未保存の校正を破棄しますか？')) { interrupted.delete(owner); setResume(undefined); }
      }}>未保存の校正を破棄</button>
    </section>}
    <fieldset disabled={!!resume} style={{border:0, padding:0, margin:0, minWidth:0}}>
    {onCorrected && <CorrectionRecovery blocked={busy || awaitingRefresh} onOpen={(id, snapshot) => {
      const n = novels.find(item => item.id === id);
      if (!n) return '対象記事を確認できません。';
      if (running.current || awaitingRefresh) return '別の処理が進行中です。';
      if (!canLeaveEdit()) return '現在の編集内容を保持しました。';
      setPreview(false); setHint('');
      if (editingId !== id) startEdit(n, true, true);
      else { setEditNovel({ ...n }); setOriginal({ title: n.title, body: n.body, author: n.author,
        description: n.description || '', authorMessage: n.authorMessage || '' }); }
      setRecoveryGeneration(v => v+1);
      setFields({ title: snapshot.title, body: snapshot.body, author: snapshot.author,
        description: snapshot.description, authorMessage: snapshot.authorMessage });
      requestAnimationFrame(() => titleInput.current?.focus());
      return null;
    }} />}
    <button type="button" aria-expanded={audit} disabled={busy} onClick={() => setAudit(!audit)}>全記事を点検</button>
    {audit && <section className="article-audit" aria-label="原稿の点検結果" id="audit-heading" tabIndex={-1}>
      {!complete ? <p role="status">全件の取得を確認できません。点検は未完了です。</p> : <>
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
              startEdit(n, true);
              requestAnimationFrame(() => {
                if (latest.current.editNovel?.id === n.id) editor.current?.firstIssue();
              });
            }}>{editingId === n.id ? '編集中の原稿へ' : '編集して確認'}</button>
          </li>)}</ul>
        <small>点検による変更はありません。暗号化下書きは対象外です。</small>
      </>}
    </section>}
    <label className="admin-search">作品名・投稿者を検索
      <input ref={search} type="search" value={query} placeholder="作品名・投稿者を検索"
        onChange={e => { const value = e.target.value; changeView(() => setQuery(value)); }} />
    </label>
    <details className="admin-settings"><summary>表示設定</summary><div>
      <label><input type="checkbox" checked={directEdit} onChange={e => setDirectEdit(e.target.checked)} /> プレビューのダブルクリックで編集</label>
      <b>脚注クリック動作</b>{' '}
      <label><input type="radio" name="footnoteMode" checked={footnoteMode === 'scroll'} onChange={() => onChangeFootnoteMode('scroll')} /> スクロール</label>{' '}
      <label><input type="radio" name="footnoteMode" checked={footnoteMode === 'tooltip'} onChange={() => onChangeFootnoteMode('tooltip')} /> ツールチップ</label>
    </div></details>
    <div className="admin-filter-tabs" aria-label="状態で絞り込み">
      {([['all', '全て', novels.length], ['published', '公開中', novels.length - hiddenSet.size], ['hidden', '非表示', hiddenSet.size]] as const).map(([key, label, count]) =>
        <button key={key} type="button" aria-pressed={filterTab === key} className={'admin-tab' + (filterTab === key ? ' admin-tab-active' : '')}
          onClick={() => { if (key !== filterTab) changeView(() => setFilterTab(key)); }}>{label} ({count})</button>)}
    </div>
    <p className="admin-feedback" role="status">{notice}</p>
    {error && <p id="admin-operation-error" className="admin-error" role="alert" tabIndex={-1}>{error}</p>}
    <div className={'admin-selection' + (selectedIds.size ? ' has-selection' : '')}>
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
        return <React.Fragment key={n.id}>
          <tr className={[
            hidden && 'admin-row-hidden',
            selectedIds.has(n.id) && 'admin-row-selected',
            editingId === n.id && 'admin-row-editing',
            rowNotice?.id === n.id && 'admin-row-result',
          ].filter(Boolean).join(' ')}>
            <td><input type="checkbox" aria-label={n.title + ' を選択'} checked={selectedIds.has(n.id)} onChange={() => toggleSelect(n.id)} /></td>
            <td><b>{n.title}</b><div className="admin-meta">{n.author} · 閲覧 {n.viewCount} · 感想 {commentCounts.get(n.id) || 0}</div>
              {editingId === n.id && <span className="admin-row-badge">編集中</span>}
              {rowNotice?.id === n.id && <span className="admin-row-badge admin-result-badge" role="status">{rowNotice.text}</span>}
            </td>
            <td className="admin-date">{formatDate(n.date)}</td>
            <td><span className={hidden ? 'score-neg' : n.isRyuseigai ? 'ryuseigai-badge' : 'score-pos'}>{hidden ? '非表示' : n.isRyuseigai ? '流星垓' : '公開'}</span></td>
            <td className="admin-actions">
              <button id={rowControl(n.id, 'edit')} type="button" aria-label={n.title + ' を編集'} disabled={busy} onClick={() => startEdit(n)}>編集</button>
              <button id={rowControl(n.id, 'menu')} type="button" aria-label={n.title + ' の操作'} aria-expanded={menuId === n.id}
                disabled={busy} onClick={() => menuId === n.id ? closeMenu() : setMenuId(n.id)}>⋯</button>
              {menuId === n.id && <>
                <div className="admin-menu-backdrop" onClick={closeMenu} aria-hidden="true" />
                <div ref={menu} className="admin-menu" role="group" aria-label={n.title + ' の操作'}>
                  <strong className="admin-menu-title">{n.title}</strong>
                  <button type="button" className="admin-mobile-edit" onClick={() => startEdit(n)}>編集</button>
                  <button type="button" onClick={() => operate(n, 'hide')}>{hidden ? '表示する' : '非表示にする'}</button>
                  <button type="button" onClick={() => operate(n, 'ryuseigai')}>{n.isRyuseigai ? '流星垓から戻す' : '流星垓へ移動'}</button>
                  <button type="button" className="admin-danger" onClick={() => operate(n, 'delete')}>削除</button>
                  <button type="button" onClick={closeMenu}>閉じる</button>
                </div>
              </>}
            </td>
          </tr>
          {editingId === n.id && <tr className="admin-editor-row"><td colSpan={5}>{editForm}</td></tr>}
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
    </fieldset>
  </section>;
};

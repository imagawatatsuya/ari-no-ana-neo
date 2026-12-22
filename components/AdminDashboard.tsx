import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Comment, Novel } from '../types';
import { formatDate } from '../utils';
import { FootnoteMode } from './FootnoteRenderer';

type FilterTab = 'all' | 'published' | 'hidden';
const MAX_DESCRIPTION = 500;
const MAX_AUTHOR_MESSAGE = 500;

interface AdminDashboardProps {
  novels: Novel[];
  comments: Comment[];
  hiddenNovelIds: string[];
  onEditNovel: (id: string, patch: Pick<Novel, 'title' | 'description' | 'authorMessage' | 'author' | 'body'>) => Promise<void>;
  onDeleteNovel: (id: string) => Promise<void>;
  onToggleHideNovel: (id: string, nextHidden: boolean) => Promise<void>;
  onBulkToggleHide: (ids: string[], nextHidden: boolean) => Promise<void>;
  onToggleRyuseigai: (id: string, nextRyuseigai: boolean) => Promise<void>;
  onResetSeedData: () => void;
  footnoteMode: FootnoteMode;
  onChangeFootnoteMode: (mode: FootnoteMode) => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  novels,
  comments,
  hiddenNovelIds,
  onEditNovel,
  onDeleteNovel,
  onToggleHideNovel,
  onBulkToggleHide,
  onToggleRyuseigai,
  footnoteMode,
  onChangeFootnoteMode,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [authorMessage, setAuthorMessage] = useState('');
  const [author, setAuthor] = useState('');
  const [body, setBody] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [menuId, setMenuId] = useState<string | null>(null);
  const editHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (editingId) editHeading.current?.focus();
  }, [editingId]);
  useEffect(() => {
    if (!menuId) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as Element).closest('.admin-actions')) setMenuId(null);
    };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuId(null); };
    document.addEventListener('click', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('click', close); document.removeEventListener('keydown', escape); };
  }, [menuId]);

  const hiddenSet = useMemo(() => new Set(hiddenNovelIds), [hiddenNovelIds]);

  const filteredNovels = useMemo(() => {
    const matching = novels.filter(n => (n.title + ' ' + n.author).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
    switch (filterTab) {
      case 'published':
        return matching.filter((n) => !hiddenSet.has(n.id));
      case 'hidden':
        return matching.filter((n) => hiddenSet.has(n.id));
      default:
        return matching;
    }
  }, [novels, hiddenSet, filterTab, query]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === filteredNovels.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredNovels.map((n) => n.id)));
    }
  };

  const handleBulkHide = async () => {
    if (selectedIds.size === 0) return;
    if (!window.confirm(`選択した ${selectedIds.size} 件を非表示にします。よろしいですか？`)) return;
    await onBulkToggleHide([...selectedIds], true);
    setSelectedIds(new Set());
  };

  const handleBulkShow = async () => {
    if (selectedIds.size === 0) return;
    if (!window.confirm(`選択した ${selectedIds.size} 件を公開にします。よろしいですか？`)) return;
    await onBulkToggleHide([...selectedIds], false);
    setSelectedIds(new Set());
  };

  const startEdit = (novel: Novel) => {
    setEditingId(novel.id);
    setTitle(novel.title);
    setDescription(novel.description || '');
    setAuthorMessage(novel.authorMessage || '');
    setAuthor(novel.author);
    setBody(novel.body);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setTitle('');
    setDescription('');
    setAuthorMessage('');
    setAuthor('');
    setBody('');
  };

  const handleSave = async () => {
    if (!editingId) return;
    if (!title.trim() || !body.trim()) {
      alert('タイトルと本文は必須です。');
      return;
    }

    setIsSaving(true);
    try {
      await onEditNovel(editingId, {
        title: title.trim(),
        description: description.trim() || undefined,
        authorMessage: authorMessage.trim() || undefined,
        author: author.trim() || '名無し',
        body,
      });
      cancelEdit();
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('この投稿を削除します。関連コメントも削除されます。よろしいですか？')) return;
    await onDeleteNovel(id);
    if (editingId === id) cancelEdit();
  };

  const handleToggleHide = async (id: string, nextHidden: boolean) => {
    await onToggleHideNovel(id, nextHidden);
  };

  return (
    <section className="admin-dashboard">
      <h1>作品管理</h1>
      <label className="admin-search">作品名・投稿者を検索
        <input type="search" value={query} placeholder="作品名・投稿者を検索" onChange={e => { setQuery(e.target.value); setSelectedIds(new Set()); }} />
      </label>
      <details className="admin-settings"><summary>表示設定</summary>
      <div>
        <b>脚注クリック動作:</b>{' '}
        <label style={{ marginRight: 12 }}>
          <input type="radio" name="footnoteMode" checked={footnoteMode === 'scroll'} onChange={() => onChangeFootnoteMode('scroll')} /> スクロール
        </label>
        <label>
          <input type="radio" name="footnoteMode" checked={footnoteMode === 'tooltip'} onChange={() => onChangeFootnoteMode('tooltip')} /> ツールチップ
        </label>
      </div></details>

      {/* フィルタタブ */}
      <div className="admin-filter-tabs">
        <button type="button" className={`admin-tab${filterTab === 'all' ? ' admin-tab-active' : ''}`} onClick={() => { setFilterTab('all'); setSelectedIds(new Set()); }}>
          全て ({novels.length})
        </button>
        <button type="button" className={`admin-tab${filterTab === 'published' ? ' admin-tab-active' : ''}`} onClick={() => { setFilterTab('published'); setSelectedIds(new Set()); }}>
          公開中 ({novels.length - hiddenSet.size})
        </button>
        <button type="button" className={`admin-tab${filterTab === 'hidden' ? ' admin-tab-active' : ''}`} onClick={() => { setFilterTab('hidden'); setSelectedIds(new Set()); }}>
          非表示 ({hiddenSet.size})
        </button>
      </div>

      {/* 一括操作バー */}
      {selectedIds.size > 0 && (
        <div className="admin-bulk-bar">
          <span>{selectedIds.size} 件選択中</span>
          <button type="button" className="classic-button" onClick={handleBulkHide}>非表示にする</button>
          <button type="button" className="classic-button" onClick={handleBulkShow}>公開にする</button>
          <button type="button" className="classic-button" onClick={() => setSelectedIds(new Set())}>選択解除</button>
        </div>
      )}

      <div className="admin-table-wrap"><table className="admin-table">
        <thead>
          <tr>
            <th style={{ width: 32 }}>
              <input type="checkbox" checked={filteredNovels.length > 0 && selectedIds.size === filteredNovels.length} onChange={toggleSelectAll} title="全選択" />
            </th>
            <th>タイトル</th>
            <th>投稿日</th>
            <th>状態</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {filteredNovels.map((novel) => {
            const hidden = hiddenSet.has(novel.id);
            const commentCount = comments.filter((c) => c.novelId === novel.id).length;
            return (
              <tr key={novel.id} className={hidden ? 'admin-row-hidden' : undefined}>
                <td style={{ textAlign: 'center' }}>
                  <input type="checkbox" checked={selectedIds.has(novel.id)} onChange={() => toggleSelect(novel.id)} />
                </td>
                <td>
                  <b>{novel.title}</b>
                  <div className="admin-meta">{novel.author} · 閲覧 {novel.viewCount} · 感想 {commentCount}</div>
                </td>
                <td className="admin-date">{formatDate(novel.date)}</td>
                <td style={{ textAlign: 'center' }}>
                  <span className={hidden ? 'score-neg' : novel.isRyuseigai ? 'ryuseigai-badge' : 'score-pos'}>{hidden ? '非表示' : novel.isRyuseigai ? '流星垓' : '公開'}</span>
                </td>
                <td className="admin-actions">
                  <button type="button" onClick={() => { setMenuId(null); startEdit(novel); }}>編集</button>
                  <button type="button" aria-label={novel.title + ' の操作'} aria-expanded={menuId === novel.id} onClick={() => setMenuId(menuId === novel.id ? null : novel.id)}>⋯</button>
                  {menuId === novel.id && <div className="admin-menu">
                    <strong className="admin-menu-title">{novel.title}</strong>
                    <button className="admin-mobile-edit" onClick={() => { setMenuId(null); startEdit(novel); }}>編集</button>
                    <button onClick={() => { setMenuId(null); void handleToggleHide(novel.id, !hidden); }}>{hidden ? '表示する' : '非表示にする'}</button>
                    <button onClick={() => { setMenuId(null); void onToggleRyuseigai(novel.id, !novel.isRyuseigai); }}>{novel.isRyuseigai ? '流星垓から戻す' : '流星垓へ移動'}</button>
                    <button className="admin-danger" onClick={() => { setMenuId(null); void handleDelete(novel.id); }}>削除</button>
                    <button onClick={() => setMenuId(null)}>閉じる</button>
                  </div>}
                </td>
              </tr>
            );
          })}
          {filteredNovels.length === 0 && (
            <tr>
              <td colSpan={5}>該当する作品がありません。</td>
            </tr>
          )}
        </tbody>
      </table></div>

      {editingId && (
        <div className="admin-edit-box">
          <h2 ref={editHeading} tabIndex={-1}>投稿を編集</h2>
          <table className="form-table">
            <tbody>
              <tr>
                <td className="form-label">タイトル</td>
                <td><input type="text" value={title} onChange={(e) => setTitle(e.target.value)} style={{ width: '100%' }} /></td>
              </tr>
              <tr>
                <td className="form-label">副題</td>
                <td><input type="text" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={MAX_DESCRIPTION} style={{ width: '100%' }} /></td>
              </tr>
              <tr>
                <td className="form-label">作者からのメッセージ</td>
                <td><textarea value={authorMessage} onChange={(e) => setAuthorMessage(e.target.value)} maxLength={MAX_AUTHOR_MESSAGE} style={{ minHeight: 90 }} /></td>
              </tr>
              <tr>
                <td className="form-label">名前</td>
                <td><input type="text" value={author} onChange={(e) => setAuthor(e.target.value)} style={{ width: 300, maxWidth: '100%' }} /></td>
              </tr>
              <tr>
                <td className="form-label">本文</td>
                <td><textarea value={body} onChange={(e) => setBody(e.target.value)} style={{ minHeight: 200 }} /></td>
              </tr>
              <tr>
                <td />
                <td>
                  <button type="button" className="classic-button" onClick={handleSave} disabled={isSaving}>{isSaving ? '保存中...' : '保存'}</button>{' '}
                  <button type="button" className="classic-button" onClick={cancelEdit} disabled={isSaving}>キャンセル</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

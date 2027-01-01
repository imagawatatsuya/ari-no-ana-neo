import React, { useMemo } from 'react';
import { DelayedNotice } from './DelayedNotice';
import { NovelListState } from '../types';
import { formatDate } from '../utils';
import { navigate } from '../router';

let returnId: string | undefined;
const openNovel = (id: string) => {
  returnId = id;
  navigate(`/ryuseigai/read/${id}`);
};

const handleEntryKeyDown = (id: string, e: React.KeyboardEvent) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    openNovel(id);
  }
};

interface RyuseigaiListProps {
  state: NovelListState;
  onPrefetch?: (id: string) => void;
}

/** Fisher-Yates シャッフル（アクセスごとにランダム順） */
const shuffle = <T,>(arr: T[]): T[] => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

export const RyuseigaiList: React.FC<RyuseigaiListProps> = ({ state, onPrefetch }) => {
  const novels = state.status === 'success' ? state.items : [];
  const shuffled = useMemo(() => shuffle(novels), [novels]);
  const stale = state.status === 'success' && state.stale;
  React.useLayoutEffect(() => {
    if (!returnId || state.status === 'loading') return;
    const id = returnId;
    returnId = undefined;
    if (document.activeElement === document.body) {
      const row = Array.from(document.querySelectorAll<HTMLElement>('[data-archive-work]'))
        .find(item => item.dataset.archiveWork === id);
      row?.focus();
    }
  }, [state]);

  if (state.status === 'loading') {
    return (
      <div className="ryuseigai-shell" data-route-pending="">
        <DelayedNotice><div className="ryuseigai-panel" style={{ padding: 18, textAlign: 'center' }} role="status">
          ……
        </div></DelayedNotice>
      </div>
    );
  }

  if (state.status === 'error') {
    return (
      <div className="ryuseigai-shell">
        <div className="ryuseigai-panel" style={{ padding: 18, textAlign: 'center' }} role="alert">
          流星垓の一覧を取得できませんでした。
        </div>
      </div>
    );
  }

  return (
    <div className="ryuseigai-shell">
      <div className="ryuseigai-panel">
        <div className="ryuseigai-header">
          <h1 className="ryuseigai-title" tabIndex={-1}>流 星 垓</h1>
          <div className="ryuseigai-epigraph">
            ここに捨てられたものは、まだ息をしている。<br />
            救済はない。ただ、在る。
          </div>
        </div>

        {stale && (
          <div className="list-cache-notice" role="status" aria-live="polite">
            前回取得した一覧を表示しています。最新情報を確認中です。
          </div>
        )}

        {state.status === 'empty' || shuffled.length === 0 ? (
          <div className="ryuseigai-empty">
            まだ何も捨てられていない。
          </div>
        ) : (
          <div className="ryuseigai-entries">
            {shuffled.map((novel) => (
              <div
                className="ryuseigai-entry"
                data-archive-work={novel.id}
                key={novel.id}
                role="link"
                tabIndex={0}
                aria-label={`${novel.title}を読む`}
                onClick={() => openNovel(novel.id)}
                onPointerEnter={() => onPrefetch?.(novel.id)}
                onFocus={() => onPrefetch?.(novel.id)}
                onKeyDown={(e) => handleEntryKeyDown(novel.id, e)}
              >
                <span className="ryuseigai-entry-link">{novel.title}</span>
                <div className="ryuseigai-entry-meta">
                  {novel.author} ／ {formatDate(novel.date)}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="ryuseigai-footer">
          出口はない。来た道を戻るしかない。
        </div>
      </div>
    </div>
  );
};

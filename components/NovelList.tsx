import React from 'react';
import { NovelListState } from '../types';
import { formatStarRatingFromAggregate, formatDate, isNewNovel } from '../utils';
import { navigate } from '../router';

const openNovel = (id: string) => navigate(`/read/${id}`);

const handleEntryKeyDown = (id: string, e: React.KeyboardEvent) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    openNovel(id);
  }
};

interface NovelListProps {
  state: NovelListState;
  onRetry?: () => void;
  onPrefetch?: (id: string) => void;
}

export const NovelList: React.FC<NovelListProps> = ({ state, onRetry, onPrefetch }) => {
  if (state.status === 'loading') {
    return (
      <div
        className="list-status-message"
        role="status"
        aria-live="polite"
        aria-busy="true"
      >
        作品一覧を読み込んでいます……
      </div>
    );
  }

  if (state.status === 'error') {
    return (
      <div className="list-status-message list-status-error" role="alert">
        <p>作品一覧を取得できませんでした。</p>
        <p>{state.message}</p>
        {state.cachedItems && state.cachedItems.length > 0 && (
          <p>前回取得した一覧を表示しています。</p>
        )}
        {onRetry && (
          <button type="button" className="classic-button" onClick={onRetry}>
            再読み込み
          </button>
        )}
      </div>
    );
  }

  const novels = state.status === 'success' ? state.items : [];
  const stale = state.status === 'success' && state.stale;

  return (
    <>
      {stale && (
        <div className="list-cache-notice" role="status" aria-live="polite">
          前回取得した一覧を表示しています。最新情報を確認中です。
        </div>
      )}
      <table className="classic-table">
        <colgroup>
          <col className="col-title" />
          <col className="col-date" />
          <col className="col-comments" />
          <col className="col-point" />
        </colgroup>
        <thead>
          <tr>
            <th>Title</th>
            <th>投稿日</th>
            <th>感想</th>
            <th>ポイント</th>
          </tr>
        </thead>
        {state.status === 'empty' && (
          <tbody>
            <tr>
              <td colSpan={4} style={{ textAlign: 'center', padding: 18 }}>
                投稿がありません。
              </td>
            </tr>
          </tbody>
        )}
        {novels.map((novel) => {
          const { stars, score } = formatStarRatingFromAggregate(novel.voteSum, novel.voteCount);
          const starsOn = stars.replace(/☆/g, '');
          const starsOff = '★'.repeat(5 - starsOn.length);

          return (
            <tbody
              key={novel.id}
              className="entry-group"
              data-home-work-href={`/read/${encodeURIComponent(novel.id)}`}
              onClick={() => openNovel(novel.id)}
              onPointerEnter={() => onPrefetch?.(novel.id)}
              onFocus={() => onPrefetch?.(novel.id)}
              onKeyDown={(e) => handleEntryKeyDown(novel.id, e)}
              tabIndex={0}
              role="link"
              aria-label={`${novel.title}を読む`}
            >
              <tr className="entry-title-row">
                <td>
                  <span className="entry-title-link">{novel.title}</span>
                </td>
                <td className="entry-date">{formatDate(novel.date)}</td>
                <td className="entry-comments">{novel.commentCount}</td>
                <td className="entry-point">
                  <span className="stars-on" aria-hidden="true">{starsOn}</span>
                  <span className="stars-off" aria-hidden="true">{starsOff}</span>
                  <br />
                  <span className="point-score">{score}</span>
                </td>
              </tr>
              <tr className="entry-meta-row">
                <td colSpan={4}>
                  ［ {novel.commentCount} 件 ］ {novel.author}
                  {isNewNovel(novel.date) && <span className="entry-new-badge">NEW!</span>}
                </td>
              </tr>
            </tbody>
          );
        })}
      </table>
    </>
  );
};

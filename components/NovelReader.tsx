import { AuthorInfo } from './AuthorProfile';
import {useReaderEditions} from './Editions';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Novel, Comment, ReaderIndentMode } from '../types';
import { calculateScore, formatDate, isCountedVote, resolveAuthorName, getCooldownRemainSec, markCooldown, cooldownErrorText, LAST_COMMENT_KEY } from '../utils';
import { ArticleLayout } from './ArticleLayout';
import { JournalPdfButton } from './JournalPdfButton';
import { FootnoteMode, formatHeaderLength, FORMAT_HEADER, readerBodyContent } from './FootnoteRenderer';
import { findBookmarkFragment, normalizeFragmentText } from '../lib/fragmentBookmark';
import { formatReaderBody } from '../services/jisageAdapter';
import { BASE_PATH, navigate } from '../router';
import { useCommentPostFeedback } from '../features/comments/useCommentPostFeedback';
import { fragmentText } from '../lib/textFragmenter';
import { fragmentText as legacyFragmentText } from '../lib/textFragmenterV1';
import { bookmarkDigest, loadReaderBookmark, saveReaderBookmark } from '../services/readerBookmarks';

interface NovelReaderProps {
  novel: Novel;
  pendingComment?: React.MutableRefObject<{ edition?: number; text: string; name: string; vote: number | null } | null>;
  comments: Comment[];
  onComment: (comment: Comment) => Promise<boolean>;
  footnoteMode?: FootnoteMode;
  indentMode: ReaderIndentMode;
  onOpenReaderSettings: React.MouseEventHandler<HTMLButtonElement>;
}

type ReaderBookmarkState = {
  novelId: string;
  fragmentIndex: number | null;
};

type PendingBookmarkResume = {
  novelId: string;
  fragmentIndex: number;
};

const MAX_COMMENT_LENGTH = 500;

const voteLabel = (v: number): string => {
  switch (v) {
    case 2: return 'とても良い';
    case 1: return '良い';
    case 0: return '普通';
    case -1: return '良くない';
    case -2: return '最悪';
    default: return '';
  }
};

const badgeClass = (v: number): string => {
  if (v >= 1) return 'comment-badge comment-badge-positive';
  if (v <= -1) return 'comment-badge comment-badge-negative';
  return 'comment-badge comment-badge-neutral';
};

export const NovelReader: React.FC<NovelReaderProps> = React.memo(({
  novel,
  pendingComment,
  comments,
  onComment,
  footnoteMode,
  indentMode,
  onOpenReaderSettings,
}) => {
  const editions=useReaderEditions(novel);
  const toolbar = React.useRef<HTMLElement>(null);
  const resumeDock = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const bar = toolbar.current!;
    const root = document.documentElement;
    // The bar can wrap under text enlargement. Keep native focus, anchor
    // scrolling and bookmark jumps on the same visible reading surface.
    const measure = () => {
      if (bar.offsetHeight) root.style.setProperty('--reader-bar-height', bar.offsetHeight + 'px');
    };
    const edge = () => bar.toggleAttribute('data-scrolled', window.scrollY > 0);
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    measure();
    edge();
    window.addEventListener('scroll', edge, {passive:true});
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', edge);
      root.style.removeProperty('--reader-bar-height');
    };
  }, []);
  const [commentEdition,setCommentEdition] = useState(pendingComment?.current?.edition);
  const [commentText, setCommentText] = useState(pendingComment?.current?.text ?? '');
  const [commentName, setCommentName] = useState(pendingComment?.current?.name ?? '');
  const [vote, setVote] = useState<number | null>(pendingComment?.current?.vote ?? null);
  React.useLayoutEffect(() => {
    if (pendingComment) pendingComment.current = { edition:commentText?commentEdition:undefined, text: commentText, name: commentName, vote };
  }, [pendingComment, commentEdition, commentText, commentName, vote]);
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [bodyPresentation, setBodyPresentation] = useState<'continuous' | 'fragments'>('continuous');
  const [bookmarkState, setBookmarkState] = useState<ReaderBookmarkState>(() => ({
    novelId: novel.id,
    fragmentIndex: loadReaderBookmark(novel.id)?.fragmentIndex ?? null,
  }));
  const [pendingBookmarkResume, setPendingBookmarkResume] = useState<PendingBookmarkResume | null>(null);
  const [bookmarkFeedback,setBookmarkFeedback]=useState('');
  useEffect(()=>{
    if(!bookmarkFeedback)return;
    const timer=window.setTimeout(()=>setBookmarkFeedback(''),2200);
    return ()=>window.clearTimeout(timer);
  },[bookmarkFeedback]);
  const [bookmarkResumeMessage, setBookmarkResumeMessage] = useState('');
  const { highlightedId, successMessage, onPostSuccess } = useCommentPostFeedback(comments);

  useEffect(() => {
    setBookmarkState({
      novelId: novel.id,
      fragmentIndex: loadReaderBookmark(novel.id)?.fragmentIndex ?? null,
    });
    setPendingBookmarkResume(null);
    setBookmarkFeedback('');
    setBookmarkResumeMessage('');
  }, [novel.id]);

  const bookmarkIndex = !novel.isHidden && bookmarkState.novelId === novel.id ? bookmarkState.fragmentIndex : null;
  // Measure the actual mobile dock, including text enlargement and the safe area.
  // The document keeps its native scroll while anchors reserve the occupied edge.
  const hasBookmark = bookmarkIndex !== null;
  React.useLayoutEffect(() => {
    if (!hasBookmark || !resumeDock.current) return;
    const dock = resumeDock.current;
    const root = document.documentElement;
    const measure = () => {
      const height = getComputedStyle(dock).position === 'fixed' ? dock.offsetHeight : 0;
      root.style.setProperty('--reader-resume-height', height + 'px');
    };
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    window.addEventListener('resize', measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      root.style.removeProperty('--reader-resume-height');
    };
  }, [hasBookmark]);

  const sequence = useMemo(() => {
    const body = readerBodyContent(novel.body, formatReaderBody, indentMode, novel.authorIndentMode);
    return formatHeaderLength(novel.body) ? FORMAT_HEADER + '\n' + body : body;
  },[novel.body,indentMode,novel.authorIndentMode]);
  const fingerprint = useCallback(()=>bookmarkDigest('ari-fragments-v1\n'+sequence),[sequence]);
  const ticket = React.useRef(0);
  React.useLayoutEffect(()=>()=>{ ticket.current++; },[novel.id,sequence,novel.isHidden]);
  const handleBookmarkToggle = useCallback(async (fragmentIndex: number) => {
    const next = bookmarkIndex === fragmentIndex ? null : fragmentIndex;
    const token = ++ticket.current;
    const digest = next ? await fingerprint().catch(()=>undefined) : undefined;
    if (ticket.current!==token) return;
    if ((next && !digest) || !saveReaderBookmark(novel.id,next,digest)) {
      setBookmarkResumeMessage('しおりを保存できません。端末の保存設定をご確認ください。'); return;
    }
    setBookmarkResumeMessage('');
    setBookmarkFeedback(next?'断片 '+next+' にしおりを付けました。':'しおりを外しました。');
    setBookmarkState({ novelId: novel.id, fragmentIndex: next });
  }, [bookmarkIndex, novel.id,fingerprint]);

  const handleBookmarkResume = useCallback(async (migrate=false) => {
    if (bookmarkIndex === null) return;
    const saved = loadReaderBookmark(novel.id);
    if (!saved || (migrate && saved.version!==2)) return;
    const token = ++ticket.current;
    const digest = await fingerprint().catch(()=>undefined);
    if (ticket.current!==token || loadReaderBookmark(novel.id)?.savedAt!==saved.savedAt) return;
    const old = saved.version ? undefined :
      legacyFragmentText(sequence).filter(p => p.type === 'fragment')[saved.fragmentIndex - 1];
    const excerpt = saved.excerpt ?? (old && normalizeFragmentText(old.text).slice(0,32));
    const pieces = fragmentText(sequence);
    const index = saved.version===3
      ? digest===saved.digest && saved.fragmentIndex<=pieces.filter(p=>p.type==='fragment').length ? saved.fragmentIndex : null
      : excerpt ? findBookmarkFragment(pieces,excerpt) : null;
    if (migrate && index===null) { setBookmarkResumeMessage('以前のしおりを特定できません。しおりを選び直してください。'); return; }
    if (index === null) {
      setBookmarkResumeMessage('しおりの位置を特定できません。本文が更新された可能性があります。本文から選び直してください。');
      setBodyPresentation('fragments');
      return;
    }
    setBookmarkState({ novelId: novel.id, fragmentIndex: index });
    if (digest && saved.version!==3) saveReaderBookmark(novel.id,index,digest);
    if (migrate) return;
    // Lay out the status before measuring the scroll destination.
    setBookmarkResumeMessage(`断片 ${index} から再開しました。`);
    setPendingBookmarkResume({
      novelId: novel.id,
      fragmentIndex: index,
    });
    setBodyPresentation('fragments');
  }, [bookmarkIndex, novel.id,sequence,fingerprint]);
  useEffect(()=>{ void handleBookmarkResume(true); },[handleBookmarkResume]);

  useEffect(() => {
    if (
      bodyPresentation !== 'fragments'
      || pendingBookmarkResume === null
      || pendingBookmarkResume.novelId !== novel.id
    ) {
      return;
    }

    const { fragmentIndex } = pendingBookmarkResume;
    const target = document.getElementById(`reader-fragment-${fragmentIndex}`);
    setPendingBookmarkResume(null);

    if (!target) {
      setBookmarkResumeMessage(
        `しおりの位置（断片 ${fragmentIndex}）が見つかりません。本文が更新された可能性があります。`,
      );
      return;
    }

    target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
    target.focus({ preventScroll: true });
  }, [bodyPresentation, novel.id, pendingBookmarkResume]);

  const { total, count } = useMemo(() => calculateScore(comments), [comments]);

  const voteBreakdown = useMemo(() => {
    const breakdown = { best: 0, good: 0, normal: 0, bad: 0, worst: 0 };
    for (const comment of comments) {
      if (comment.vote === 2) breakdown.best += 1;
      else if (comment.vote === 1) breakdown.good += 1;
      else if (comment.vote === 0) breakdown.normal += 1;
      else if (comment.vote === -1) breakdown.bad += 1;
      else if (comment.vote === -2) breakdown.worst += 1;
    }
    return breakdown;
  }, [comments]);

  const avg = count > 0 ? total / count : 0;
  // 未採点のみのときは空。0点平均を3星にしない。
  const filled = count > 0 ? Math.max(0, Math.min(5, Math.round(((avg + 2) / 4) * 5))) : 0;
  const starsOn = '★'.repeat(filled);
  const starsOff = '★'.repeat(5 - filled);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!commentText.trim()) {
      setFormError('感想を入力してください。');
      e.currentTarget.querySelector('textarea')?.focus();
      return;
    }
    const remainSec = getCooldownRemainSec(LAST_COMMENT_KEY);
    if (remainSec > 0) {
      setFormError(cooldownErrorText(remainSec));
      return;
    }
    if (commentText.length > MAX_COMMENT_LENGTH) {
      setFormError(`コメントが長すぎます (${commentText.length}/${MAX_COMMENT_LENGTH})`);
      return;
    }

    setFormError('');
    const commentId = Date.now().toString();
    setIsSubmitting(true);
    const ok = await onComment({
      id: commentId,
      edition: commentEdition,
      novelId: novel.id,
      name: resolveAuthorName(commentName),
      text: commentText,
      date: new Date().toISOString(),
      vote,
    });
    setIsSubmitting(false);

    if (!ok) {
      setFormError('投稿に失敗しました。しばらくしてから再度お試しください。');
      return;
    }

    if (pendingComment?.current?.text === commentText && pendingComment.current.name === commentName &&
        pendingComment.current.vote === vote) pendingComment.current = null;
    setCommentText('');
    setCommentName('');
    setVote(null);
    markCooldown(LAST_COMMENT_KEY);
    onPostSuccess(commentId, '感想を投稿しました。');
  };

  return (
    <div>
      <h1 className="sr-only" tabIndex={-1}>作品「{novel.title}」</h1>
      <nav ref={toolbar} className="reader-top-nav" aria-label="作品の閲覧">
        <a href={BASE_PATH + '/'} onClick={(e) => { e.preventDefault(); navigate('/'); }} className="back-link">戻る</a>
        <div className="reader-presentation-switch" role="group" aria-label="本文の読み方">
          <button
            type="button"
            className={bodyPresentation === 'continuous' ? 'is-active' : ''}
            aria-pressed={bodyPresentation === 'continuous'}
            onClick={() => setBodyPresentation('continuous')}
          >
            全文
          </button>
          <button
            type="button"
            className={bodyPresentation === 'fragments' ? 'is-active' : ''}
            aria-pressed={bodyPresentation === 'fragments'}
            onClick={() => setBodyPresentation('fragments')}
          >
            断片読み
          </button>
        </div>
        {hasBookmark && (
          <div ref={resumeDock} className="reader-bookmark-dock">
            <button
              type="button"
              className="reader-resume-bookmark"
              onClick={()=>void handleBookmarkResume()}
              aria-label={`断片 ${bookmarkIndex} のしおりから再開`}
            >
              しおりから再開（断片 {bookmarkIndex}）
            </button>
          </div>
        )}
        <button
          type="button"
          className="reader-settings-link"
          aria-label=">>字下げ設定"
          onClick={onOpenReaderSettings}
          aria-haspopup="dialog"
        >
          <span>&gt;&gt;</span>字下げ<span>設定</span>
        </button>
        {editions.link}
      </nav>
      <div className="journal-pdf-actions">
        <JournalPdfButton manuscript={{ title: novel.title, author: novel.author, description: novel.description,
          body: novel.body, authorMessage: novel.authorMessage }} />
      </div>
      {(bookmarkResumeMessage || bookmarkFeedback) && (
        <div className={bookmarkResumeMessage?'reader-bookmark-status':'reader-bookmark-status bookmark-feedback'} role="status" aria-live="polite">
          {bookmarkResumeMessage || bookmarkFeedback}
        </div>
      )}

      <div className="edition-info">{editions.updated}</div>
      <ArticleLayout title={novel.title} description={novel.description} content={novel.body}
        indentMode={indentMode} authorIndentMode={novel.authorIndentMode} footnoteMode={footnoteMode}
        segmentBody={bodyPresentation === 'fragments' ? fragmentText : undefined}
        bookmarkedFragmentIndex={bodyPresentation === 'fragments' ? bookmarkIndex : null}
        onBookmarkToggle={!novel.isHidden && bodyPresentation === 'fragments' ? handleBookmarkToggle : undefined}
      />

      {/* 日付: 元サイトはテーブル外・右寄せ */}
      <div className="article-date" style={{ textAlign: 'right' }}>{formatDate(novel.date)} 公開</div>
      {editions.link}
      <div className="reader-end">
        <a href={BASE_PATH + '/'} onClick={e => { e.preventDefault(); navigate('/'); }} className="back-link">戻る</a>
      </div>

      <AuthorInfo value={novel} />

      {/* POINT ボックス */}
      <div className="point-box">
        現在のPOINT [ <span className="point-value">{total}</span> ] 投票数 [ {count} ]
        <div aria-label={`5点満点中${filled}点`}>
          <span className="stars-on" aria-hidden="true">{starsOn}</span>
          <span className="stars-off" aria-hidden="true">{starsOff}</span>
        </div>
        <div className="point-breakdown">
          内訳： とても良い [ {voteBreakdown.best} ] 良い [ {voteBreakdown.good} ] 普通 [ {voteBreakdown.normal} ] 良くない [ {voteBreakdown.bad} ] 最悪 [ {voteBreakdown.worst} ]
        </div>
      </div>

      {/* 感想・批評 */}
      <h2 className="section-title" id="comments-section">感想・批評</h2>
      {comments.length === 0 ? (
        <div style={{ fontSize: 14, padding: '8px 4px' }}>まだ感想はありません。</div>
      ) : (
        <div>
          {[...comments].reverse().map((c, idx) => (
            <div
              className={`comment-block${c.id === highlightedId ? ' comment-block--new' : ''}`}
              id={`comment-${c.id}`}
              key={c.id}
            >
              <div className="comment-text">{c.text}</div>
              <div className="comment-footer">
                <span className="comment-number">{comments.length - idx}:</span>{' '}
                <span className="comment-name">{c.name.trim() || '名無し'}</span>{' '}
                {isCountedVote(c.vote) && voteLabel(c.vote) && (
                  <span className={badgeClass(c.vote)}>{voteLabel(c.vote)}</span>
                )}{' '}
                <span className="comment-date">{formatDate(c.date)}</span>
                {novel.edition && editions.comment(c.edition)}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 感想投稿フォーム */}
      <div className="comment-form">
        <form onSubmit={handleSubmit}>
          {successMessage && (
            <div className="comment-post-success" role="status" aria-live="polite">
              {successMessage}
            </div>
          )}
          <div style={{ fontWeight: 'bold', fontSize: 16, marginBottom: 4 }}>■感想・批評(改行有効）</div>
          <textarea aria-label="感想・批評"
            value={commentText}
            onChange={(e) => {
              if (!commentText) setCommentEdition(novel.edition);
              setCommentText(e.target.value);
              if (formError) setFormError('');
            }}
            style={{ minHeight: 120, width: '100%' }}
            maxLength={MAX_COMMENT_LENGTH}
            aria-invalid={!!formError}
            aria-describedby={formError ? 'comment-form-error' : 'comment-form-count'}
          />
          <div id="comment-form-count" className="comment-form-count">
            {commentText.length.toLocaleString()} / {MAX_COMMENT_LENGTH} 文字
          </div>
          {formError && (
            <div id="comment-form-error" className="form-field-error" role="alert">{formError}</div>
          )}
          <div style={{ marginTop: 6, fontSize: 16 }}>
            <b>■名前</b>{' '}
            <input type="text" aria-label="名前" value={commentName} onChange={(e) => setCommentName(e.target.value)} placeholder="名無し" maxLength={100} style={{ width: 260, maxWidth: '100%' }} />
            <div className="comment-form-count">{commentName.length.toLocaleString()} / 100</div>
          </div>
          <div style={{ marginTop: 6, fontSize: 16 }}>
            <b>■採点</b>{' '}
            <select aria-label="採点" aria-describedby="vote-note"
              value={vote === null ? 'none' : String(vote)}
              onChange={(e) => setVote(e.target.value === 'none' ? null : Number(e.target.value))}
            >
              <option value="none">採点しない</option>
              <option value="2">とても良い</option>
              <option value="1">良い</option>
              <option value="0">普通</option>
              <option value="-1">良くない</option>
              <option value="-2">最悪</option>
            </select>
            <div className="vote-note" id="vote-note">採点しない場合、ポイント集計には含まれません。</div>
          </div>
          <div className="comment-form-actions">
            <button type="submit" className="classic-button comment-form-action-primary" disabled={isSubmitting}>
              {isSubmitting ? '送信中...' : '投稿'}
            </button>
            <button type="button" className="classic-button" disabled={isSubmitting} onClick={() => { setCommentText(''); setCommentName(''); setVote(null); setFormError(''); }}>クリア</button>
          </div>
        </form>
      </div>

      {/* 戻る */}
      <div style={{ marginTop: 12 }}>
        <a href={BASE_PATH + '/'} onClick={(e) => { e.preventDefault(); navigate('/'); }} className="back-link">戻る</a>
      </div>
      <hr style={{ border: '0', borderTop: '1px inset #999', margin: '8px 0' }} />
      <div className="admin-inline-section" style={{ fontSize: 14 }}>
        <span>[ <a href={BASE_PATH + '/admin'} onClick={(e) => { e.preventDefault(); navigate('/admin'); }}>感想記事削除</a> ]</span>
        <button type="button" className="classic-button" onClick={() => { navigate('/admin'); }}>管理者用</button>
      </div>
    </div>
  );
});

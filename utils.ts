
import { scopedStorageKey } from './lib/storageKey';

// Simulating Perl's localtime formatting
export const formatDate = (isoDate: string): string => {
  const d = new Date(isoDate);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  
  const weekDays = ['日', '月', '火', '水', '木', '金', '土'];
  const weekDay = weekDays[d.getDay()];

  // 2005/05/24(火) 12:34 format
  return `${year}/${month}/${day}(${weekDay}) ${hours}:${minutes}`;
};

export const POST_COOLDOWN_MS = 60 * 1000;
export const LAST_POST_KEY = scopedStorageKey('bunsho_last_post_at');
export const LAST_COMMENT_KEY = scopedStorageKey('bunsho_last_comment_at');

export const getCooldownRemainSec = (storageKey: string, cooldownMs = POST_COOLDOWN_MS): number => {
  const last = Number(sessionStorage.getItem(storageKey) || 0);
  if (!last) return 0;
  const remainMs = cooldownMs - (Date.now() - last);
  return remainMs > 0 ? Math.ceil(remainMs / 1000) : 0;
};

export const markCooldown = (storageKey: string): void => {
  sessionStorage.setItem(storageKey, String(Date.now()));
};

export const cooldownErrorText = (remainSec: number): string =>
  `連続投稿は${remainSec}秒後に再度お試しください。`;

export const DEFAULT_AUTHOR_NAME = '名無し';

export const resolveAuthorName = (nameInput: string): string => nameInput.trim() || DEFAULT_AUTHOR_NAME;

/** 実際に採点された票だけを集計対象にする。未採点（null）は平均・合計に入れない。 */
export const isCountedVote = (vote: number | null | undefined): vote is number =>
  typeof vote === 'number' && Number.isFinite(vote);

export const calculateScore = (comments: Array<{ vote?: number | null }>) => {
  let total = 0;
  let count = 0;
  for (const comment of comments) {
    if (!isCountedVote(comment.vote)) continue;
    total += comment.vote;
    count += 1;
  }
  return { total, count, avg: count === 0 ? 0 : total / count };
};

import { countFullWidthCells } from './lib/manuscriptCount';
export { isHalfWidth, countFullWidthCells, countBodyCharacters, formatManuscriptPages } from './lib/manuscriptCount';

/**
 * 400字詰め原稿用紙換算枚数を計算する
 * ルール:
 * - 原稿用紙1枚 = 20マス × 20行 = 400マス
 * - 全角文字 = 1マス、半角文字 = 0.5マス
 * - 改行時、その行の残りマスも消費としてカウントする
 * - 各行の消費マス = ceil(その行の全角換算マス数 / 20) × 20
 * - 空行は1行（20マス）としてカウント
 * - 枚数 = ceil(総消費マス / 400)
 */
export const countManuscriptPages = (text: string): number => {
  if (!text || text.trim().length === 0) return 0;

  const CELLS_PER_LINE = 20;
  const LINES_PER_PAGE = 20;
  const CELLS_PER_PAGE = CELLS_PER_LINE * LINES_PER_PAGE; // 400

  const lines = text.split('\n');
  let totalCells = 0;

  for (const line of lines) {
    if (line.length === 0) {
      // 空行も1行としてカウント
      totalCells += CELLS_PER_LINE;
    } else {
      // 全角換算マス数を計算し、20マス単位に切り上げ
      const lineCells = countFullWidthCells(line);
      totalCells += Math.ceil(lineCells / CELLS_PER_LINE) * CELLS_PER_LINE;
    }
  }

  return Math.ceil(totalCells / CELLS_PER_PAGE);
};

// 5段階の星レーティング文字列を生成 (オリジナルの★★★★☆形式)
export const formatStarRating = (comments: any[]): { stars: string; score: string } => {
  const { total, count } = calculateScore(comments);
  return formatStarRatingFromAggregate(total, count);
};

/** 集計済み voteSum / voteCount（採点した票のみ）から星レーティングを生成 */
export const formatStarRatingFromAggregate = (
  voteSum: number,
  voteCount: number,
): { stars: string; score: string } => {
  if (voteCount === 0) return { stars: '☆☆☆☆☆', score: '(0/0)' };
  const avg = voteSum / voteCount;
  const normalized = Math.round(((avg + 2) / 4) * 5);
  const filled = Math.max(0, Math.min(5, normalized));
  const stars = '★'.repeat(filled) + '☆'.repeat(5 - filled);
  const score = `(${voteSum}/${voteCount})`;
  return { stars, score };
};

/** 一覧 NEW! を付ける投稿からの経過時間 */
export const NEW_BADGE_MAX_AGE_MS = 48 * 60 * 60 * 1000;

export const isNewNovel = (isoDate: string, now = Date.now()): boolean => {
  const postedAt = new Date(isoDate).getTime();
  if (!Number.isFinite(postedAt)) return false;
  const ageMs = now - postedAt;
  return ageMs >= 0 && ageMs <= NEW_BADGE_MAX_AGE_MS;
};

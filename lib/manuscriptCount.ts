/**
 * 半角文字かどうかを判定する
 * - ASCII (0x00-0x7F): 半角
 * - 半角カタカナ (0xFF61-0xFF9F): 半角
 * - 上記以外（全角英数字・日本語・記号等）: 全角
 */
export const isHalfWidth = (ch: string): boolean => {
  const code = ch.charCodeAt(0);
  return (code <= 0x7F) || (code >= 0xFF61 && code <= 0xFF9F);
};

/**
 * 文字列の全角換算マス数を計算する（全角=1、半角=0.5）
 */
export const countFullWidthCells = (text: string): number => {
  let cells = 0;
  for (const ch of text) {
    cells += isHalfWidth(ch) ? 0.5 : 1;
  }
  return cells;
};

/**
 * 本文の文字数をカウントする（小説家になろう/カクヨム準拠）
 * - 改行・空白（半角スペース・全角スペース・タブ）を除外
 * - 全角・半角問わず1文字=1
 */
export const countBodyCharacters = (text: string): number => {
  if (!text) return 0;
  // 改行(\n, \r)、半角スペース、全角スペース、タブを除去
  const stripped = text.replace(/[\n\r \u3000\t]/g, '');
  return stripped.length;
};

/**
 * 原稿用紙換算枚数の表示文字列を生成する
 * - 本文が空 → 空文字（非表示）
 * - 1枚未満（400マス未満） → 「1枚未満」
 * - 1枚以上 → 「【N 枚】」
 */
export const formatManuscriptPages = (text: string): string => {
  if (!text || text.trim().length === 0) return '';

  const CELLS_PER_LINE = 20;
  const CELLS_PER_PAGE = 400;

  const lines = text.split('\n');
  let totalCells = 0;
  for (const line of lines) {
    if (line.length === 0) {
      totalCells += CELLS_PER_LINE;
    } else {
      const lineCells = countFullWidthCells(line);
      totalCells += Math.ceil(lineCells / CELLS_PER_LINE) * CELLS_PER_LINE;
    }
  }

  if (totalCells < CELLS_PER_PAGE) return '1枚未満';
  return `【${Math.ceil(totalCells / CELLS_PER_PAGE)} 枚】`;
};

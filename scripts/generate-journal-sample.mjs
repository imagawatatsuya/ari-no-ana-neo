import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createJournalPdf } from '../shared/journalPdf.ts';

// Synthetic manuscript for visual checks. No application data is read.
const body = [
  '［＃ari:組版V1］',
  '［＃大見出し］一　研究の目的［＃大見出し終わり］',
  '本稿は、紙面における本文と注釈の関係を検討するための架空の試論である。ここでは本文を読み進める際の視線の移動に着目し、補足情報の位置が文章の理解にどのような影響を与えるかを考える。｜脚注[^a]は本文の参照番号に対応し、｜傍注[@a]は本文の外側に置かれる。',
  '読み手が本文から注へ移動するとき、参照箇所を見失わないことが重要となる。注が長い場合にも、本文との対応を明示し、次頁に続く文章を区別できるようにする。以下の記述は版面を確認するために作成した架空の内容である。',
  '［＃中見出し］二　資料の整理［＃中見出し終わり］',
  '資料の記録には、本文の位置、説明の内容、参照番号を含める。｜資料目録[@b]を参照すると、本文に直接関係する情報と、用語の補足に用いる情報とを区別できる。資料を整理する際には、原文の順序を保ち、説明の省略を避ける。',
  '［＃ari:引用］引用例では、本文と引用文の境界を字下げによって示す。原文の改行を保ち、出典を注記する。［＃ari:引用終わり］',
  '注の説明が長くなる場合、紙面の下部だけで収まるとは限らない。次頁の注には継続を示す表示を付け、本文の領域との重なりを避ける。' .repeat(4),
  '［＃小見出し］確認の手順［＃小見出し終わり］',
  '［＃太字］文字の強調と読みやすさ［＃太字終わり］を確認する。本文には、句読点や括弧（補足説明）を含む文章も配置する。',
  '各頁を確認し、本文の文字が欠けていないこと、注の番号が一致すること、頁番号と柱が読み取れることを確かめる。さらに、文字を選択して複写し、表示と抽出の両方で日本語が保持されることを確認する。',
  '［＃大見出し］三　考察［＃大見出し終わり］',
  '注の位置は読む順序に関わる。短い補足は本文の近くに置き、詳しい説明は頁の下部に置くことで、本文の流れを保ちながら必要な情報へ到達できる。｜脚注[^a]の再参照も同じ番号で示す。',
  'まとめとして、参照の対応、継続する注、見出しの階層を確認した。出版時には分野や刊行物ごとの投稿規定に従って、余白や書誌情報を調整する必要がある。',
  '[^a]: この脚注は参照番号と説明文の対応を確認するための架空の注である。' + '長い説明が続く場合の改ページも確認する。'.repeat(14),
  '[@a]: 本文に添える短い補足を傍注と呼ぶ。',
  '[@b]: 資料目録は、資料の名称と所在を整理した一覧を指す。この記述は架空の例である。',
].join('\n');
const font = await readFile(new URL('../public/fonts/journal-serif.woff', import.meta.url));
const mediumFont = await readFile(new URL('../public/fonts/journal-serif-medium.woff', import.meta.url));
const manuscript = { title: '日本語注釈の配置に関する試論', author: '試験 太郎', description: '版面確認用の架空原稿', body };
const target = resolve(process.argv[2] || 'output/pdf/print-comparison');
await mkdir(target, { recursive: true });
for (const profile of ['current', 'standard', 'readable']) {
  const bytes = await createJournalPdf(manuscript, font, { profile, mediumFont });
  const path = resolve(target, profile + '.pdf');
  await writeFile(path, bytes);
  console.log(path, bytes.length);
}

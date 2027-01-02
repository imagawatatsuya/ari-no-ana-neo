import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { createJournalPdf } from '../shared/journalPdf.ts';

const started = performance.now();
const font = await readFile(new URL('../public/fonts/journal-serif.woff', import.meta.url));
const mediumFont = await readFile(new URL('../public/fonts/journal-serif-medium.woff', import.meta.url));
for (const size of [10_000, 100_000]) {
  const sentence = '本文と注釈の関係を検討し、参照番号を確認する。';
  const body = Array.from({ length: Math.ceil(size / (sentence.length * 8)) }, () =>
    sentence.repeat(8)).join('\n') + '\n｜参照[^a]と｜補足[@b]。\n[^a]: 脚注の説明。\n[@b]: 傍注の説明。';
  for (const profile of ['current', 'standard', 'readable']) for (let run = 0; run < 3; run++) {
    const start = performance.now();
    const bytes = await createJournalPdf({ title: '性能試験', body }, font, { profile, mediumFont });
    console.log(JSON.stringify({ profile, characters: body.length, run: run + 1,
      generationMs: Math.round(performance.now() - start), bytes: bytes.length,
      processElapsedMs: Math.round(performance.now() - started),
      peakRssMB: Math.round(process.resourceUsage().maxRSS / 1024) }));
  }
}

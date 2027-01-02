import { useContext, useEffect, useRef, useState } from 'react';
import type { JournalManuscript } from '../shared/journalPdf';
import { ViewMasked } from './FootnoteRenderer';

export function JournalPdfButton({ manuscript }: { manuscript: JournalManuscript }) {
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const active = useRef<AbortController | null>(null);
  const masked = useContext(ViewMasked);
  useEffect(() => () => { active.current?.abort(); }, []);
  useEffect(() => {
    if (masked) {
      active.current?.abort();
      setState('idle');
      setMessage('');
    }
  }, [masked]);

  const download = async () => {
    if (active.current || masked) return;
    const controller = new AbortController();
    active.current = controller;
    setState('working');
    setMessage('PDFを生成しています。');
    try {
      // Only the button loads the generator and the public font. The manuscript
      // and resulting PDF remain in this browser.
      const [generator, response, mediumResponse] = await Promise.all([
        import('../shared/journalPdf'),
        fetch('/fonts/journal-serif.woff', { signal: controller.signal }),
        manuscript.body.includes('太字') ? fetch('/fonts/journal-serif-medium.woff', { signal: controller.signal }) : undefined,
      ]);
      if (!response.ok) throw new Error('PDF用の書体を読み込めませんでした。');
      if (mediumResponse && !mediumResponse.ok) throw new Error('PDF用の強調書体を読み込めませんでした。');
      const bytes = await generator.createJournalPdf(manuscript, new Uint8Array(await response.arrayBuffer()),
        { mediumFont: mediumResponse ? new Uint8Array(await mediumResponse.arrayBuffer()) : undefined });
      if (controller.signal.aborted) return;
      if (document.hidden) {
        setState('idle');
        setMessage('画面を表示してから、もう一度PDFを生成してください。');
        return;
      }
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = (manuscript.title.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/gu, '_').slice(0, 100) || '無題') + '.pdf';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setState('done');
      setMessage('PDFのダウンロードを開始しました。');
    } catch (error) {
      if (!controller.signal.aborted) {
        setState('error');
        setMessage(error instanceof Error ? error.message : 'PDFを生成できませんでした。');
      }
    } finally {
      if (active.current === controller) active.current = null;
    }
  };

  if (masked) return null;
  return <span className="journal-pdf-control">
    <button type="button" className="classic-button" disabled={state === 'working' || !manuscript.body.trim()}
      onClick={() => void download()}>印刷向けPDFをダウンロード</button>
    <span role={state === 'error' ? 'alert' : message ? 'status' : undefined} aria-live="polite">{message}</span>
  </span>;
}

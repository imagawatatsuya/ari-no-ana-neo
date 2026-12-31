import { useMemo, type ComponentProps } from 'react';
import { formatManuscriptPages } from '../lib/manuscriptCount';
import { formatReaderBody } from '../shared/editorIndentation';
import { FootnoteRenderer, annotationSummary, formatHeaderLength } from './FootnoteRenderer';

type Props = Omit<ComponentProps<typeof FootnoteRenderer>, 'formatBody'> & {
  title: string;
  description?: string;
};

export function countedManuscript(content: string) {
  return formatHeaderLength(content) ? annotationSummary(content) : content;
}

// Presentation only. A private preview has no published ID, URL or reader storage.
export function ArticleLayout({ title, description, content, ...options }: Props) {
  const pages = useMemo(() => formatManuscriptPages(countedManuscript(content)), [content]);
  return <table className="article-table">
    <tbody>
      <tr><td className="article-title">{title}</td></tr>
      {pages && <tr><td className="article-page-count">{pages}</td></tr>}
      {description?.trim() && <tr><td className="article-subtitle">{description.trim()}</td></tr>}
      <tr><td className="article-body">
        <FootnoteRenderer content={content} formatBody={formatReaderBody} {...options} />
      </td></tr>
    </tbody>
  </table>;
}

export type ProofWidth = 'auto' | 'phone' | 'desktop';

export function ProofSelector({ layout, setLayout }: { layout: ProofWidth; setLayout: (width: ProofWidth) => void }) {
  return <select aria-label="プレビューの版面" value={layout}
          onChange={event=>setLayout(event.target.value as typeof layout)}>
          <option value="auto">この画面</option>
          <option value="phone">スマホ 390px</option>
          <option value="desktop">PC 1366px</option>
        </select>;
}

export function ArticleProof({ layout, children, ...props }: Props & { layout: ProofWidth; children?: React.ReactNode }) {
  return <div className="draft-proof" data-layout={layout}>
    <div className="site-shell proof-page"><ArticleLayout {...props} preview />{children}</div>
  </div>;
}

export function ProofToggle({ preview, onToggle, disabled = false }: {
  preview: boolean; onToggle: () => void; disabled?: boolean;
}) {
  return <button type="button" disabled={disabled} onClick={onToggle}>
    {preview ? '← 編集に戻る' : 'プレビュー'}
  </button>;
}

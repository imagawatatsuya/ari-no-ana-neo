import { useMemo, type ComponentProps } from 'react';
import { formatManuscriptPages } from '../utils';
import { formatReaderBody } from '../services/jisageAdapter';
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

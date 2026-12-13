import type { HtmlTagDescriptor } from 'vite';
export function fastHomePreview(env: Record<string, string>, mode: string): {
  hash: string;
  render(html: string): string;
  tags: HtmlTagDescriptor[];
} | null;

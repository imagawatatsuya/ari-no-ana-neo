import { useEffect } from 'react';

export function PreviewReturnButton({ onReturn, footer = false, disabled = false }: {
  onReturn: () => void; footer?: boolean; disabled?: boolean;
}) {
  useEffect(() => {
    if (!footer || disabled) return;
    const key = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented || document.querySelector('[role="dialog"], dialog[open], .footnote-tooltip, .margin-layer')) return;
      if ((event.target as Element)?.closest?.('input,textarea,select,[contenteditable=true]')) return;
      if (event.key === 'Escape' || ((event.ctrlKey || event.metaKey) && event.key === 'Enter')) {
        event.preventDefault();
        onReturn();
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [footer, disabled, onReturn]);
  return <button type="button" className={footer ? 'preview-return-footer' : undefined}
    disabled={disabled} onClick={onReturn}>← 編集に戻る</button>;
}

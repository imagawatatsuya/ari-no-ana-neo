// Integrate the shared preview behavior into a split-view checkout.
import { readFile, writeFile, copyFile } from 'node:fs/promises';
import path from 'node:path';
const dest = process.argv[2];
if (!dest) throw new Error('Provide preview editor checkout');
const file = path.join(dest, 'app/page.tsx');
let page = (await readFile(file, 'utf8')).replace(/\r\n/g, '\n');
function replace(from, to) {
  if (!page.includes(from)) throw new Error('Unexpected preview editor source');
  page = page.replace(from, to);
}
replace("import { FootnoteRenderer, FootnoteMode } from '@/components/FootnoteRenderer';",
  "import { FootnoteRenderer, FootnoteMode } from '@/components/FootnoteRenderer';\nimport { focusPreviewPosition } from '@/components/usePreviewReturn';");
replace('      onEditNote={target => apply(editPreviewNote(content, target))}',
  '      onPreviewEdit={position => { if (area.current) focusPreviewPosition(area.current, position, position); }}\n      onEditNote={target => apply(editPreviewNote(content, target))}');
replace('            )}\n          </div>\n        </section>',
  `            )}
              <button type="button" className="preview-return-footer" onClick={() => {
                const box = area.current;
                if (box) focusPreviewPosition(box, box.selectionStart, box.selectionEnd, box.scrollTop);
              }}>← 編集に戻る</button>
          </div>
        </section>`);
replace('  const renderedBody = (', `  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented || document.querySelector('[role="dialog"], .footnote-tooltip, .margin-layer')) return;
      if ((event.target as Element)?.closest('input,textarea,select,button')) return;
      if (event.key === 'Escape' || ((event.ctrlKey || event.metaKey) && event.key === 'Enter')) {
        const box = area.current;
        if (box) { event.preventDefault(); focusPreviewPosition(box, box.selectionStart, box.selectionEnd, box.scrollTop); }
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  const renderedBody = (`);
await copyFile(new URL('../components/usePreviewReturn.ts', import.meta.url), path.join(dest, 'components/usePreviewReturn.ts'));
const workflow = path.join(dest, '.github/workflows/sync-from-neo.yml');
let yaml = (await readFile(workflow, 'utf8')).replace(/\r\n/g, '\n');
yaml = yaml.replace('          cp ../ari-no-ana-neo/components/FootnoteRenderer.tsx',
  '          cp ../ari-no-ana-neo/components/usePreviewReturn.ts components/usePreviewReturn.ts\n          cp ../ari-no-ana-neo/components/FootnoteRenderer.tsx');
yaml = yaml.replace('git add components/FootnoteRenderer.tsx', 'git add components/usePreviewReturn.ts components/FootnoteRenderer.tsx');
await writeFile(workflow, yaml);
await writeFile(file, page);

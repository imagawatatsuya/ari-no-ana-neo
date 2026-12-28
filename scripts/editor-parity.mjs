// Compare only synthetic text in isolated browser contexts. No submission, auth or storage reuse.
import { chromium, webkit } from 'playwright';
import assert from 'node:assert/strict';

const urls=['https://ari.denmei.org/post','https://imagawatatsuya.github.io/ari-preview-editor/'];
const sample='［＃ari:組版V1］\n［＃大見出し］第一章［＃大見出し終わり］\n\n［＃ari:引用］\n［＃傍点］重要［＃傍点終わり］な文章。\n［＃ari:引用終わり］\n［＃ari:出典］合成資料［＃ari:出典終わり］\n\n・調べる\n・比べる\n\n1. 記録する\n2. 確認する\n\n｜硝子《ガラス》と｜湯げ[@]、｜水蒸気[^]。\n\n'+
  '校正位置を確認します。'.repeat(12)+'\n\n[@湯げ]: 細かな水滴。\n[^水蒸気]: 気体の水。';
async function render(browser,url,width,colorScheme) {
  const page=await browser.newPage({viewport:{width,height:850},colorScheme,reducedMotion:'reduce'});
  try {
    page.setDefaultTimeout(12000);
    await page.route('**/*',r=>r.request().method()==='GET' && new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
    await page.goto(url);
    const area=page.locator('textarea[aria-label="本文"]');
    if(url===urls[1]) await page.waitForFunction(()=>localStorage.getItem('ari_preview_editor_draft_v2')!==null);
    await area.fill(sample);
    if(url===urls[0]) await page.getByRole('tab',{name:'プレビュー'}).click();
    await page.locator('.manuscript-傍点').first().waitFor();
    const result=await page.evaluate(()=>{
      const selectors=['.article-paragraphs p','ruby','figure.manuscript-quotation','figcaption','.manuscript-傍点','.margin-anchor','.footnote-ref-link','.footnote-list li','.article-paragraphs li'];
      return selectors.map(s=>Array.from(document.querySelectorAll(s),el=>el.textContent));
    });
    assert(result.every(items=>items.length>0),'Missing structure '+result.map(items=>items.length));
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Overflow');
    const margin=page.locator('.margin-anchor').first();
    await margin.click();
    const note=page.locator('.margin-layer:visible,.margin-rail aside:visible').first();
    await note.waitFor();
    const highlighted=async el=>el.evaluate(node=>getComputedStyle(node).backgroundColor!=='rgba(0, 0, 0, 0)');
    assert(await highlighted(note),'Missing margin highlight');
    await note.locator('.note-return-heading').click();
    const foot=page.locator('.footnote-ref-link').first();
    await foot.press('Enter');
    const current=page.locator('.footnote-list li.note-current').first();
    await current.waitFor();
    assert(await highlighted(current),'Missing footnote highlight');
    await current.locator('.note-return-heading').click();
    assert(await foot.evaluate(el=>el===document.activeElement),'Return focus');
    const target=page.locator('.manuscript-傍点').first();
    await target.dblclick();
    await area.waitFor();
    await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='本文');
    const offset=await area.evaluate(el=>el.selectionStart);
    assert(Math.abs(offset-sample.indexOf('重要'))<4,'Unexpected correction position '+offset);
    return result;
  } catch(error) { console.error(url,width,colorScheme);throw error; } finally { await page.close(); }
}
for(const engine of [chromium,webkit]){
  const browser=await engine.launch();
  try {
    for(const width of [375,390,768,1366,1920]) for(const theme of ['light','dark']){
      const results=await Promise.all(urls.map(url=>render(browser,url,width,theme)));
      assert.deepEqual(results[0],results[1]);
      console.log(engine.name(),width,theme,'ok');
    }
  } finally { await browser.close(); }
}

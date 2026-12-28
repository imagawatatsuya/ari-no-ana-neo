import { test, expect } from 'playwright/test';

test('合印の直前・番号内で分離せず、長い語は途中で折り返せる', async ({page}) => {
  const long='情報アーキテクチャ'.repeat(4);
  const text=['［＃ari:組版V1］','雨の降った日の図書室では、｜荒川義雄[^]は、雨の降った日の図書室では、｜記録[@]。',
    '前文から続いている説明です。｜'+long+'[^]。本文の途中で旧式を使う場合の例[^旧][~例]。',
    '長い文が続く場合のルビは［｜夏目《なつめ》｜漱石《そうせき》］[@]。［＃太字］｜が[^]［＃太字終わり］。',
    '・挿入された注記の確認です。｜著者[@]。','・挿入された注記の確認です。｜著書[^]。',
    '', '[^荒川義雄]: 人名','[@記録]: 説明','[^'+long+']: 長文','[^旧]: 旧式','[~例]: 連続',
    '[@夏目漱石]: 名前','[^が]: 濁点','[@著者]: 説明','[^著書]: 説明'].join('\n');
  await page.goto('/post');
  await page.locator('.form-table input[type="text"]').first().fill('合印');
  const body=page.locator('textarea[maxlength="100000"]');
  await body.fill(text);
  await page.getByRole('tab',{name:'プレビュー'}).click();
  const area=page.locator('.article-paragraphs').first();
  await expect(area.locator('.note-unit')).toHaveCount(8);
  await expect(area.locator('.note-term rt')).toHaveText(['なつめ','そうせき']);
  await expect(area.locator('.manuscript-太字 .note-term')).toHaveText('が');
  const result=await area.evaluate(el=>{
    const host=el.cloneNode(true) as HTMLElement;
    host.style.cssText='position:fixed;left:0;top:0;visibility:hidden;max-width:none;hanging-punctuation:none';
    el.parentElement!.append(host);
    let split=0, wrapped=false, overflow=0;
    for(let w=240;w<=520;w++){
      host.style.width=w+'px';
      if(host.scrollWidth>host.clientWidth+1)overflow++;
      for(const unit of host.querySelectorAll('.note-unit')){
        const term=unit.querySelector('.note-term');
        if(term && term.getClientRects().length>1)wrapped=true;
        const node=term?.lastChild??unit.firstChild!;
        const range=document.createRange();
        range.selectNodeContents(node.nodeName==='RUBY'?node.firstChild!:node);
        const last=Array.from(range.getClientRects()).filter(r=>r.width>0).pop()!;
        for(const mark of unit.querySelectorAll('.margin-anchor,.footnote-ref-link')){
          // Chromium can return a separate rectangle for each bracket.
          for(const rect of mark.getClientRects())
            if(rect.top>=last.bottom || rect.bottom<=last.top)split++;
        }
      }
    }
    host.remove();
    return {split,wrapped,overflow};
  });
  expect(result).toEqual({split:0,wrapped:true,overflow:0});
  await expect(body).toHaveValue(text);
});

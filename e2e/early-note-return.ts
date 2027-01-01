import { expect, type Page } from 'playwright/test';

export async function checkEarlyReturn(page:Page) {
  const source=page.getByRole('link',{name:'脚注 1、用語',exact:true});
  await expect(source).toBeVisible();
  const now=Date.now();
  await page.clock.install({time:now});
  await page.clock.pauseAt(now+1000);
  await source.click();
  await page.locator('#footnote-1 .note-return-heading').click();
  await expect(source).toBeFocused();
  await page.clock.runFor(600);
  await expect(source).toBeFocused();
  await expect(source).toBeInViewport();
  await expect(page.locator('#footnote-1')).not.toHaveClass(/note-current/);
}

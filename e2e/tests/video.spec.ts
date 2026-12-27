import { test, expect } from '../lib/fixtures.ts';
import { USERS, mock } from '../lib/mock.ts';
import { cardReady, decide, login, openMenu, screenshot, topCard, topId } from '../lib/ui.ts';

const { anna } = USERS;

test('videos are off by default; switched on they play through Range requests', async ({ page }) => {
  await login(page, anna);
  const videos = new Set((await mock.assets()).filter((a) => a.type === 'VIDEO').map((a) => a.id));
  for (let i = 0; i < 25; i++) expect(videos.has(await decide(page, 'right'))).toBe(false);
  await expect(page.locator('video')).toHaveCount(0);

  const ranges: { status: number; range: string | undefined; contentRange: string | undefined }[] = [];
  page.on('response', async (r) => {
    if (r.url().endsWith('/video')) {
      ranges.push({ status: r.status(), range: (await r.request().allHeaders()).range, contentRange: r.headers()['content-range'] });
    }
  });
  const menu = await openMenu(page);
  await menu.getByRole('switch', { name: /Filmy/ }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await cardReady(page);
  for (let i = 0; i < 90 && !videos.has(await topId(page)); i++) await decide(page, 'right');
  expect(videos.has(await topId(page))).toBe(true);

  const video = topCard(page).locator('video');
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 15_000 }).toBeGreaterThan(0.2);
  expect(await video.evaluate((v: HTMLVideoElement) => ({ paused: v.paused, muted: v.muted, error: v.error?.code ?? null })))
    .toEqual({ paused: false, muted: true, error: null });
  expect(ranges.some((r) => r.status === 206 && r.range?.startsWith('bytes=') && r.contentRange?.startsWith('bytes '))).toBe(true);
  await screenshot(page, 'video');
  await page.getByRole('button', { name: 'Włącz dźwięk' }).click();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.muted)).toBe(false);
  await decide(page, 'right', 'touch');
});

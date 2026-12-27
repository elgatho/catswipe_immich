// F1-F4 z niezależnego przeglądu: zmiany w Immich po rozdaniu kart i układ komunikatów.
import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../lib/fixtures.ts';
import { USERS, mock } from '../lib/mock.ts';
import { addAccountMixed, decide, login, openMenu, topCard, topId, trashReady, undoButton } from '../lib/ui.ts';

const { anna, jan } = USERS;

const box = async (l: Locator) => (await l.boundingBox())!;
type Box = Awaited<ReturnType<typeof box>>;
const overlaps = (a: Box, b: Box) => Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x)
  && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
const resume = (page: Page) => page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')));

for (const [what, flags, message] of [
  ['favourited', { isFavorite: true }, /ulubion/i],
  ['archived', { visibility: 'archive' as const }, /archiw/i],
  ['trashed elsewhere', { isTrashed: true }, /koszu/i],
] as const) {
  test(`${what} after dealing: the swipe is refused with the photo named, nothing is deleted, no undo`, async ({ page, guard }) => {
    guard.allow(/status of 409/);
    await login(page, anna);
    const id = await trashReady(page);
    const name = (await page.getByTestId('deck-meta').locator('.file').textContent())!.trim();
    guard.changedByTest([id]);
    await mock.patch([id], flags);
    await decide(page, 'left');
    const notice = page.getByText(message).filter({ hasText: name });
    await expect(notice).toBeVisible();
    await expect(undoButton(page)).toBeDisabled();
    await page.waitForTimeout(8000);
    expect(await mock.trashCalls()).toEqual([]);
    expect((await mock.assets()).some((a) => a.id === id)).toBe(true);
  });
}

test('changed between accepting and sending: the deferred DELETE is cancelled and the user is told', async ({ page, guard }) => {
  await login(page, anna);
  const name = (await page.getByTestId('deck-meta').locator('.file').textContent())!.trim();
  const id = await decide(page, 'left');
  guard.changedByTest([id]);
  await mock.patch([id], { visibility: 'hidden' });
  await expect(page.getByText(/ukryt/i).filter({ hasText: name })).toBeVisible({ timeout: 20_000 });
  expect(await mock.trashCalls()).toEqual([]);
  await expect(page.getByText(/^0 z \d+$/)).toBeVisible();
});

test('returning to the tab drops queued cards that are no longer eligible', async ({ page, guard }) => {
  const dealt: string[] = [];
  page.on('response', async (r) => {
    if (r.url().endsWith('/deck') && r.ok()) dealt.push(...(await r.json()).cards.map((c: { id: string }) => c.id));
  });
  await login(page, anna);
  const top = await trashReady(page);
  const stale = dealt.slice(dealt.indexOf(top) + 1, dealt.indexOf(top) + 4);
  guard.changedByTest(stale);
  await mock.patch(stale, { visibility: 'archive' });
  const checked = page.waitForResponse((r) => r.url().endsWith('/deck/check'));
  await resume(page);
  await checked;
  for (let i = 0; i < 4; i++) expect(stale).not.toContain(await decide(page, 'right'));
  expect(await topId(page)).toBeTruthy();
});

for (const [width, height] of [[360, 640], [390, 844], [844, 390], [1280, 800]]) {
  for (const state of ['trash disabled', 'offline', 'Immich down'] as const) {
    test(`${state}: the error message does not cover the status banner (${width}×${height})`, async ({ page, context, guard }) => {
      guard.allow(/status of (409|50\d)/, /ERR_INTERNET_DISCONNECTED/, /Failed to load resource/);
      await page.setViewportSize({ width, height });
      if (state === 'trash disabled') await mock.config({ trashEnabled: false });
      await login(page, anna);
      await trashReady(page);
      if (state === 'offline') await context.setOffline(true);
      if (state === 'Immich down') await mock.config({ down: true });
      await page.keyboard.press('ArrowLeft');
      const toast = page.getByTestId('deck-toast');
      await expect(toast).toHaveClass(/error/, { timeout: 20_000 });
      const banner = page.locator('[data-testid="notice-area"] .banner');
      await expect(banner).toBeVisible({ timeout: 20_000 });
      await page.waitForTimeout(400);
      const b = await box(banner);
      expect((await box(toast)).y).toBeGreaterThanOrEqual(b.y + b.height);
      if (state === 'Immich down') await mock.config({ down: false });
      if (state === 'offline') await context.setOffline(false);
    });
  }
}

test('360×640: the trash toast leaves the "cannot play this video" note visible', async ({ page, guard }) => {
  guard.allow(/ERR_FAILED|Failed to load resource/, /status of 404/);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.route('**/deck', async (route) => {
    // talia jest losowa, a po decyzji o filmie następny też musi być filmem: losujemy, aż będą dwa
    let response, body;
    do {
      response = await route.fetch({ postData: { ...route.request().postDataJSON(), videos: true, count: 50 } });
      body = await response.json();
    } while (body.cards.filter((c: { type: string }) => c.type === 'video').length < 2);
    body.cards.sort((a: { type: string }, b: { type: string }) => Number(b.type === 'video') - Number(a.type === 'video'));
    await route.fulfill({ response, json: body });
  });
  await page.route('**/video', (r) => r.abort());
  await login(page, anna);
  const note = page.getByText('Nie można odtworzyć filmu');
  await expect(note).toBeVisible();
  await decide(page, 'left');
  const toast = page.getByTestId('deck-toast');
  await expect(toast).toBeVisible();
  await expect(note).toBeVisible();
  await page.waitForTimeout(400);
  expect(overlaps(await box(toast), await box(note))).toBe(false);
});

test('390px: the welcome direction pills are equally wide and aligned', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const [a, b] = await Promise.all(['W lewo: do kosza', 'W prawo: zostaje'].map((t) => box(page.getByRole('listitem').filter({ hasText: t }))));
  expect(Math.abs(a.width - b.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(1);
});

test('1280px: the delete-failed message is centred like the other banners', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page, anna);
  await decide(page, 'left');
  await mock.config({ rejectDelete: true });
  const text = page.getByText(/Nie udało się usunąć/);
  await expect(text).toBeVisible({ timeout: 30_000 });
  expect(await text.evaluate((el) => getComputedStyle(el).textAlign)).toBe('center');
});

test('the "signed in" message does not cover the new photo', async ({ page }) => {
  await login(page, anna);
  await addAccountMixed(page, jan);
  const message = page.getByText(`Zalogowano jako ${jan.name}`);
  await expect(message).toBeVisible();
  await page.waitForTimeout(300);
  expect(overlaps(await box(message), await box(topCard(page)))).toBe(false);
});

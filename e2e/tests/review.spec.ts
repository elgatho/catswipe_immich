// Znaleziska z niezależnej oceny (runda 3).
import type { Page } from '@playwright/test';
import { test, expect } from '../lib/fixtures.ts';
import { USERS, mock } from '../lib/mock.ts';
import { decide, login, openMenu, topCard, topId, touchSwipe, trashReady, undoButton } from '../lib/ui.ts';

const { anna } = USERS;

const posts = (page: Page) => {
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/decisions') && r.method() !== 'GET') sent.push(r.method());
  });
  return sent;
};
const deleteButton = (page: Page) => page.getByRole('button', { name: /^Do kosza \(/ });

/** Przytrzymanie: kolejne `down` bez `up` to w przeglądarce powtórzenia (`repeat`). */
async function hold(page: Page, key: string, times = 12) {
  for (let i = 0; i < times; i++) {
    await page.keyboard.down(key);
    await page.waitForTimeout(200);
  }
  await page.keyboard.up(key);
}

for (const [name, key] of [['Usuń', 'Enter'], ['Usuń', 'Space'], ['Zostaw', 'Enter'], ['strzałka', 'ArrowLeft']]) {
  test(`holding ${key} (${name}) decides only once`, async ({ page }) => {
    const sent = posts(page);
    await login(page, anna);
    await trashReady(page);
    if (name === 'Usuń') await deleteButton(page).focus();
    if (name === 'Zostaw') await page.getByRole('button', { name: /^Zostaw \(/ }).focus();
    await hold(page, key);
    await page.waitForTimeout(500);
    expect(sent).toEqual(['POST']);
  });
}

for (const key of ['Enter', 'z']) {
  test(`holding ${key} (undo) reverts only one step`, async ({ page }) => {
    const sent = posts(page);
    await login(page, anna);
    for (let i = 0; i < 3; i++) await decide(page, 'right');
    await expect.poll(() => sent.length).toBe(3);
    if (key === 'Enter') await undoButton(page).focus();
    await hold(page, key);
    await page.waitForTimeout(500);
    expect(sent).toEqual(['POST', 'POST', 'POST', 'DELETE']);
  });
}

for (const kind of ['cancelled', 'failed'] as const) {
  test(`queued deletion ${kind}: lasting message, counter corrected, card offered again`, async ({ page }) => {
    await login(page, anna);
    const id = await decide(page, 'left');
    await expect(page.getByText(/^1 z \d+$/)).toBeVisible();
    await mock.config(kind === 'cancelled' ? { trashEnabled: false } : { rejectDelete: true });
    await page.waitForTimeout(20_000);
    await expect(page.getByText(kind === 'cancelled' ? /Anulowano usunięcie/ : /Nie udało się usunąć/)).toBeVisible();
    await expect(page.getByText(/^0 z \d+$/)).toBeVisible();
    if (kind === 'cancelled') await expect(page.getByText(/usuwanie zablokowane/)).toBeVisible();
    // wraca jako następna karta, nie podmienia tej w ręku
    await expect(topCard(page)).not.toHaveAttribute('data-id', id);
    await decide(page, 'right');
    await expect(topCard(page)).toHaveAttribute('data-id', id);
  });
}

test('trash disabled at boot: button looks blocked at once and recovers without reload', async ({ page, guard }) => {
  guard.allow(/status of 409/);
  await mock.config({ trashEnabled: false });
  await login(page, anna);
  await expect(deleteButton(page)).toHaveAttribute('aria-disabled', 'true');
  await mock.config({ trashEnabled: true });
  await expect(page.getByText(/usuwanie zablokowane/)).toHaveCount(0, { timeout: 15_000 });
  await expect(deleteButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  await decide(page, 'left');
  await expect(page.getByText(/anulowano/i)).toHaveCount(0);
});

for (const [width, height] of [[390, 844], [360, 640], [1280, 800]]) {
  test(`dragged card leaves the stage without being clipped (${width}×${height})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await login(page, anna);
    await trashReady(page);
    const card = (await topCard(page).boundingBox())!;
    const header = (await page.locator('header').boundingBox())!;
    const x = card.x + card.width / 2;
    const y = card.y + card.height / 2;
    const hit = (px: number, py: number) => page.evaluate(([a, b]) => {
      const el = document.elementFromPoint(a, b);
      return el?.closest('[data-testid="deck-card"]') ? 'card' : el?.closest('button') ? 'button' : 'other';
    }, [px, py]);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 30, y, { steps: 3 });
    await page.mouse.move(x + 40, y - 200, { steps: 5 });
    await expect.poll(() => hit(x + 40, header.y + header.height - 4)).toBe('card');
    await page.mouse.move(x + 40, y + 300, { steps: 5 });
    const button = (await deleteButton(page).boundingBox())!;
    await expect.poll(() => hit(button.x + button.width / 2, button.y + 20)).toBe('button');
    expect(await page.evaluate(() => {
      const root = document.scrollingElement!;
      return [root.scrollWidth - innerWidth, root.scrollHeight - innerHeight, root.scrollTop, root.scrollLeft];
    })).toEqual([0, 0, 0, 0]);
    await page.mouse.move(x, y, { steps: 3 });
    await page.mouse.up();
  });
}

for (const [width, height] of [[360, 640], [390, 844], [844, 390], [1280, 800]]) {
  test(`error message keeps header, caption and buttons free (${width}×${height})`, async ({ page, guard }) => {
    guard.allow(/status of 409/);
    await page.setViewportSize({ width, height });
    await mock.config({ trashEnabled: false });
    await login(page, anna);
    await trashReady(page);
    await page.keyboard.press('ArrowLeft');
    const toast = page.getByTestId('deck-toast');
    await expect(toast).toHaveClass(/error/);
    await page.waitForTimeout(400);
    const t = (await toast.boundingBox())!;
    // może leżeć na górze karty, ale nie na nagłówku, podpisie ani przyciskach, i nie łapie gestów
    const header = (await page.locator('header').boundingBox())!;
    expect(t.y).toBeGreaterThanOrEqual(header.y + header.height);
    for (const part of [page.getByTestId('deck-meta').locator('.meta-in'), ...await page.locator('.action').all()]) {
      const o = (await part.boundingBox())!;
      const overlap = Math.min(t.x + t.width, o.x + o.width) > Math.max(t.x, o.x)
        && Math.min(t.y + t.height, o.y + o.height) > Math.max(t.y, o.y);
      expect(overlap).toBe(false);
    }
    expect(await page.evaluate(([x, y]) => !document.elementFromPoint(x, y)?.closest('.alert'),
      [t.x + t.width / 2, t.y + t.height / 2])).toBe(true);
  });
}

test('failed undo while offline explains itself, stays, and works when back online', async ({ page, context, guard }) => {
  guard.allow(/ERR_INTERNET_DISCONNECTED/);
  await login(page, anna);
  const saved = page.waitForResponse((r) => r.url().endsWith('/decisions'));
  const id = await decide(page, 'left');
  await saved;
  await context.setOffline(true);
  await undoButton(page).click();
  const notice = page.getByText(/trafi do kosza/);
  await expect(notice).toBeVisible();
  await page.waitForTimeout(9000);
  await expect(notice).toBeVisible();
  await context.setOffline(false);
  await undoButton(page).click();
  await expect(topCard(page)).toHaveAttribute('data-id', id);
  await expect(page.getByText(/Nie cofnięto/)).toHaveCount(0);
  await expect.poll(() => mock.trashedIds()).toEqual([]);
});

test('previews of a removed account are not served from the browser cache', async ({ page, guard }) => {
  guard.allow(/status of 40[34]/);
  await login(page, anna);
  const src = (await topCard(page).locator('img').getAttribute('src'))!;
  const status = () => page.evaluate((url) => fetch(url).then((r) => r.status), src);
  expect(await status()).toBe(200);
  const menu = await openMenu(page);
  await menu.getByRole('button', { name: `Usuń konto ${anna.name}` }).click();
  await page.getByRole('button', { name: 'Usuń konto', exact: true }).click();
  await expect(page.getByText('Konto usunięte z urządzenia')).toBeVisible();
  expect(await status()).toBe(404);
  // także po przeładowaniu i przy pobraniu „byle z pamięci”
  await page.reload();
  expect(await page.evaluate((url) => fetch(url, { cache: 'force-cache' }).then((r) => r.status), src)).toBe(404);
});

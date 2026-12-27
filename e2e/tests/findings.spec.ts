// Regresje z niezależnego przeglądu: stara karta, pstryknięcie, zniknięte zasoby, toasty, fokus.
import { test, expect } from '../lib/fixtures.ts';
import { USERS, mock } from '../lib/mock.ts';
import { addAccount, cardReady, decide, login, openMenu, topCard, topId, touchSwipe, trashReady } from '../lib/ui.ts';

const { anna, jan } = USERS;
/** przeglądarka sama loguje każdą odpowiedź 404 */
const NOT_FOUND = /status of 404/;

test('account removed in another tab: the stale tab says so and leaves the account', async ({ page, context, guard }) => {
  await login(page, anna);
  await addAccount(page, jan);
  const other = await context.newPage();
  await other.goto('/');
  await cardReady(other);
  const menu = await openMenu(other);
  await menu.getByRole('button', { name: `Usuń konto ${jan.name}` }).click();
  await other.getByRole('button', { name: 'Usuń konto', exact: true }).click();
  await expect(other.getByText('Konto usunięte z urządzenia')).toBeVisible();

  guard.allow(NOT_FOUND);
  await page.bringToFront();
  await trashReady(page);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText(`Konto ${jan.name} zostało usunięte z tego urządzenia`)).toBeVisible();
  await expect(page.getByRole('button', { name: `Konta i ustawienia, aktywne: ${anna.name}` })).toBeVisible();
  await cardReady(page);
});

test('last account removed in another tab: the stale tab goes to the welcome screen', async ({ page, context, guard }) => {
  await login(page, anna);
  const other = await context.newPage();
  await other.goto('/');
  await cardReady(other);
  const menu = await openMenu(other);
  await menu.getByRole('button', { name: `Usuń konto ${anna.name}` }).click();
  await other.getByRole('button', { name: 'Usuń konto', exact: true }).click();
  await expect(other.getByRole('button', { name: 'Zaloguj się' })).toBeVisible();

  // po wylogowaniu ostatniego konta znika też ciasteczko urządzenia
  guard.allow(NOT_FOUND, /status of 40[13]/);
  await page.bringToFront();
  await trashReady(page);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Zaloguj się' })).toBeVisible();
  await expect(page.getByText(`Konto ${anna.name} zostało usunięte z tego urządzenia`)).toBeVisible();
});

test('a short quick flick does not trash; a long one does', async ({ page }) => {
  await login(page, anna);
  const id = await trashReady(page);
  const width = (await page.getByTestId('deck-stage').boundingBox())!.width;
  await touchSwipe(page, 'left', { fraction: 40 / width, stepMs: 8, steps: 4 });
  await page.waitForTimeout(6500);
  expect(await topId(page)).toBe(id);
  expect(await mock.trashCalls()).toEqual([]);
  await touchSwipe(page, 'left', { fraction: 100 / width, stepMs: 8, steps: 4 });
  await expect.poll(() => mock.trashedIds(), { timeout: 15_000 }).toEqual([id]);
});

test('photos removed outside the app are skipped without a decision', async ({ page, guard }) => {
  await mock.reset(12);
  guard.forget();
  // wszystko poza trzema pierwszymi kartami znika w Immich, zanim przeglądarka pobierze podglądy
  let shown = 0;
  let total = 0;
  await page.route('**/deck', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    if (!total && body.cards.length) {
      total = body.cards.length;
      shown = 3;
      const removed: string[] = body.cards.slice(shown).map((c: { id: string }) => c.id);
      guard.allow(NOT_FOUND);
      guard.removedByTest(removed);
      await mock.remove(removed);
    }
    await route.fulfill({ response, json: body });
  });
  await page.goto('/');
  await login(page, anna);
  for (let i = 0; i < 3; i++) await decide(page, 'right');
  await expect(page.getByTestId('deck-empty')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Nie udało się wczytać zdjęcia')).toHaveCount(0);
  await expect(page.getByText(new RegExp(`^${shown} z ${shown}$`))).toBeVisible();
  expect(total).toBeGreaterThan(shown);
  expect(await mock.trashCalls()).toEqual([]);
});

test('error toast sits below the header and does not block it', async ({ page, guard }) => {
  await login(page, anna);
  await trashReady(page);
  guard.allow(/status of 502/, /ERR_FAILED|Failed to load resource/);
  await page.route('**/decisions', (r) => r.abort());
  await page.keyboard.press('ArrowRight');
  const toast = page.getByTestId('deck-toast');
  await expect(toast).toBeVisible();
  await page.waitForTimeout(400);
  const header = (await page.locator('header').boundingBox())!;
  const box = (await toast.boundingBox())!;
  const meta = (await page.getByTestId('deck-meta').locator('.meta-in').boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(header.y + header.height);
  expect(box.y + box.height).toBeLessThan(meta.y);
});

test('no focus ring after touch, ring back with the keyboard', async ({ page }) => {
  await login(page, anna);
  const pill = page.getByRole('button', { name: /^Konta i ustawienia/ });
  const outline = (el: Element) => getComputedStyle(el).outlineStyle;
  await pill.tap();
  const close = page.getByRole('button', { name: 'Zamknij' });
  await expect(close).toBeVisible();
  expect(await close.evaluate(outline)).toBe('none');
  await close.tap();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await pill.evaluate(outline)).toBe('none');
  await pill.focus();
  await page.keyboard.press('Enter');
  await expect(close).toBeVisible();
  expect(await close.evaluate(outline)).toBe('solid');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await pill.evaluate(outline)).toBe('solid');
});

test('account button ends where the card ends on a wide screen', async ({ page }) => {
  await login(page, anna);
  for (const [width, height] of [[1024, 768], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => {
      const pill = (await page.getByRole('button', { name: /^Konta i ustawienia/ }).boundingBox())!;
      const card = (await topCard(page).boundingBox())!;
      return Math.abs(pill.x + pill.width - (card.x + card.width));
    }).toBeLessThanOrEqual(1);
  }
});

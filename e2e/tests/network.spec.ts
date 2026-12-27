import { test, expect } from '../lib/fixtures.ts';
import { USERS, mock } from '../lib/mock.ts';
import { cardReady, decide, fillLogin, login, screenshot, topCard, trashReady } from '../lib/ui.ts';

const { anna } = USERS;
const NETWORK_ERRORS = [/Failed to load resource/];

test('network drop: the card comes back after the current one, nothing is lost, recovers when online', async ({ page, context, guard }) => {
  guard.allow(...NETWORK_ERRORS);
  await login(page, anna);
  const id = await trashReady(page);
  await context.setOffline(true);
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('deck-toast')).toHaveClass(/error/);
  // karta na wierzchu nie zmienia się sama: nieudana wraca za nią
  await expect(topCard(page)).not.toHaveAttribute('data-id', id);
  const current = await trashReady(page);
  expect(current).not.toBe(id);
  await expect(page.getByText('Jesteś offline')).toBeVisible();
  await screenshot(page, 'offline');
  await context.setOffline(false);
  await expect(page.getByText('Jesteś offline')).toBeHidden();
  await expect(topCard(page)).toHaveAttribute('data-id', current);
  await decide(page, 'right');
  await expect(topCard(page)).toHaveAttribute('data-id', id);
  await decide(page, 'left');
  await expect.poll(() => mock.trashedIds(), { timeout: 15_000 }).toEqual([id]);
});

test('Immich down while swiping: pending deletes are sent after it returns', async ({ page, guard }) => {
  guard.allow(...NETWORK_ERRORS);
  await login(page, anna);
  const id = await decide(page, 'left');
  await mock.config({ down: true });
  // nowe usunięcie nie może przejść bez sprawdzenia kosza: karta wraca z komunikatem
  const next = await trashReady(page);
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('deck-toast')).toHaveClass(/error/);
  await expect(topCard(page)).not.toHaveAttribute('data-id', next);
  const current = await trashReady(page);
  await screenshot(page, 'immich-down-swipe');
  await page.waitForTimeout(6000);
  await mock.config({ down: false });
  await expect.poll(() => mock.trashedIds(), { timeout: 40_000 }).toEqual([id]);
  await expect(topCard(page)).toHaveAttribute('data-id', current);
  await decide(page, 'right');
  await expect(topCard(page)).toHaveAttribute('data-id', next);
});

test('Immich down at start: explanation with retry, then the deck', async ({ page, guard }) => {
  guard.allow(...NETWORK_ERRORS);
  await login(page, anna);
  await mock.config({ down: true });
  await page.reload();
  await expect(page.getByText('Immich jest nieosiągalny')).toBeVisible();
  await screenshot(page, 'immich-down');
  await mock.config({ down: false });
  await page.getByRole('button', { name: 'Spróbuj ponownie' }).click();
  await cardReady(page);
});

test('Immich down at login shows an error and login works afterwards', async ({ page, guard }) => {
  guard.allow(...NETWORK_ERRORS);
  await mock.config({ down: true });
  await page.goto('/');
  await fillLogin(page, anna);
  await expect(page.getByRole('alert')).toContainText('nieosiągalny');
  await mock.config({ down: false });
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await cardReady(page);
});

test('server never answers at start: error screen with retry instead of endless loading', async ({ page, guard }) => {
  guard.allow(...NETWORK_ERRORS);
  await page.route('**/api/accounts', () => {}, { times: 1 });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Spróbuj ponownie' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Spróbuj ponownie' }).click();
  await expect(page.getByRole('button', { name: 'Zaloguj się' })).toBeVisible();
});

test('decision recorded but the answer never arrives: user is told and the photo does not stay in trash', async ({ page, guard }) => {
  guard.allow(...NETWORK_ERRORS);
  await login(page, anna);
  const id = await trashReady(page);
  // serwer dostaje decyzję i ją wysyła, przeglądarka nie widzi odpowiedzi
  await page.route('**/decisions', async (route) => { await route.fetch(); }, { times: 1 });
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => mock.trashedIds(), { timeout: 12_000 }).toEqual([id]);
  await expect(page.getByTestId('deck-toast')).toHaveClass(/error/, { timeout: 20_000 });
  await expect(page.getByTestId('deck-toast')).toContainText('Nie zapisano');
  await expect.poll(() => mock.trashedIds(), { timeout: 20_000 }).toEqual([]);
  expect((await mock.assets()).some((a) => a.id === id)).toBe(true);
});

// Usuwanie tylko tego, co użytkownik widział i o czym zdecydował.
import type { Page, Route } from '@playwright/test';
import { test, expect } from '../lib/fixtures.ts';
import { USERS, mock } from '../lib/mock.ts';
import { addAccount, decide, expectActive, fillLogin, login, openMenu, switchTo, topCard, topId, touchSwipe, trashReady, undoButton } from '../lib/ui.ts';

const { anna, jan } = USERS;
// `page.route` nie widzi żądań service workera (i tak nie dotyka zdjęć)
test.use({ serviceWorkers: 'block' });
test.beforeEach(({ guard }) => guard.allow(/Service Worker registration blocked/));
const PREVIEW = '**/api/accounts/*/assets/*/preview';

const trashButton = (page: Page) => page.getByRole('button', { name: /^Do kosza \(/ });

/** Liczy żądania decyzji wychodzące z przeglądarki. */
function decisions(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/decisions')) sent.push(r.postDataJSON().assetId);
  });
  return sent;
}

/** Żaden sposób nie usuwa karty z wierzchu; potem czekamy dłużej niż okno cofnięcia. */
async function expectBlocked(page: Page, sent: string[]) {
  const id = await topId(page);
  await expect(trashButton(page)).toBeDisabled();
  // „zostaw” też: nie można uznać za przejrzane czegoś, czego nie widać
  await expect(page.getByRole('button', { name: /^Zostaw \(/ })).toBeDisabled();
  await page.keyboard.press('ArrowRight');
  await touchSwipe(page, 'right');
  await expect(page.locator('[data-testid="deck-card"][data-trash-ready]')).toHaveCount(0);
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('deck-toast')).toContainText('Poczekaj, aż zdjęcie się pojawi');
  await touchSwipe(page, 'left');
  await page.waitForTimeout(6500);
  expect(await topId(page)).toBe(id);
  expect(sent).toEqual([]);
  expect(await mock.trashCalls()).toEqual([]);
}

test('trash and keep are blocked while the preview is still loading', async ({ page }) => {
  const held: Route[] = [];
  let hold = true;
  await page.route(PREVIEW, (route) => void (hold ? held.push(route) : route.continue()));
  const sent = decisions(page);
  await page.goto('/');
  await page.getByLabel('E-mail').fill(anna.email);
  await page.getByLabel('Hasło', { exact: true }).fill(anna.password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(topCard(page)).toBeVisible();
  await expectBlocked(page, sent);

  hold = false;
  for (const route of held.splice(0)) await route.continue();
  const id = await decide(page, 'left', 'button');
  await expect.poll(() => mock.trashedIds(), { timeout: 15_000 }).toEqual([id]);
});

test('decisions are blocked when the preview failed to load, and work after reloading it', async ({ page, guard }) => {
  guard.allow(/Failed to load resource/);
  await page.route(PREVIEW, (route) => route.abort());
  const sent = decisions(page);
  await page.goto('/');
  await page.getByLabel('E-mail').fill(anna.email);
  await page.getByLabel('Hasło', { exact: true }).fill(anna.password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(topCard(page).getByText('Nie udało się wczytać zdjęcia')).toBeVisible();
  await expectBlocked(page, sent);

  await page.unroute(PREVIEW);
  await topCard(page).getByRole('button', { name: 'Wczytaj ponownie' }).click();
  const id = await decide(page, 'left');
  await expect.poll(() => mock.trashedIds(), { timeout: 15_000 }).toEqual([id]);
});

test('a photo that cannot be loaded can be skipped without marking it reviewed', async ({ page, guard }) => {
  guard.allow(/Failed to load resource/);
  await page.route(PREVIEW, (route) => route.abort());
  const sent = decisions(page);
  await page.goto('/');
  await page.getByLabel('E-mail').fill(anna.email);
  await page.getByLabel('Hasło', { exact: true }).fill(anna.password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  const id = await topId(page);
  await topCard(page).getByRole('button', { name: 'Pomiń' }).click();
  await expect(topCard(page)).not.toHaveAttribute('data-id', id);
  await expect(page.getByText(/^0 z \d+$/)).toBeVisible();
  await expect(undoButton(page)).toBeDisabled();
  expect(sent).toEqual([]);
  expect(await mock.trashCalls()).toEqual([]);
});

test('double click, double key press and double swipe delete one photo each', async ({ page }) => {
  const sent = decisions(page);
  await login(page, anna);
  const gestures = [
    () => trashButton(page).dblclick(),
    async () => {
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowLeft');
    },
    async () => {
      await touchSwipe(page, 'left', { stepMs: 0, steps: 4 });
      await touchSwipe(page, 'left', { stepMs: 0, steps: 4 });
    },
  ];
  const trashed: string[] = [];
  for (const gesture of gestures) {
    const id = await trashReady(page);
    // następne zdjęcia są już wczytane, więc przed drugim usunięciem chroni tylko blokada czasowa
    await expect(page.locator('[data-testid="deck-stage"] .card img.shown')).toHaveCount(3);
    await gesture();
    trashed.push(id);
    await expect(topCard(page)).not.toHaveAttribute('data-id', id);
    await trashReady(page);
    expect(sent).toEqual(trashed);
  }
  await expect.poll(() => mock.trashedIds(), { timeout: 15_000 }).toEqual([...trashed].sort());
  await page.waitForTimeout(6000);
  expect(await mock.trashedIds()).toEqual([...trashed].sort());
});

/** Czeka, aż serwer przyjmie decyzję (dopiero wtedy przeładowanie jej nie przerwie). */
async function decideSaved(page: Page, dir: 'left' | 'right') {
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/decisions'));
  const id = await decide(page, dir);
  expect((await saved).status()).toBe(201);
  return id;
}

test('undo still works after a reload: keep, sent delete and pending delete', async ({ page }) => {
  await login(page, anna);
  const kept = await decideSaved(page, 'right');
  const sentDelete = await decideSaved(page, 'left');
  await expect.poll(() => mock.trashedIds(), { timeout: 15_000 }).toEqual([sentDelete]);
  const pending = await decideSaved(page, 'left');
  await page.reload();

  await undoButton(page).click();
  await expect(topCard(page)).toHaveAttribute('data-id', pending);
  await page.waitForTimeout(6500);
  expect((await mock.trashCalls()).flatMap((c) => c.body.ids)).not.toContain(pending);

  await undoButton(page).click();
  await expect(topCard(page)).toHaveAttribute('data-id', sentDelete);
  await expect.poll(() => mock.trashedIds()).toEqual([]);
  await undoButton(page).click();
  await expect(topCard(page)).toHaveAttribute('data-id', kept);
  await expect(undoButton(page)).toBeDisabled();
});

test('undo after switching accounts reverts that account only', async ({ page }) => {
  await login(page, anna);
  const first = await decideSaved(page, 'right');
  const second = await decideSaved(page, 'left');
  await addAccount(page, jan);
  await expect(undoButton(page)).toBeDisabled();
  await switchTo(page, anna);

  await undoButton(page).click();
  await expect(topCard(page)).toHaveAttribute('data-id', second);
  await undoButton(page).click();
  await expect(topCard(page)).toHaveAttribute('data-id', first);
  await expect(undoButton(page)).toBeDisabled();
  await page.waitForTimeout(6500);
  expect(await mock.trashedIds()).toEqual([]);
});

test('removing an account cancels its unsent deletions', async ({ page }) => {
  await login(page, jan);
  await addAccount(page, anna);
  const id = await decideSaved(page, 'left');

  const menu = await openMenu(page);
  await menu.getByRole('button', { name: `Usuń konto ${anna.name}` }).click();
  await page.getByRole('button', { name: 'Usuń konto', exact: true }).click();
  await expect(page.getByText('Konto usunięte z urządzenia')).toBeVisible();
  // usunięcie konta zdążyło przed wysyłką (5 s); inaczej ten test niczego by nie dowodził
  expect(await mock.trashCalls()).toEqual([]);
  await page.waitForTimeout(8000);
  expect(await mock.trashCalls()).toEqual([]);
  expect((await mock.assets()).some((a) => a.id === id)).toBe(true);

  // po ponownym dodaniu konta nic nie czeka, a zdjęcie nie liczy się jako przejrzane
  // wybór pojedynczego konta jest zapamiętany, więc po dodaniu nie włącza się tryb na przemian
  const again = await openMenu(page);
  await again.getByRole('button', { name: 'Dodaj konto' }).click();
  await fillLogin(page, anna);
  await expectActive(page, anna);
  await expect(page.getByText(/^0 z \d+$/)).toBeVisible();
  await page.waitForTimeout(6500);
  expect(await mock.trashedIds()).toEqual([]);
});

// Zdarzenia asynchroniczne nie podmieniają karty, a komunikaty nie przechodzą między kontami (ocena, runda 4).
import type { Page, Route } from '@playwright/test';
import { test, expect } from '../lib/fixtures.ts';
import { USERS, mock } from '../lib/mock.ts';
import { addAccountMixed, decide, login, switchTo, topCard, topId, trashReady } from '../lib/ui.ts';

const { anna, jan } = USERS;
test.use({ serviceWorkers: 'block' });
test.beforeEach(({ guard }) => guard.allow(/Service Worker registration blocked/));
const DECISIONS = '**/api/accounts/*/decisions';

const failLate = (action: 'keep' | 'trash', ms = 3000) => async (route: Route) => {
  const body = route.request().postDataJSON();
  if (body.action !== action) return route.continue();
  await new Promise((r) => setTimeout(r, ms));
  await route.fulfill({ status: 502, json: { error: 'immich_unreachable' } });
};

for (const action of ['keep', 'trash'] as const) {
  test(`a late failure of "${action}" never changes the card on top`, async ({ page, guard }) => {
    guard.allow(/status of 502/);
    await login(page, anna);
    await page.route(DECISIONS, failLate(action), { times: 1 });
    const a = await decide(page, action === 'keep' ? 'right' : 'left');
    const b = await topId(page);
    const toast = page.getByTestId('deck-toast');
    await expect(toast).toContainText('będzie następne', { timeout: 10_000 });
    expect(await topId(page)).toBe(b);
    // komunikat nazywa zdjęcie; leży pod nagłówkiem i nie zasłania podpisu
    await expect(toast).toContainText('.jpg');
    await page.waitForTimeout(400);
    const box = (await toast.boundingBox())!;
    const header = (await page.locator('header').boundingBox())!;
    const caption = (await page.getByTestId('deck-meta').locator('.meta-in').boundingBox())!;
    expect(box.y, 'toast below the header').toBeGreaterThanOrEqual(header.y + header.height);
    expect(box.y + box.height, 'toast above the caption').toBeLessThanOrEqual(caption.y);
    await page.waitForTimeout(900);
    await decide(page, 'left');
    await expect.poll(() => mock.trashedIds(), { timeout: 15_000 }).toEqual([b]);
    // zdjęcie z nieudaną decyzją czeka jako następne
    await expect(topCard(page)).toHaveAttribute('data-id', a);
  });
}

test('an undo that fails keeps the card in hand, and a refill does not replace it', async ({ page, guard }) => {
  guard.allow(/status of 502/);
  await login(page, anna);
  for (let i = 0; i < 9; i++) await decide(page, 'right');
  await page.route('**/api/accounts/*/deck', async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await page.route('**/api/accounts/*/decisions/*', async (route) => {
    if (route.request().method() !== 'DELETE') return route.continue();
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({ status: 502, json: { error: 'immich_unreachable' } });
  });
  await decide(page, 'right');
  await decide(page, 'right');
  await page.getByRole('button', { name: /^Cofnij ostatnią decyzję/ }).click();
  const id = await topId(page);
  await expect(page.getByTestId('deck-toast')).toContainText('Nie udało się cofnąć');
  await page.waitForTimeout(2000);
  expect(await topId(page)).toBe(id);
});

test('after a 502 the banner with a retry button appears and goes away', async ({ page, guard }) => {
  guard.allow(/status of 502/);
  await login(page, anna);
  await trashReady(page);
  await mock.config({ down: true });
  await page.keyboard.press('ArrowLeft');
  const banner = page.getByRole('status').filter({ hasText: 'Immich jest chwilowo nieosiągalny' });
  await expect(banner).toBeVisible();
  await mock.config({ down: false });
  await banner.getByRole('button', { name: 'Spróbuj ponownie' }).click();
  await expect(banner).toHaveCount(0);
});

test('messages do not follow the user to another account', async ({ page, guard }) => {
  guard.allow(/status of 502/);
  await login(page, anna);
  await addAccountMixed(page, jan);
  await expect(page.getByText(`Zalogowano jako ${jan.name}`)).toBeVisible();
  await switchTo(page, anna);
  await expect(page.getByText(`Zalogowano jako ${jan.name}`)).toHaveCount(0);

  // błąd decyzji Anny przychodzi już po przełączeniu na Jana
  await page.route(DECISIONS, failLate('keep'), { times: 1 });
  await decide(page, 'right');
  await switchTo(page, jan);
  await page.waitForTimeout(3500);
  await expect(page.getByText(/Nie zapisano/)).toHaveCount(0);
  await switchTo(page, anna);
  await expect(page.getByText(/Nie zapisano decyzji o .+\.jpg/)).toBeVisible();
  await switchTo(page, jan);
  await expect(page.getByText(/Nie zapisano/)).toHaveCount(0);
});

test('an expired session is reported at the decision, with what happens to it', async ({ page, guard }) => {
  guard.allow(/status of 409/);
  await login(page, anna);
  const first = await decide(page, 'left');
  await page.waitForTimeout(2200); // sprawdzenie sesji jest pamiętane przez 2 s
  await mock.expire();
  await trashReady(page);
  const t0 = Date.now();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('heading', { name: 'Sesja wygasła' })).toBeVisible();
  expect(Date.now() - t0).toBeLessThan(3000);
  await expect(page.getByText(/Nie zapisano: .+\.jpg/)).toBeVisible();
  await expect(page.getByText(/po zalogowaniu/)).toBeVisible();
  await page.getByLabel('Hasło', { exact: true }).fill(anna.password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await trashReady(page);
  // tylko pierwsze zdjęcie (przyjęte przed wygaśnięciem) trafia do kosza
  await expect.poll(() => mock.trashedIds(), { timeout: 40_000 }).toEqual([first]);
});

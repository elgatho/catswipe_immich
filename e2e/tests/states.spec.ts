// Każdy ekran stanu: główne działanie widoczne w całości, także na małych i poziomych ekranach (ocena, runda 4).
import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../lib/fixtures.ts';
import { USERS, mock } from '../lib/mock.ts';

const { anna } = USERS;
const SIZES = [[320, 568], [360, 640], [640, 360], [844, 390]] as const;

async function fullyVisible(page: Page, button: Locator, label: string) {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => button.evaluate((el) => {
      const r = el.getBoundingClientRect();
      // cały prostokąt w oknie i nic go nie przykrywa ani nie przycina
      const points = [[r.left + r.width / 2, r.top + 2], [r.left + r.width / 2, r.bottom - 2], [r.left + 12, r.top + r.height / 2], [r.right - 12, r.top + r.height / 2]];
      const clear = points.every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
      return r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && clear;
    }), { message: `${label} at ${width}×${height}`, timeout: 4000 }).toBe(true);
  }
  await page.setViewportSize({ width: 412, height: 839 });
}

const texts = {
  'pl-PL': { email: 'E-mail', password: 'Hasło', signIn: 'Zaloguj się', again: 'Sprawdź ponownie', retry: 'Spróbuj ponownie', skip: 'Pomiń', filters: 'Filmy i ulubione możesz włączyć w menu.' },
  'en-US': { email: 'Email', password: 'Password', signIn: 'Sign in', again: 'Check again', retry: 'Try again', skip: 'Skip', filters: 'You can include videos and favorites in the menu.' },
};

for (const [locale, x] of Object.entries(texts)) {
  test.describe(locale, () => {
    test.use({ locale, serviceWorkers: 'block' });
    test.beforeEach(({ guard }) => guard.allow(/Service Worker registration blocked/, /status of (409|429|500)/, /Failed to load resource/));

    const signInButton = (page: Page) => page.getByRole('button', { name: x.signIn });
    async function signIn(page: Page) {
      await page.getByLabel(x.email).fill(anna.email);
      await page.getByLabel(x.password, { exact: true }).fill(anna.password);
      await signInButton(page).click();
    }
    const ready = (page: Page) => page.locator('[data-testid="deck-card"][data-trash-ready]').waitFor();

    test('welcome, server error and Immich down', async ({ page }) => {
      await page.goto('/');
      await fullyVisible(page, signInButton(page), 'welcome');
      await page.route('**/api/accounts', (r) => r.fulfill({ status: 500, json: { error: 'internal' } }), { times: 1 });
      await page.reload();
      await fullyVisible(page, page.getByRole('button', { name: x.retry }), 'server error');
      await page.getByRole('button', { name: x.retry }).click();
      await signIn(page);
      await ready(page);
      await mock.config({ down: true });
      await page.reload();
      await fullyVisible(page, page.getByRole('main').getByRole('button', { name: x.retry }), 'Immich down at start');
      await mock.config({ down: false });
    });

    test('deck error and expired session', async ({ page }) => {
      await page.route('**/api/accounts/*/deck', (r) => r.fulfill({ status: 429, json: { error: 'rate_limited' } }), { times: 1 });
      await page.goto('/');
      await signIn(page);
      const retry = page.getByTestId('deck-error').getByRole('button', { name: x.retry });
      await fullyVisible(page, retry, 'deck error');
      await retry.click();
      await ready(page);
      await page.waitForTimeout(2200);
      await mock.expire();
      await page.keyboard.press('ArrowLeft');
      await page.getByLabel(x.password, { exact: true }).waitFor();
      await fullyVisible(page, signInButton(page), 'expired session');
    });

    test('all reviewed', async ({ page }) => {
      await mock.reset(5);
      await page.goto('/');
      await signIn(page);
      const empty = page.getByTestId('deck-empty');
      for (let i = 0; i < 10; i++) {
        await expect(page.locator('[data-testid="deck-card"][data-trash-ready]').or(empty)).toBeVisible();
        if (await empty.isVisible()) break;
        const id = await page.getByTestId('deck-card').getAttribute('data-id');
        await page.keyboard.press('ArrowRight');
        await expect(page.locator(`[data-testid="deck-card"][data-id="${id}"]`)).toHaveCount(0);
      }
      await fullyVisible(page, empty.getByRole('button', { name: x.again }), 'all reviewed');
    });

    test('everything skipped', async ({ page }) => {
      await mock.reset(3);
      await page.route('**/api/accounts/*/assets/*/preview', (r) => r.abort());
      await page.goto('/');
      await signIn(page);
      const empty = page.getByTestId('deck-empty');
      const skip = page.getByTestId('deck-card').getByRole('button', { name: x.skip });
      for (let i = 0; i < 6; i++) {
        await expect(skip.or(empty)).toBeVisible();
        if (await empty.isVisible()) break;
        await skip.click();
      }
      await fullyVisible(page, empty.getByRole('button', { name: x.again }), 'skipped');
    });

    test('empty library', async ({ page }) => {
      await mock.reset(0);
      await page.goto('/');
      await signIn(page);
      await fullyVisible(page, page.getByTestId('deck-empty').getByRole('button', { name: x.again }), 'nothing');
      // bez licznika „0 z 0”, a w poziomie zostaje podpowiedź o filmach i ulubionych
      await expect(page.locator('header p')).toHaveCount(0);
      await page.setViewportSize({ width: 844, height: 390 });
      await expect(page.getByTestId('deck-empty').getByText(x.filters)).toBeVisible();
    });
  });
}

// Układ każdego ekranu i stanu, PL i EN, w ośmiu rozmiarach – oraz regresje układu z przeglądu.
import type { Page, Route } from '@playwright/test';
import { test, expect } from '../lib/fixtures.ts';
import { expectGoodLayout } from '../lib/geometry.ts';
import { USERS, mock } from '../lib/mock.ts';

const { anna, jan } = USERS;

const texts = {
  'pl-PL': {
    email: 'E-mail', password: 'Hasło', signIn: 'Zaloguj się', menu: /^Konta i ustawienia/, add: 'Dodaj konto',
    reset: /Przywróć do przeglądania|Resetuj|zostawion/i, remove: /^Usuń konto|z tego urządzenia/, cancel: 'Anuluj', close: 'Zamknij', retry: 'Spróbuj ponownie',
    pending: /czeka.*Immich/,
  },
  'en-US': {
    email: 'Email', password: 'Password', signIn: 'Sign in', menu: /^Accounts and settings/, add: 'Add account',
    reset: /reset|kept/i, remove: /^Remove/, cancel: 'Cancel', close: 'Close', retry: 'Try again',
    pending: /waiting for Immich/,
  },
};

for (const [locale, x] of Object.entries(texts)) {
  const lang = locale.slice(0, 2);

  test.describe(`układ ${lang}`, () => {
    test.use({ locale, serviceWorkers: 'block' });
    test.beforeEach(({ guard }) => guard.allow(/Service Worker registration blocked/, /status of \d+/, /Failed to load resource/));
    test.afterEach(async () => { await mock.config({ down: false, trashEnabled: true }); });

    const shot = (page: Page, name: string, options?: Parameters<typeof expectGoodLayout>[2]) => expectGoodLayout(page, `${lang}-${name}`, options);
    const fill = async (page: Page, user: typeof anna | typeof jan) => {
      await page.getByLabel(x.email).fill(user.email);
      await page.getByLabel(x.password, { exact: true }).fill(user.password);
      await page.getByRole('button', { name: x.signIn }).click();
    };
    const card = (page: Page) => page.getByTestId('deck-card');
    const painted = (page: Page) => expect(card(page).locator('img.shown')).toBeVisible();
    const ready = (page: Page) => page.locator('[data-testid="deck-card"][data-trash-ready]').waitFor();
    async function signIn(page: Page) {
      await page.goto('/');
      await fill(page, anna);
      await painted(page);
    }
    /** krótkie komunikaty zostają na ekranie na czas pomiarów */
    const holdToasts = (page: Page) => page.addInitScript(() => {
      const real = window.setTimeout.bind(window);
      window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) =>
        real(fn, (window as any).__hold && [1800, 2500, 2600, 3000, 5000, 6000].includes(ms!) ? 600_000 : ms, ...args)) as typeof window.setTimeout;
      (window as any).__hold = true;
    });

    test('logowanie, ładowanie i błędy', async ({ page }) => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route('**/api/accounts', async (r) => { await held; await r.continue(); }, { times: 1 });
      await page.goto('/');
      await shot(page, 'loading');
      release();
      await expect(page.getByRole('button', { name: x.signIn })).toBeVisible();
      await shot(page, 'welcome');
      await page.getByLabel(x.email).fill(anna.email);
      await page.getByLabel(x.password, { exact: true }).fill('wrong-password');
      await page.getByRole('button', { name: x.signIn }).click();
      await expect(page.getByRole('alert')).not.toBeEmpty();
      await shot(page, 'welcome-login-error');
      await mock.config({ down: true });
      await page.reload();
      await expect(page.getByRole('status').filter({ hasText: /Immich/ })).toBeVisible();
      await shot(page, 'welcome-immich-down');
      await mock.config({ down: false });
      await page.route('**/api/accounts', (r) => r.fulfill({ status: 500, json: { error: 'internal' } }), { times: 1 });
      await page.reload();
      await expect(page.getByRole('button', { name: x.retry })).toBeVisible();
      await shot(page, 'server-error');
    });

    test('talia, menu, dodawanie konta i potwierdzenia', async ({ page }) => {
      await signIn(page);
      await shot(page, 'deck-photo');
      await page.getByRole('button', { name: x.menu }).click();
      await shot(page, 'menu');
      const menu = page.getByRole('dialog');
      await menu.getByRole('button', { name: x.add }).click();
      await shot(page, 'add-account');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: x.menu }).click();
      await menu.locator('section').last().getByRole('button').first().click();
      await shot(page, 'confirm-reset');
      await page.getByRole('dialog').last().getByRole('button', { name: x.cancel }).click();
      await menu.locator('section').last().getByRole('button').last().click();
      await shot(page, 'confirm-remove');
    });

    test('film i zepsute zdjęcie', async ({ page }) => {
      const videoFirst = async (route: Route) => {
        const res = await route.fetch({ postData: { ...route.request().postDataJSON(), videos: true, count: 50 } });
        const body = await res.json();
        body.cards.sort((a: { type: string }, b: { type: string }) => Number(b.type === 'video') - Number(a.type === 'video'));
        await route.fulfill({ response: res, json: body });
      };
      await page.route('**/api/accounts/*/deck', videoFirst);
      await page.goto('/');
      await fill(page, anna);
      await expect(card(page).locator('video')).toBeAttached();
      await page.waitForTimeout(1000);
      await shot(page, 'deck-video');
      await page.unroute('**/api/accounts/*/deck');
      await page.route('**/api/accounts/*/assets/*/preview*', (r) => r.fulfill({ status: 500, body: '' }));
      await page.reload();
      await expect(card(page).locator('.failed')).toBeVisible();
      await shot(page, 'deck-broken-image');
    });

    // osobne testy: nowa biblioteka atrapy to nowe identyfikatory, a strażnik porównuje je na końcu
    test('koniec zdjęć', async ({ page }) => {
      await mock.reset(4);
      await signIn(page);
      const empty = page.getByTestId('deck-empty');
      for (let i = 0; i < 10; i++) {
        await expect(page.locator('[data-testid="deck-card"][data-trash-ready]').or(empty)).toBeVisible();
        if (await empty.isVisible()) break;
        const id = await card(page).getAttribute('data-id');
        await page.keyboard.press('ArrowRight');
        await expect(page.locator(`[data-testid="deck-card"][data-id="${id}"]`)).toHaveCount(0);
      }
      await expect(empty).toBeVisible();
      await shot(page, 'end-screen');
    });

    test('pusta biblioteka', async ({ page }) => {
      await mock.reset(0);
      await page.goto('/');
      await fill(page, anna);
      await expect(page.getByTestId('deck-empty')).toBeVisible();
      await shot(page, 'empty-library');
    });

    test('błąd talii i wygasła sesja', async ({ page }) => {
      await page.route('**/api/accounts/*/deck', (r) => r.fulfill({ status: 429, json: { error: 'rate_limited' } }), { times: 1 });
      await page.goto('/');
      await fill(page, anna);
      await expect(page.getByTestId('deck-error')).toBeVisible();
      await shot(page, 'deck-error');
      await page.reload();
      await ready(page);
      await mock.expire();
      await page.keyboard.press('ArrowLeft');
      await expect(page.getByLabel(x.password, { exact: true })).toBeVisible();
      await shot(page, 'expired-session');
    });

    test('Immich nie działa, offline i wyłączony kosz', async ({ page }) => {
      await signIn(page);
      await page.context().setOffline(true);
      await expect(page.locator('.banner')).toBeVisible();
      await shot(page, 'offline');
      await page.context().setOffline(false);
      await mock.config({ down: true });
      await page.reload();
      await expect(page.getByRole('main').getByRole('button', { name: x.retry })).toBeVisible();
      await shot(page, 'immich-down-at-start');
      await mock.config({ down: false, trashEnabled: false });
      await page.reload();
      await painted(page);
      await expect(page.locator('.banner')).toBeVisible();
      await shot(page, 'trash-disabled');
    });

    test('krótkie komunikaty', async ({ page }) => {
      await holdToasts(page);
      await signIn(page);
      await shot(page, 'toast-trash', {
        before: async () => { await ready(page); await page.keyboard.press('ArrowLeft'); await expect(page.getByTestId('deck-toast')).toBeVisible(); },
        after: async () => { await page.keyboard.press('z'); await page.waitForTimeout(200); },
      });
      await page.route('**/api/accounts/*/decisions', (r) => r.fulfill({ status: 500, json: { error: 'internal' } }));
      await shot(page, 'toast-error', {
        before: async () => { await ready(page); await page.keyboard.press('ArrowRight'); await expect(page.getByTestId('deck-toast')).toBeVisible(); },
      });
      await page.unroute('**/api/accounts/*/decisions');
      // „przejrzane zdjęcia wrócą”, „konto dodane”, „konto usunięte”
      await page.reload();
      await painted(page);
      const menu = page.getByRole('dialog');
      await page.getByRole('button', { name: x.menu }).click();
      await menu.locator('section').last().getByRole('button').first().click();
      await menu.last().locator('button').last().click();
      await painted(page);
      await expect(page.getByTestId('deck-toast')).toBeVisible();
      await shot(page, 'toast-reset');
      await page.getByRole('button', { name: x.menu }).click();
      await menu.getByRole('button', { name: x.add }).click();
      await fill(page, jan);
      await painted(page);
      await expect(page.getByTestId('deck-toast')).toBeVisible();
      await shot(page, 'toast-account-added');
      // usuwanie konta wymaga wybrania jednego konta (w trybie na przemian przycisku nie ma)
      await page.getByRole('button', { name: x.menu }).click();
      await menu.getByRole('button', { name: new RegExp(jan.email) }).click();
      await painted(page);
      for (let left = 2; left > 0; left--) {
        await page.getByRole('button', { name: x.menu }).click();
        await menu.locator('section').last().getByRole('button').last().click();
        await menu.last().locator('button').last().click();
        await expect(menu).toHaveCount(0);
        await expect(page.getByTestId('deck-toast')).toBeVisible();
        await shot(page, left === 2 ? 'toast-account-removed' : 'toast-last-account-removed');
      }
    });

    test('wiele komunikatów, zaległe usunięcia i baner: jeden niski obszar, karta zostaje', async ({ page, guard }) => {
      await signIn(page);
      const trash = async () => {
        await ready(page);
        const id = (await card(page).getAttribute('data-id'))!;
        await page.keyboard.press('ArrowLeft');
        await expect(page.locator(`[data-testid="deck-card"][data-id="${id}"]`)).toHaveCount(0);
        return id;
      };
      // trzy różne powody odmowy = trzy komunikaty
      for (const flags of [{ isFavorite: true }, { visibility: 'archive' as const }, { isTrashed: true }]) {
        const id = await trash();
        await mock.patch([id], flags);
        guard.changedByTest([id]);
      }
      await expect(page.locator('.summary')).toContainText('3', { timeout: 30_000 });
      await shot(page, 'notices-many');
      const area = async () => (await page.getByTestId('notice-area').boundingBox())!.height;
      await page.setViewportSize({ width: 640, height: 360 });
      expect(await area()).toBeLessThanOrEqual(49);
      await page.locator('.summary .open').click();
      await shot(page, 'notices-sheet');
      await page.getByRole('dialog').getByRole('button', { name: x.close }).click();
      // Immich przestaje działać w czasie, gdy usunięcie czeka
      await page.setViewportSize({ width: 412, height: 839 });
      await trash();
      await mock.config({ down: true });
      await expect(page.locator('.banner')).toContainText(x.pending, { timeout: 30_000 });
      await shot(page, 'notices-pending');
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect(page.locator('.banner .sub')).toBeVisible({ timeout: 15_000 });
      for (const [width, height] of [[320, 568], [640, 360]] as const) {
        await page.setViewportSize({ width, height });
        expect(await area()).toBeLessThanOrEqual(97);
        expect((await card(page).boundingBox())!.height).toBeGreaterThanOrEqual(140);
      }
      await shot(page, 'banner-and-notices');
      await mock.config({ down: false });
    });

    test('za mało miejsca na zdjęcie: kosz zablokowany', async ({ page }) => {
      await signIn(page);
      await ready(page);
      await page.setViewportSize({ width: 320, height: 300 });
      await expect(page.locator('.cramped')).toBeVisible();
      await expect(page.locator('.action.trash')).toBeDisabled();
      const calls: string[] = [];
      page.on('request', (r) => r.method() === 'POST' && r.url().endsWith('/decisions') && calls.push(r.url()));
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(500);
      expect(calls).toEqual([]);
      await page.setViewportSize({ width: 412, height: 839 });
      await expect(page.locator('.action.trash')).toBeEnabled();
    });
  });
}

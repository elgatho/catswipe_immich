import { test, expect } from '../lib/fixtures.ts';
import { USERS, mock } from '../lib/mock.ts';
import { cardReady, decide, fillLogin, login, screenshot } from '../lib/ui.ts';

const { anna } = USERS;

test('expired session: re-login screen, pending delete is sent afterwards', async ({ page, guard }) => {
  guard.allow(/status of 401/, /status of 403/);
  await login(page, anna);
  const id = await decide(page, 'left');
  await mock.expire();
  await expect(page.getByText('Sesja wygasła').first()).toBeVisible({ timeout: 20_000 }).catch(async () => {
    // bez kolejnego żądania aplikacja nie wie o wygaśnięciu: przeładowanie
    await page.reload();
    await expect(page.getByText('Sesja wygasła').first()).toBeVisible();
  });
  await screenshot(page, 'session-expired');
  expect(await mock.trashedIds()).toEqual([]);
  await expect(page.getByLabel('E-mail')).toHaveValue(anna.email);
  await fillLogin(page, anna);
  await cardReady(page);
  await expect.poll(() => mock.trashedIds(), { timeout: 40_000 }).toEqual([id]);
  await decide(page, 'right');
});

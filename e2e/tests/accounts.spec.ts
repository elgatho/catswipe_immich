import { test, expect } from '../lib/fixtures.ts';
import { USERS, mock } from '../lib/mock.ts';
import { addAccount, cardReady, decide, fillLogin, login, openMenu, screenshot, switchTo, topId } from '../lib/ui.ts';

const { anna, jan } = USERS;

test('wrong password shows an error', async ({ page, guard }) => {
  guard.allow(/status of 401/);
  await page.goto('/');
  await screenshot(page, 'welcome');
  await fillLogin(page, { ...anna, password: 'nope' });
  await expect(page.getByRole('alert')).toContainText('Nieprawidłowy e-mail lub hasło');
});

test('two accounts: add, switch, reload, remove; each sees only own photos', async ({ page, browser, baseURL }) => {
  await login(page, anna);
  await screenshot(page, 'deck');
  await openMenu(page);
  await screenshot(page, 'menu');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await addAccount(page, jan);
  const owner = new Map((await mock.assets()).map((a) => [a.id, a.ownerId]));
  const users = new Map((await mock.state()).users.map((u) => [u.email, u.id]));
  expect(owner.get(await topId(page))).toBe(users.get(jan.email));

  await switchTo(page, anna);
  expect(owner.get(await topId(page))).toBe(users.get(anna.email));
  await decide(page, 'right');

  // aktywne konto i lista przeżywają przeładowanie
  await page.reload();
  await cardReady(page);
  expect(owner.get(await topId(page))).toBe(users.get(anna.email));
  const menu = await openMenu(page);
  await expect(menu.getByRole('button', { name: new RegExp(jan.email) })).toBeVisible();

  // inne urządzenie nie widzi tych kont
  const other = await browser.newContext({ baseURL, locale: 'pl-PL' });
  const otherPage = await other.newPage();
  await otherPage.goto('/');
  await expect(otherPage.getByRole('button', { name: 'Zaloguj się' })).toBeVisible();
  await other.close();

  await menu.getByRole('button', { name: `Usuń konto ${anna.name}` }).click();
  await page.getByRole('button', { name: 'Usuń konto', exact: true }).click();
  await expect(page.getByRole('button', { name: `Konta i ustawienia, aktywne: ${jan.name}` })).toBeVisible();
  await cardReady(page);
  await page.reload();
  await cardReady(page);
  expect((await (await page.request.get('/api/accounts')).json() as unknown[]).length).toBeLessThanOrEqual(1);
});

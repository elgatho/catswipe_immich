import { test, expect } from '../lib/fixtures.ts';
import { USERS, mock } from '../lib/mock.ts';
import { cardReady, decide, login, openMenu } from '../lib/ui.ts';

const { anna, jan } = USERS;

test('partner assets and other devices are refused by the API', async ({ page, browser, baseURL, guard }) => {
  guard.allow(/status of 403/, /status of 404/);
  await login(page, anna);
  const { users } = await mock.state();
  const janId = users.find((u) => u.email === jan.email)!.id;
  const partner = (await mock.assets()).find((a) => a.ownerId === janId && a.visibility === 'timeline')!.id;
  const account = await page.evaluate(async () => (await (await fetch('/api/accounts')).json())[0].id as string);

  const statuses = await page.evaluate(async ({ account, partner }) => {
    const base = `/api/accounts/${account}`;
    const post = (action: string) => fetch(`${base}/decisions`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ assetId: partner, action }),
    });
    // ?probe – strażnik testów nie traktuje tego jako zasobu pokazanego użytkownikowi
    return [(await post('trash')).status, (await post('keep')).status, (await fetch(`${base}/assets/${partner}/preview?probe`)).status];
  }, { account, partner });
  expect(statuses).toEqual([403, 403, 403]);

  const other = await browser.newContext({ baseURL, locale: 'pl-PL' });
  const otherPage = await other.newPage();
  await login(otherPage, jan);
  expect(await otherPage.evaluate(async (id) => (await fetch(`/api/accounts/${id}`, { method: 'DELETE' })).status, account)).toBe(404);
  await other.close();

  const cookie = (await page.context().cookies()).find((c) => c.name === 'catswipe_device')!;
  expect([cookie.httpOnly, cookie.secure, cookie.sameSite]).toEqual([true, true, 'Strict']);
  await page.waitForTimeout(6000);
  expect(await mock.trashCalls()).toEqual([]);
});

test('service worker caches the shell only, never /api', async ({ page, context, guard }) => {
  guard.allow(/ERR_INTERNET_DISCONNECTED/);
  await login(page, anna);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await cardReady(page);
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  for (let i = 0; i < 8; i++) await decide(page, 'right');
  await openMenu(page);

  const cached = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) urls.push(new URL(r.url).pathname);
    return urls;
  });
  expect(cached).toContain('/index.html');
  expect(cached.filter((p) => p.startsWith('/api'))).toEqual([]);

  // powłoka otwiera się bez sieci
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Spróbuj ponownie' })).toBeVisible();
  await context.setOffline(false);
});

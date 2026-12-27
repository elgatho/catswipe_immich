import { test, expect } from '../lib/fixtures.ts';
import { USERS, mock } from '../lib/mock.ts';
import { addAccountMixed, cardReady, decide, login, openMenu, switchTo, topId, undoButton } from '../lib/ui.ts';

const { anna, jan } = USERS;

test('two accounts alternate; decisions and undo go to the owner; choice survives reload', async ({ page }) => {
  await login(page, anna);
  await addAccountMixed(page, jan);
  await cardReady(page);
  const owner = new Map((await mock.assets()).map((a) => [a.id, a.ownerId]));
  const users = new Map((await mock.state()).users.map((u) => [u.id, u.name]));
  const ownerOfTop = async () => users.get(owner.get(await topId(page))!)!;

  const order: string[] = [];
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) {
    await cardReady(page);
    order.push(await ownerOfTop());
    await expect(page.getByTestId('deck-owner')).toContainText(order[i]);
    ids.push(await decide(page, i < 2 ? 'left' : 'right'));
  }
  expect(order[0]).not.toBe(order[1]);
  expect(order).toEqual([order[0], order[1], order[0], order[1]]);
  // każde usunięcie idzie z sesji właściciela
  await expect.poll(async () => (await mock.trashCalls()).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  for (const call of await mock.trashCalls()) {
    for (const id of call.body.ids as string[]) expect(call.userId).toBe(owner.get(id));
  }

  await undoButton(page).click();
  await expect.poll(() => topId(page)).toBe(ids[3]);

  await page.reload();
  await cardReady(page);
  await expect(page.getByRole('button', { name: /^Konta i ustawienia, na przemian:/ })).toBeVisible();

  await switchTo(page, anna);
  await expect(page.getByTestId('deck-owner')).toHaveCount(0);
  const menu = await openMenu(page);
  await menu.getByRole('button', { name: /^Wszystkie na przemian/ }).click();
  await expect(page.getByTestId('deck-owner')).toBeVisible();
});

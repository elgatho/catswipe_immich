import { test, expect } from '../lib/fixtures.ts';
import { USERS, mock } from '../lib/mock.ts';
import { decide, login, screenshot, topCard, undoButton } from '../lib/ui.ts';

const { anna } = USERS;

test('undo before the delay: nothing is sent to Immich', async ({ page }) => {
  await login(page, anna);
  const id = await decide(page, 'left', 'touch');
  const toastUndo = page.getByTestId('deck-toast').getByRole('button', { name: 'Cofnij' });
  await expect(toastUndo).toBeVisible();
  await screenshot(page, 'toast-undo');
  await toastUndo.click();
  await expect(topCard(page)).toHaveAttribute('data-id', id);
  await page.waitForTimeout(6500);
  expect(await mock.trashCalls()).toEqual([]);
  expect(await mock.trashedIds()).toEqual([]);
});

test('undo after the delay restores from the Immich trash', async ({ page }) => {
  await login(page, anna);
  const id = await decide(page, 'left', 'button');
  await expect.poll(() => mock.trashedIds(), { timeout: 15_000 }).toEqual([id]);
  await undoButton(page).click();
  await expect(topCard(page)).toHaveAttribute('data-id', id);
  await expect.poll(() => mock.trashedIds()).toEqual([]);
});

test('key Z undoes trash and keep, several steps back', async ({ page }) => {
  await login(page, anna);
  const first = await decide(page, 'right');
  const second = await decide(page, 'left');
  await page.keyboard.press('z');
  await expect(topCard(page)).toHaveAttribute('data-id', second);
  await page.keyboard.press('z');
  await expect(topCard(page)).toHaveAttribute('data-id', first);
  await page.waitForTimeout(6500);
  expect(await mock.trashedIds()).toEqual([]);
  await page.reload();
  await expect(page.getByText(/^0 z \d+$/)).toBeVisible();
});

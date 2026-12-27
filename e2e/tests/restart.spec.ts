import { test, expect } from '../lib/fixtures.ts';
import { USERS, mock } from '../lib/mock.ts';
import { restartApp, target } from '../lib/target.ts';
import { cardReady, decide, login, undoButton } from '../lib/ui.ts';

const { anna } = USERS;

test('restart with a pending delete: it is still sent, session and history survive', async ({ page, guard }) => {
  test.skip(!target.canRestart, 'set E2E_RESTART_CMD');
  guard.allow(/Failed to load resource/);
  await login(page, anna);
  const id = await decide(page, 'left');
  expect(await mock.trashCalls()).toEqual([]);
  await restartApp();
  await expect.poll(() => mock.trashedIds(), { timeout: 20_000 }).toEqual([id]);

  // ta sama karta w przeglądarce działa dalej
  await decide(page, 'right');
  await undoButton(page).click();
  await page.reload();
  await cardReady(page);
  await expect(page.getByText(/^1 z \d+$/)).toBeVisible();
});

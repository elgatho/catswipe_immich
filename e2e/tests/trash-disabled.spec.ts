import { test, expect } from '../lib/fixtures.ts';
import { USERS, mock } from '../lib/mock.ts';
import { cardReady, decide, login, screenshot, topCard, topId, touchSwipe, trashReady } from '../lib/ui.ts';

const { anna } = USERS;

test('trash disabled: banner, deleting is blocked, keeping works', async ({ page, guard }) => {
  guard.allow(/status of 409/);
  await mock.config({ trashEnabled: false });
  await login(page, anna);
  await expect(page.getByText('Kosz w Immich jest wyłączony')).toBeVisible();
  const id = await trashReady(page);
  await touchSwipe(page, 'left');
  await expect(page.getByTestId('deck-toast')).toHaveClass(/error/);
  await expect(topCard(page)).toHaveAttribute('data-id', id);
  // dymek nie powtarza tego, co już mówi baner
  await expect(page.getByTestId('deck-toast')).toContainText('Nie zapisano.');
  await expect(page.getByTestId('deck-toast')).not.toContainText('wyłączony');
  await screenshot(page, 'trash-disabled');
  // ikona i tekst banera są wyśrodkowane razem, ikona nie ucieka do lewej krawędzi
  for (const width of [360, 390]) {
    await page.setViewportSize({ width, height: 780 });
    const gaps = await page.getByTestId('notice-area').locator('.banner .line').evaluate((line) => {
      const icon = line.querySelector('.ico')!.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(line.lastChild!);
      const first = text.getClientRects()[0]!;
      const box = line.closest('.banner')!.getBoundingClientRect();
      return { iconToText: first.left - icon.right, skew: (icon.left - box.left) - (box.right - first.right) };
    });
    expect(gaps.iconToText, `${width}`).toBeGreaterThanOrEqual(0);
    expect(gaps.iconToText, `${width}`).toBeLessThan(16);
    expect(Math.abs(gaps.skew), `${width}`).toBeLessThan(16);
  }
  await page.setViewportSize({ width: 412, height: 839 });
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(6500);
  expect(await topId(page)).toBe(id);
  expect(await mock.trashCalls()).toEqual([]);
  expect((await mock.assets()).some((a) => a.id === id)).toBe(true);
  await decide(page, 'right');
});

test('trash disabled after the swipe but before sending: deletion is cancelled, the photo returns to the deck', async ({ page }) => {
  // mała biblioteka: da się przejść całą talię i pokazać, że zdjęcie do niej wróciło
  await mock.reset(12);
  await login(page, anna);
  const id = await decide(page, 'left');
  await mock.config({ trashEnabled: false });
  await expect(page.getByText(/Anulowano usunięcie – IMG_\d+\.jpg zostaje w bibliotece\./)).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(2000);
  expect(await mock.trashCalls()).toEqual([]);
  expect((await mock.assets()).some((a) => a.id === id)).toBe(true);

  // ponowne włączenie kosza niczego nie wysyła: usunięcie zostało anulowane
  await mock.config({ trashEnabled: true });
  await page.waitForTimeout(12_000);
  expect(await mock.trashCalls()).toEqual([]);

  await page.reload();
  await expect(page.getByText(/^0 z \d+$/)).toBeVisible();
  const seen: string[] = [];
  while (!seen.includes(id)) seen.push(await decide(page, 'right'));
  expect(await mock.trashedIds()).toEqual([]);
});

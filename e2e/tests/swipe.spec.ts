import { test, expect } from '../lib/fixtures.ts';
import { USERS, mock } from '../lib/mock.ts';
import { cardReady, cdp, decide, login, screenshot, topCard, topId, touchSwipe, trashReady, type How } from '../lib/ui.ts';

const { anna } = USERS;

test('swipe by touch, buttons and keys: left trashes (without force), right keeps', async ({ page }) => {
  await login(page, anna);
  const trashed: string[] = [];
  const kept: string[] = [];
  for (const how of ['touch', 'button', 'key'] as How[]) {
    trashed.push(await decide(page, 'left', how));
    kept.push(await decide(page, 'right', how));
  }
  // nic nie idzie do Immich przed upływem czasu na cofnięcie
  expect(await mock.trashCalls()).toEqual([]);
  await expect.poll(() => mock.trashedIds(), { timeout: 15_000 }).toEqual([...trashed].sort());
  const sent = (await mock.trashCalls()).flatMap((c) => c.body.ids as string[]);
  expect(sent.filter((id) => kept.includes(id))).toEqual([]);

  await page.reload();
  await cardReady(page);
  await expect(page.getByText(/^6 z \d+$/)).toBeVisible();
});

test('a short slow drag returns the card; mid-drag shows the stamp', async ({ page }) => {
  await login(page, anna);
  const id = await topId(page);
  await touchSwipe(page, 'left', { fraction: 0.2, stepMs: 60 });
  await page.waitForTimeout(600);
  expect(await topId(page)).toBe(id);

  const box = (await topCard(page).boundingBox())!;
  const session = await cdp(page);
  const y = box.y + box.height / 2;
  const x = box.x + box.width / 2;
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 6; i++) {
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - i * 22, y }] });
    await page.waitForTimeout(30);
  }
  await screenshot(page, 'swipe-trash');
  await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await page.waitForTimeout(600);
  expect(await topId(page)).toBe(id);
});

test('near-vertical and L-shaped drags decide nothing', async ({ page }) => {
  await login(page, anna);
  const id = await trashReady(page);
  const box = (await topCard(page).boundingBox())!;
  const session = await cdp(page);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 4;
  const drag = async (path: [number, number][], stepMs: number) => {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (const [dx, dy] of path) {
      await page.waitForTimeout(stepMs);
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx, y: y + dy }] });
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const line = (dx: number, dy: number) => [1, 2, 3, 4, 5, 6, 7, 8].map((i): [number, number] => [(dx * i) / 8, (dy * i) / 8]);
  // długi i szybki ruch prawie pionowy, w obie strony
  await drag(line(-115, 350), 8);
  await drag(line(150, 350), 40);
  // w dół i szarpnięcie w bok
  await drag([...line(0, 120), [-70, 120], [-200, 120]], 8);
  // zaczęty poziomo, ale kończy ukośnie
  await drag([[-30, 0], [-90, 60], [-170, 200]], 40);
  await page.waitForTimeout(6500);
  expect(await topId(page)).toBe(id);
  expect(await mock.trashCalls()).toEqual([]);
  await expect(page.getByText(/^0 z \d+$/)).toBeVisible();
});

test('a second finger off the card cancels the swipe', async ({ page }) => {
  await login(page, anna);
  const id = await trashReady(page);
  const card = (await topCard(page).boundingBox())!;
  const stage = (await page.getByTestId('deck-stage').boundingBox())!;
  const a = { id: 1, x: card.x + card.width / 2, y: card.y + card.height / 2 };
  const b = { id: 2, x: stage.x + 20, y: stage.y + stage.height - 6 };
  // punkt naprawdę leży na scenie, ale poza kartą
  expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.getAttribute('data-testid'), [b.x, b.y])).toBe('deck-stage');
  const session = await cdp(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: typeof a[]) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints });
  await send('touchStart', [a]);
  for (let i = 1; i <= 4; i++) await send('touchMove', [{ ...a, x: a.x - i * 40 }]);
  await send('touchStart', [{ ...a, x: a.x - 160 }, b]);
  await send('touchMove', [{ ...a, x: a.x - 250 }, b]);
  await send('touchEnd', []);
  await page.waitForTimeout(6500);
  expect(await topId(page)).toBe(id);
  expect(await mock.trashCalls()).toEqual([]);
  await expect(page.getByText(/^0 z \d+$/)).toBeVisible();
});

test('exhausting a small library shows every photo once and an empty state', async ({ page }) => {
  await mock.reset(30);
  await login(page, anna);
  const eligible = (await mock.assets()).filter((a) => a.ownerId && a.type === 'IMAGE' && a.visibility === 'timeline' && !a.isFavorite);
  const owner = (await mock.state()).users.find((u) => u.email === anna.email)!.id;
  const mine = eligible.filter((a) => a.ownerId === owner).map((a) => a.id).sort();

  const seen: string[] = [];
  for (let i = 0; i < mine.length; i++) seen.push(await decide(page, 'right'));
  await expect(page.getByTestId('deck-empty')).toBeVisible();
  await screenshot(page, 'empty');
  expect([...seen].sort()).toEqual(mine);
});

test('burst of 30 swipes: nothing lost, nothing repeated', async ({ page }) => {
  await login(page, anna);
  const trashed: string[] = [];
  const all: string[] = [];
  // tak szybko, jak aplikacja pozwala: gest, gdy tylko karta to sygnalizuje
  for (let i = 0; i < 30; i++) {
    const left = i % 3 !== 0;
    const id = await trashReady(page);
    if (i % 2) await page.keyboard.press(left ? 'ArrowLeft' : 'ArrowRight');
    else await page.getByRole('button', { name: left ? /^Do kosza \(/ : /^Zostaw \(/ }).click();
    await expect(topCard(page)).not.toHaveAttribute('data-id', id);
    all.push(id);
    if (left) trashed.push(id);
  }
  expect(new Set(all).size).toBe(30);
  await expect.poll(() => mock.trashedIds(), { timeout: 20_000 }).toEqual([...trashed].sort());

  await page.reload();
  await cardReady(page);
  await expect(page.getByText(/^30 z \d+$/)).toBeVisible();
  for (let i = 0; i < 20; i++) expect(all).not.toContain(await decide(page, 'right'));
});

test('burst of 30 touch swipes: nothing lost, nothing repeated', async ({ page }) => {
  await login(page, anna);
  const all: string[] = [];
  for (let i = 0; i < 30; i++) {
    const id = await trashReady(page);
    await touchSwipe(page, 'left', { stepMs: 0, steps: 4 });
    await expect(topCard(page)).not.toHaveAttribute('data-id', id);
    all.push(id);
  }
  expect(new Set(all).size).toBe(30);
  await expect.poll(() => mock.trashedIds(), { timeout: 20_000 }).toEqual([...all].sort());
});

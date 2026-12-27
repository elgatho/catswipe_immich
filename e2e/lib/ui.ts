import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type CDPSession, type Page } from '@playwright/test';
import type { User } from './mock.ts';

const shots = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../docs/reviews/t4');

export const topCard = (page: Page) => page.getByTestId('deck-card');
export const topId = async (page: Page) => (await topCard(page).getAttribute('data-id'))!;

/**
 * Czeka, aż aplikacja przyjmie usunięcie karty z wierzchu (zdjęcie namalowane i minęła blokada
 * po zmianie karty). Wcześniejszy gest jest celowo ignorowany. „Zostaw” wymaga namalowanego
 * zdjęcia, więc czekanie na ten sam sygnał wystarcza też dla niego.
 */
export async function trashReady(page: Page): Promise<string> {
  const card = page.locator('[data-testid="deck-card"][data-trash-ready]');
  // `waitFor` reaguje od razu; `expect` sonduje coraz rzadziej i spowalniałby serie gestów
  await card.waitFor({ timeout: 10_000 });
  return (await card.getAttribute('data-id'))!;
}

/** Czeka, aż wierzchnia karta ma wczytane zdjęcie. */
export async function cardReady(page: Page): Promise<string> {
  await expect(topCard(page).locator('img.shown')).toBeVisible();
  return topId(page);
}

async function fillLogin(page: Page, user: User) {
  await page.getByLabel('E-mail').fill(user.email);
  await page.getByLabel('Hasło', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
}

export async function login(page: Page, user: User): Promise<string> {
  await page.goto('/');
  await fillLogin(page, user);
  return cardReady(page);
}

export { fillLogin };

export async function openMenu(page: Page) {
  await page.getByRole('button', { name: /^Konta i ustawienia/ }).click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await expect(menu).toBeVisible();
  return menu;
}

/** Dodaje konto; aplikacja przechodzi wtedy w tryb na przemian. */
export async function addAccountMixed(page: Page, user: User): Promise<void> {
  const menu = await openMenu(page);
  await menu.getByRole('button', { name: 'Dodaj konto' }).click();
  await fillLogin(page, user);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Konta i ustawienia, na przemian:/ })).toBeVisible();
}

/** Dodaje konto i wybiera tylko je (testy pojedynczej talii). */
export async function addAccount(page: Page, user: User): Promise<string> {
  await addAccountMixed(page, user);
  return switchTo(page, user);
}

export async function switchTo(page: Page, user: User): Promise<string> {
  const menu = await openMenu(page);
  await menu.getByRole('button', { name: new RegExp(user.email) }).click();
  await expectActive(page, user);
  return cardReady(page);
}

export const expectActive = (page: Page, user: User) =>
  expect(page.getByRole('button', { name: `Konta i ustawienia, aktywne: ${user.name}` })).toBeVisible();

const sessions = new WeakMap<Page, Promise<CDPSession>>();
export function cdp(page: Page): Promise<CDPSession> {
  let s = sessions.get(page);
  if (!s) sessions.set(page, (s = page.context().newCDPSession(page)));
  return s;
}

/** Prawdziwe zdarzenia dotyku (CDP). `fraction` = przesunięcie jako część szerokości sceny. */
export async function touchSwipe(page: Page, dir: 'left' | 'right', { fraction = 0.6, stepMs = 8, steps = 8 } = {}) {
  const box = (await topCard(page).boundingBox())!;
  const width = (await page.getByTestId('deck-stage').boundingBox())!.width;
  const sign = dir === 'left' ? -1 : 1;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const session = await cdp(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', px?: number) => session.send('Input.dispatchTouchEvent', {
    type, touchPoints: px === undefined ? [] : [{ x: px, y }],
  });
  await send('touchStart', x);
  for (let i = 1; i <= steps; i++) {
    await page.waitForTimeout(stepMs);
    await send('touchMove', x + (sign * width * fraction * i) / steps);
  }
  await send('touchEnd');
}

export type How = 'touch' | 'button' | 'key';

/** Jedna decyzja; zwraca id karty, której dotyczyła, gdy wierzch talii już się zmienił. */
export async function decide(page: Page, dir: 'left' | 'right', how: How = 'key'): Promise<string> {
  const id = await trashReady(page);
  if (how === 'touch') await touchSwipe(page, dir);
  else if (how === 'button') {
    await page.getByRole('button', { name: dir === 'left' ? /^Do kosza \(/ : /^Zostaw \(/ }).click();
  } else await page.keyboard.press(dir === 'left' ? 'ArrowLeft' : 'ArrowRight');
  await expect(page.locator(`[data-testid="deck-card"][data-id="${id}"]`)).toHaveCount(0);
  return id;
}

export const undoButton = (page: Page) => page.getByRole('button', { name: /^Cofnij ostatnią decyzję/ });

export async function screenshot(page: Page, name: string) {
  await page.waitForTimeout(500); // koniec animacji
  await page.screenshot({ path: path.join(shots, `${name}.png`) });
}

// Budżety z planu: mierzone przy 4× spowolnieniu CPU, mediana z 5 prób.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { test, expect } from '../lib/fixtures.ts';
import { USERS, mock } from '../lib/mock.ts';
import { cardReady, cdp, fillLogin, login, topId, touchSwipe, trashReady } from '../lib/ui.ts';

const { anna } = USERS;
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../docs/reviews/t4');
const results: Record<string, unknown> = {};
const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
const round = (v: number[]) => v.map((x) => Math.round(x));
const throttle = async (page: Page) => (await cdp(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 });

test.afterAll(() => {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'perf.json'), `${JSON.stringify(results, null, 2)}\n`);
  console.log('perf', JSON.stringify(results));
});

/** Czas od początku nawigacji do namalowania pierwszego zdjęcia (ms). */
async function startTimes(page: Page, runs = 5): Promise<number[]> {
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    await page.reload();
    times.push(await (await page.waitForFunction(() => (window as any).__firstCard as number | undefined)).jsonValue() as number);
  }
  return times;
}

test('start of the app for a returning user ≤ 1.5 s', async ({ page }) => {
  await page.addInitScript(() => {
    const seen = new MutationObserver(() => {
      if (!document.querySelector('[data-testid="deck-card"] img.shown')) return;
      seen.disconnect();
      requestAnimationFrame(() => setTimeout(() => ((window as any).__firstCard = performance.now())));
    });
    seen.observe(document, { subtree: true, childList: true, attributes: true });
  });
  await login(page, anna);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await throttle(page);
  const warm = await startTimes(page);
  const session = await cdp(page);
  await session.send('Network.enable');
  await session.send('Network.setCacheDisabled', { cacheDisabled: true });
  await session.send('Network.setBypassServiceWorker', { bypass: true });
  const cold = await startTimes(page);
  results.startMs = { serviceWorker: round(warm), noCache: round(cold), median: { serviceWorker: Math.round(median(warm)), noCache: Math.round(median(cold)) } };
  expect(median(warm)).toBeLessThanOrEqual(1500);
  expect(median(cold)).toBeLessThanOrEqual(1500);
});

test('next card ≤ 100 ms after the gesture, no long tasks > 50 ms', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.__next = [];
    w.__long = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (w.__measuring) w.__long.push(e.duration);
    }).observe({ type: 'longtask' });
    const top = () => document.querySelector<HTMLElement>('[data-testid="deck-card"]');
    // od puszczenia palca / klawisza do namalowania następnej karty ze zdjęciem
    const start = () => {
      const before = top()?.dataset.id;
      const t0 = performance.now();
      const check = () => {
        const now = top();
        if (now && now.dataset.id !== before && now.querySelector('img.shown')) {
          setTimeout(() => w.__next.push(performance.now() - t0));
        } else requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    };
    addEventListener('pointerup', (e) => { if (w.__measuring && (e.target as Element).closest('[data-testid="deck-stage"]')) start(); }, true);
    addEventListener('keydown', () => { if (w.__measuring) start(); }, true);
  });
  await login(page, anna);
  await throttle(page);
  await page.waitForTimeout(1500);

  const times: Record<string, number[]> = {};
  for (const how of ['touch', 'key'] as const) {
    await page.evaluate(() => { (window as any).__next = []; (window as any).__measuring = true; });
    for (let i = 0; i < 15; i++) {
      // Blokada usuwania (350 ms po zmianie karty) mija PRZED gestem, więc nie wchodzi w pomiar:
      // zegar rusza dopiero od puszczenia palca / klawisza, a gest wysyłamy tylko raz.
      const id = await trashReady(page);
      if (how === 'touch') await touchSwipe(page, i % 2 ? 'left' : 'right', { stepMs: 16 });
      else await page.keyboard.press(i % 2 ? 'ArrowLeft' : 'ArrowRight');
      await page.waitForFunction((n) => (window as any).__next.length > n, i);
      expect(await topId(page)).not.toBe(id);
      // przerwa jak u człowieka: kończy się animacja, dociąga się następne zdjęcie
      await page.waitForTimeout(400);
    }
    times[how] = await page.evaluate(() => { (window as any).__measuring = false; return (window as any).__next as number[]; });
  }
  const long = await page.evaluate(() => (window as any).__long as number[]);
  results.nextCardMs = Object.fromEntries(Object.entries(times).map(([k, v]) => [k, { median: Math.round(median(v)), max: Math.round(Math.max(...v)) }]));
  results.longTasksMs = round(long);
  for (const v of Object.values(times)) expect(median(v)).toBeLessThanOrEqual(100);
  expect(long.filter((d) => d > 50)).toEqual([]);
});

test('first deck with 20 000 assets ≤ 3 s', async ({ page, guard }) => {
  test.setTimeout(240_000);
  const times: number[] = [];
  await throttle(page);
  for (let i = 0; i < 5; i++) {
    // nowi użytkownicy w atrapie = serwer nie ma nic w pamięci
    await mock.reset(20_000);
    await page.context().clearCookies();
    await page.goto('/');
    await fillLogin(page, anna);
    const t0 = Date.now();
    await cardReady(page);
    times.push(Date.now() - t0);
    // strażnik sprawdza zasoby z bieżącego zestawu
    if (i < 4) guard.forget();
  }
  results.firstDeck20000Ms = { runs: times, median: median(times) };
  expect(median(times)).toBeLessThanOrEqual(3000);
});

// Kontrola układu w przeglądarce: nic się nie nakłada, nic nie jest ucięte ani poza oknem.
import path from 'node:path';
import { expect, type Page } from '@playwright/test';

export const SIZES = [[320, 568], [360, 640], [390, 844], [640, 360], [844, 390], [768, 1024], [1024, 600], [1280, 800]] as const;

/** `AUDIT_DIR=/tmp/... npx playwright test geometry` zapisuje też zrzuty do przejrzenia. */
const shots = process.env.AUDIT_DIR;

function problemsInPage(): string[] {
  const out: string[] = [];
  const vw = innerWidth;
  const vh = innerHeight;
  const dialogs = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')];
  const root: HTMLElement = dialogs.at(-1) ?? document.body;
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      && !el.closest('[inert], [aria-hidden="true"], .sr-only');
  };
  const name = (el: Element) => `${el.tagName.toLowerCase()}.${[...el.classList].slice(0, 3).join('.')} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40)}"`;
  const box = (el: Element) => {
    const r = el.getBoundingClientRect();
    return `[${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)}]`;
  };

  if (document.documentElement.scrollWidth > vw + 1 || document.documentElement.scrollHeight > vh + 1) out.push('document scrolls');

  // przyciski i pola: po przewinięciu kontenera w całości w oknie i niczym nie przykryte
  const scrolled = new Map<Element, number>();
  for (const el of root.querySelectorAll<HTMLElement>('button, input, a[href]')) {
    if (!visible(el)) continue;
    for (let p = el.parentElement; p; p = p.parentElement) if (!scrolled.has(p)) scrolled.set(p, p.scrollTop);
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    if (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5) out.push(`outside viewport: ${name(el)} ${box(el)}`);
    const points = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + r.width / 2, r.top + 3], [r.left + r.width / 2, r.bottom - 3]];
    const hit = points.map(([x, y]) => document.elementFromPoint(x, y)).find((h) => h !== el && !el.contains(h));
    if (hit !== undefined) out.push(`covered: ${name(el)} ${box(el)} by ${hit ? name(hit) : 'nothing'}`);
    for (const [p, top] of scrolled) p.scrollTop = top;
  }

  // tekst: nieucięty (poza zamierzonym wielokropkiem), przyciski i etykiety w jednej linii
  for (const el of root.querySelectorAll<HTMLElement>('*')) {
    if (!visible(el) || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue;
    const s = getComputedStyle(el);
    const clipsX = el.scrollWidth > el.clientWidth + 1 && s.overflowX !== 'visible' && s.textOverflow !== 'ellipsis';
    const clamped = s.webkitLineClamp !== 'none' && el.scrollHeight > el.clientHeight + 1;
    if (clipsX || (clamped && !el.closest('.summary'))) out.push(`clipped text: ${name(el)} ${box(el)}`);
    // tylko własny tekst elementu – ikony obok nie są drugą linią
    const rects = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent!.trim()).flatMap((n) => {
      const range = document.createRange();
      range.selectNodeContents(n);
      return [...range.getClientRects()];
    });
    const r = { left: Math.min(...rects.map((c) => c.left)), right: Math.max(...rects.map((c) => c.right)) };
    if (r.left < -0.5 || r.right > vw + 0.5) out.push(`text outside viewport: ${name(el)}`);
    if (el.closest('button, .chips li, header h1') && !el.closest('.summary, .banner, li button, .toast.error, [role="switch"], label')) {
      const lines = new Set(rects.map((c) => Math.round(c.top / 6)));
      const tops = [...lines].sort((a, b) => a - b);
      if (tops.length > 1 && tops.at(-1)! - tops[0] > 1) out.push(`wrapped label: ${name(el)} ${box(el)}`);
    }
  }

  if (dialogs.length) {
    const panel = root.querySelector('.panel')!.getBoundingClientRect();
    if (panel.left < -0.5 || panel.top < -0.5 || panel.right > vw + 0.5 || panel.bottom > vh + 0.5) out.push('dialog panel outside viewport');
    return out;
  }

  // bloki ekranu nie mogą na siebie zachodzić (komunikat i podpowiedź leżą celowo na zdjęciu)
  const blocks = [...document.querySelectorAll<HTMLElement>(
    'header, .banner, .summary, [data-testid="deck-toast"], [data-testid="deck-card"], .meta-in, .action, .cramped, .round, .note, .welcome h1, .chips li, .welcome form, .welcome [role="group"]',
  )].filter(visible);
  for (let i = 0; i < blocks.length; i++) {
    for (let j = i + 1; j < blocks.length; j++) {
      const [a, b] = [blocks[i], blocks[j]];
      if (a.contains(b) || b.contains(a)) continue;
      const onPhoto = (x: Element, y: Element) => x.matches('[data-testid="deck-card"]') && y.matches('.overlay [data-testid="deck-toast"], .cramped, .round, .note');
      if (onPhoto(a, b) || onPhoto(b, a)) continue;
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      const x = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const y = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (x > 1 && y > 1) out.push(`overlap: ${name(a)} ${box(a)} × ${name(b)} ${box(b)}`);
    }
  }
  const toast = document.querySelector('[data-testid="deck-toast"]');
  const stage = document.querySelector('[data-testid="deck-stage"]');
  if (toast && stage && stage.contains(toast) && toast.getBoundingClientRect().bottom > stage.getBoundingClientRect().bottom) out.push('toast leaves the photo area');

  const card = document.querySelector<HTMLElement>('[data-testid="deck-card"]');
  if (card && !document.querySelector('.cramped') && (card.offsetHeight < 140 || card.offsetWidth < 180)) out.push(`card too small: ${box(card)}`);
  return out;
}

export interface GeometryOptions {
  /** przed pomiarem w każdym rozmiarze, np. ponowne wywołanie krótkiego komunikatu */
  before?: () => Promise<unknown>;
  after?: () => Promise<unknown>;
}

/** Sprawdza bieżący ekran we wszystkich rozmiarach; zbiera wszystkie usterki naraz. */
export async function expectGoodLayout(page: Page, label: string, { before, after }: GeometryOptions = {}) {
  const found: string[] = [];
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await before?.();
    // po zmianie rozmiaru: koniec animacji okien i przejść kart
    await page.waitForTimeout(450);
    for (const p of await page.evaluate(problemsInPage)) found.push(`${width}×${height}: ${p}`);
    if (shots) await page.screenshot({ path: path.join(shots, `${label}--${width}x${height}.png`), animations: 'disabled' });
    await after?.();
  }
  await page.setViewportSize({ width: 412, height: 839 });
  expect.soft(found, label).toEqual([]);
}

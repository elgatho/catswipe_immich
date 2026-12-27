// Fałszywe API w przeglądarce (VITE_MOCK=1): praca nad wyglądem bez backendu.
import type { Api } from './client';
import type { Account, Card, HistoryResponse } from './types';

const accounts: Account[] = [
  { id: 'acc-anna', name: 'Anna', email: 'anna@example.com', status: 'ok', userKey: 'fake-anna' },
  { id: 'acc-jan', name: 'Jan', email: 'jan@example.com', status: 'ok', userKey: 'fake-jan' },
];
const RATIOS = [1.5, 0.6667, 1.3333, 0.75, 1.7778, 0.5625, 1];
const PLACES = ['Kraków', 'Zakopane', 'Gdańsk', 'Roma', null];
const cards: Card[] = Array.from({ length: 40 }, (_, i) => ({
  id: `fake-${i}`,
  type: i % 11 === 5 ? 'video' : 'image',
  fileName: `IMG_${1000 + i}.jpg`,
  takenAt: new Date(Date.UTC(2026, 9, 20) - i * 86_400_000 * 3).toISOString(),
  city: PLACES[i % PLACES.length],
  country: PLACES[i % PLACES.length] ? 'Polska' : null,
  ratio: RATIOS[i % RATIOS.length],
  isFavorite: i % 9 === 4,
}));
const decided = new Set<string>();
/** najstarsza pierwsza */
let history: HistoryResponse['items'] = [];
const forget = (assetId: string) => (history = history.filter((h) => h.card.id !== assetId));
const delay = () => new Promise((r) => setTimeout(r, 120));

export function fakeMediaUrl(assetId: string, type: 'image' | 'video'): string {
  const i = Number(assetId.split('-')[1] ?? 0);
  if (type === 'video') return '';
  const r = RATIOS[i % RATIOS.length];
  const w = r >= 1 ? 1200 : Math.round(1200 * r);
  const h = r >= 1 ? Math.round(1200 / r) : 1200;
  const hue = (i * 47) % 360;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},60%,35%)"/><stop offset="1" stop-color="hsl(${(hue + 80) % 360},70%,65%)"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/><text x="50%" y="52%" text-anchor="middle" font-size="90" font-family="sans-serif" fill="#fff">${i}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export const fakeApi: Api = {
  async health() { return { ok: true, immich: true, trash: true }; },
  async accounts() { await delay(); return [...accounts]; },
  async addAccount(email) {
    await delay();
    const a: Account = { id: `acc-${accounts.length}`, name: email.split('@')[0], email, status: 'ok', userKey: `fake-${email}` };
    accounts.push(a);
    return a;
  },
  async removeAccount(id) {
    const i = accounts.findIndex((a) => a.id === id);
    if (i >= 0) accounts.splice(i, 1);
  },
  async deck(_id, req) {
    await delay();
    const pool = cards.filter((c) => !decided.has(c.id) && !req.exclude.includes(c.id)
      && (req.videos || c.type === 'image') && (req.favorites || !c.isFavorite));
    return {
      cards: pool.slice(0, req.count),
      stats: { total: cards.length, reviewed: decided.size, remaining: cards.length - decided.size },
    };
  },
  async decide(_id, assetId, action) {
    decided.add(assetId);
    forget(assetId);
    const card = cards.find((c) => c.id === assetId);
    if (card) history.push({ action, card });
    return { assetId, action, undoMs: 5000 };
  },
  async check() { return { stale: [] }; },
  async undo(_id, assetId) { decided.delete(assetId); forget(assetId); return { restore: 'done' }; },
  async overdue() { return { count: 0 }; },
  async status(_id, assetId) { return { state: decided.has(assetId) ? 'done' : 'cancelled' }; },
  async resetKept() {
    for (const h of history) if (h.action === 'keep') decided.delete(h.card.id);
    history = history.filter((h) => h.action !== 'keep');
  },
  async history() { await delay(); return { items: history.slice(-20).reverse(), refused: [] }; },
};

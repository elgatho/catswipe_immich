import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { onTimeline, setup } from './deck-helpers.js';
import { MAX_COUNT, MAX_EXCLUDE, RESCAN_MIN_MS } from '../src/deck/index.js';
import { ImmichAuthError } from '../src/immich/client.js';
import type { DeckRequest } from '../../shared/api.js';

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => { t = await setup(); });
afterEach(async () => { vi.restoreAllMocks(); await t.close(); });

const all = { videos: true, favorites: true };
const req = (over: Partial<DeckRequest> = {}): DeckRequest => ({ count: 20, exclude: [], ...all, ...over });

/** Ciągnie talię aż do końca, dokładając pokazane karty do `exclude`. */
async function drain(over: Partial<DeckRequest> = {}) {
  const cards = [];
  for (;;) {
    const r = await t.deck.draw(t.anna, req({ ...over, exclude: cards.map((c) => c.id) }));
    if (!r.cards.length) return cards;
    cards.push(...r.cards);
  }
}

describe('talia', () => {
  test('wszystkie własne zasoby z osi czasu, bez powtórek i bez partnera', async () => {
    const cards = await drain();
    const own = t.assetsOf(t.anna, onTimeline);
    expect(cards.length).toBe(own.length);
    expect(new Set(cards.map((c) => c.id))).toEqual(new Set(own.map((a) => a.id)));
    const sample = t.mock.assets.get(cards[0].id)!;
    expect(cards[0].fileName).toBe(sample.originalFileName);
    expect(Date.parse(cards[0].takenAt)).toBe(Date.parse(sample.fileCreatedAt) + 3_600_000);
  });

  test('zasób z cudzym ownerId w buckecie jest odrzucany', async () => {
    const foreign = t.assetsOf(t.jan, onTimeline)[0];
    const real = t.immich.getBucket.bind(t.immich);
    vi.spyOn(t.immich, 'getBucket').mockImplementation(async (token, bucket) => {
      const b = await real(token, bucket);
      b.id.push(foreign.id); b.ownerId.push(foreign.ownerId); b.isImage.push(true); b.isFavorite.push(false);
      b.isTrashed.push(false); b.fileCreatedAt.push(foreign.fileCreatedAt); b.city.push(null); b.country.push(null); b.ratio.push(1);
      return b;
    });
    expect((await drain()).map((c) => c.id)).not.toContain(foreign.id);
    expect(await t.deck.owns(t.anna, foreign.id)).toBe(false);
  });

  test('filtry filmów i ulubionych', async () => {
    const photos = await drain({ videos: false, favorites: false });
    expect(photos.every((c) => c.type === 'image' && !c.isFavorite)).toBe(true);
    expect(photos.length).toBe(t.assetsOf(t.anna, (a) => onTimeline(a) && a.type === 'IMAGE' && !a.isFavorite).length);
    expect((await drain({ videos: true, favorites: false })).some((c) => c.type === 'video')).toBe(true);
    expect((await drain({ videos: false, favorites: true })).some((c) => c.isFavorite)).toBe(true);
  });

  test('decyzje i exclude są pomijane, statystyki się zgadzają', async () => {
    const own = t.assetsOf(t.anna, onTimeline);
    const done = own.slice(0, 10).map((a) => a.id);
    done.forEach((id) => t.decide(t.anna, id));
    const excluded = own.slice(10, 15).map((a) => a.id);
    const first = await t.deck.draw(t.anna, req({ count: 5, exclude: excluded }));
    expect(first.stats).toEqual({ total: own.length, reviewed: 10, remaining: own.length - 10 });
    const ids = (await drain()).map((c) => c.id);
    expect(ids.filter((id) => done.includes(id))).toEqual([]);
    expect(ids.length).toBe(own.length - 10);
    const rest = await t.deck.draw(t.anna, req({ count: 50, exclude: excluded }));
    expect(rest.cards.filter((c) => excluded.includes(c.id))).toEqual([]);
  });

  test('indeks jest w pamięci, odnawiany po TTL i invalidate()', async () => {
    const spy = vi.spyOn(t.immich, 'listBuckets');
    await Promise.all([t.deck.draw(t.anna, req()), t.deck.draw(t.anna, req())]);
    await t.deck.draw(t.anna, req());
    expect(spy).toHaveBeenCalledTimes(1);
    t.clock.now += 11 * 60_000;
    await t.deck.draw(t.anna, req());
    expect(spy).toHaveBeenCalledTimes(2);
    t.deck.invalidate(t.anna.immichUserId);
    await t.deck.draw(t.anna, req());
    expect(spy).toHaveBeenCalledTimes(3);
  });

  test('„Sprawdź ponownie” (rescan) czyta Immich od nowa, ale nie częściej niż co RESCAN_MIN_MS', async () => {
    const spy = vi.spyOn(t.immich, 'listBuckets');
    await t.deck.draw(t.anna, req());
    await t.deck.draw(t.anna, req({ rescan: true }));
    expect(spy).toHaveBeenCalledTimes(2);
    await t.deck.draw(t.anna, req({ rescan: true }));
    expect(spy).toHaveBeenCalledTimes(2);
    t.clock.now += RESCAN_MIN_MS;
    await t.deck.draw(t.anna, req({ rescan: true }));
    expect(spy).toHaveBeenCalledTimes(3);
  });

  test('usunięty poza aplikacją przed pokazaniem nie trafia na kartę', async () => {
    const own = t.assetsOf(t.anna, onTimeline);
    await t.deck.owns(t.anna, own[0].id); // buduje indeks bez nazw plików
    t.mock.assets.delete(own[0].id);
    expect((await drain()).length).toBe(own.length - 1);
  });

  test('wygasła sesja daje ImmichAuthError', async () => {
    t.mock.expireAll();
    await expect(t.deck.draw(t.anna, req())).rejects.toBeInstanceOf(ImmichAuthError);
  });
});

describe('owns()', () => {
  test('tylko własna oś czasu', async () => {
    const own = t.assetsOf(t.anna);
    expect(await t.deck.owns(t.anna, own.find(onTimeline)!.id)).toBe(true);
    expect(await t.deck.owns(t.anna, t.assetsOf(t.jan, onTimeline)[0].id)).toBe(false);
    expect(await t.deck.owns(t.anna, own.find((a) => a.visibility === 'archive')!.id)).toBe(false);
    expect(await t.deck.owns(t.anna, own.find((a) => a.visibility === 'hidden')!.id)).toBe(false);
    expect(await t.deck.owns(t.anna, '00000000-0000-4000-a000-000000000000')).toBe(false);
    expect(await t.deck.owns(t.anna, '../server/ping')).toBe(false);
  });

  test('zasób dodany po zbudowaniu indeksu; partnera nadal nie', async () => {
    await t.deck.draw(t.anna, req());
    const add = (from: typeof t.anna, id: string) => {
      const a = t.assetsOf(from, onTimeline)[0];
      t.mock.assets.set(id, { ...a, id });
      return id;
    };
    expect(await t.deck.owns(t.anna, add(t.anna, '11111111-1111-4111-a111-111111111111'))).toBe(true);
    expect(await t.deck.owns(t.anna, add(t.jan, '22222222-2222-4222-a222-222222222222'))).toBe(false);
  });

  test('usunięty przez to konto pozostaje dostępny po odbudowie indeksu', async () => {
    const id = t.assetsOf(t.anna, onTimeline)[0].id;
    t.decide(t.anna, id);
    await t.immich.trash(t.anna.token, [id]);
    t.deck.invalidate(t.anna.immichUserId);
    expect(await t.deck.owns(t.anna, id)).toBe(true);
    expect(await t.deck.owns(t.jan, id)).toBe(false);
  });
});

describe('POST /api/accounts/:id/deck', () => {
  const post = (payload: unknown, id = 'acc-anna') => t.app.inject({
    method: 'POST', url: `/api/accounts/${id}/deck`, payload: JSON.stringify(payload),
    headers: { 'content-type': 'application/json' },
  });

  test('zwraca karty i ogranicza count', async () => {
    const r = await post(req({ count: 100_000 }));
    expect(r.statusCode).toBe(200);
    expect(r.json().cards.length).toBe(MAX_COUNT);
    expect(r.body).not.toContain(t.anna.token);
  });

  test('odrzuca błędne dane', async () => {
    for (const bad of [
      null, [], 'x', {}, req({ count: 0 }), req({ count: 1.5 }), { ...req(), count: '5' }, { ...req(), exclude: 'a' },
      { ...req(), exclude: [1] }, req({ exclude: Array(MAX_EXCLUDE + 1).fill('a') }), { ...req(), videos: 'true' },
      { ...req(), favorites: undefined },
    ]) expect((await post(bad)).statusCode, JSON.stringify(bad)?.slice(0, 80)).toBe(400);
  });

  test('cudze konto: 404', async () => {
    expect((await post(req(), 'acc-jan')).statusCode).toBe(404);
  });
});

test('20 000 zasobów: pierwsza talia < 3 s, kolejne szybkie', async () => {
  const big = await setup({ assetsPerUser: 20_000 });
  try {
    let start = performance.now();
    const first = await big.deck.draw(big.anna, req({ count: 10 }));
    const cold = performance.now() - start;
    start = performance.now();
    await big.deck.draw(big.anna, req({ count: 10, exclude: first.cards.map((c) => c.id) }));
    const warm = performance.now() - start;
    console.log(`deck 20k: cold ${cold.toFixed(0)} ms, warm ${warm.toFixed(0)} ms`);
    expect(first.stats.total).toBe(big.assetsOf(big.anna, onTimeline).length);
    expect(cold).toBeLessThan(3000);
    expect(warm).toBeLessThan(500);
  } finally {
    await big.close();
  }
}, 60_000);

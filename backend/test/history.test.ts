import { afterAll, afterEach, beforeEach, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMockImmich, type MockAsset } from './mock-immich.js';
import { buildApp } from '../src/app.js';
import type { Config } from '../src/config.js';

const mock = createMockImmich();
const url = await mock.listen();
afterAll(() => mock.close());

let dir: string;
let t: Awaited<ReturnType<typeof buildApp>>;
beforeEach(async () => {
  mock.reset();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catswipe-hist-'));
  const config: Config = {
    immichUrl: url, port: 0, dataDir: dir, staticDir: path.join(dir, 'none'), tlsMode: 'proxy', undoMs: 0, loginLimit: 100,
  };
  t = await buildApp(config);
});
afterEach(async () => {
  await t.app.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function device(name: 'anna' | 'jan' = 'anna', cookie?: string) {
  const res = await t.app.inject({
    method: 'POST', url: '/api/accounts', payload: { email: `${name}@example.com`, password: `${name}-pass` },
    cookies: cookie ? { catswipe_device: cookie } : {},
  });
  const id = res.json().id as string;
  const jar = cookie ?? res.cookies[0].value;
  const call = (method: 'GET' | 'POST' | 'DELETE', rest: string, payload?: object) =>
    t.app.inject({ method, url: `/api/accounts/${id}${rest}`, payload, cookies: { catswipe_device: jar } });
  const userId = mock.users.find((u) => u.name.toLowerCase() === name)!.id;
  return {
    id, cookie: jar, userId, call,
    own: [...mock.assets.values()].filter((a) => a.ownerId === userId && a.visibility === 'timeline'),
    decide: (a: MockAsset, action: 'keep' | 'trash') => call('POST', '/decisions', { assetId: a.id, action }),
    history: async () => (await call('GET', '/history')).json().items as { action: string; card: { id: string } }[],
    deck: () => call('POST', '/deck', { count: 50, exclude: [], videos: true, favorites: true }),
  };
}
const sent = () => t.services.decisions.flush();

test('historia: najnowsza pierwsza, pełne karty, także z kosza; cofanie po kolei', async () => {
  const d = await device();
  const [a, b, c] = d.own;
  const before = (await d.deck()).json().cards as { id: string }[];
  await d.decide(a, 'trash');
  await sent(); // a w koszu
  await d.decide(b, 'keep');
  t.services.db.prepare('UPDATE decisions SET decided_at = 1').run(); // remis: decyduje kolejność zapisu
  await d.decide(c, 'trash'); // c czeka

  const res = await d.call('GET', '/history');
  expect(res.headers['cache-control']).toBe('private, no-store');
  const items = res.json().items;
  expect(items.map((i: any) => [i.card.id, i.action])).toEqual([[c.id, 'trash'], [b.id, 'keep'], [a.id, 'trash']]);
  for (const { card } of items) {
    const asset = mock.assets.get(card.id)!;
    expect(card).toEqual({
      id: asset.id, type: asset.type === 'VIDEO' ? 'video' : 'image', fileName: asset.originalFileName,
      takenAt: new Date(Date.parse(asset.fileCreatedAt) + 3_600_000).toISOString(),
      city: asset.city, country: asset.country, ratio: expect.closeTo(asset.ratio, 2), isFavorite: asset.isFavorite,
    });
  }
  expect(before.length).toBeGreaterThan(0);

  // po odświeżeniu indeksu usuniętego nie ma na osi czasu: karta z GET /assets/:id
  t.services.deck.invalidate(d.userId);
  expect((await d.history()).map((i) => i.card)).toEqual(items.map((i: any) => i.card));

  for (const item of items) {
    expect((await d.call('DELETE', `/decisions/${item.card.id}`)).json()).toEqual({ restore: 'done' });
    expect((await d.history()).map((i) => i.card.id)).not.toContain(item.card.id);
  }
  await sent();
  expect(await d.history()).toEqual([]);
  expect([a, b, c].some((x) => mock.assets.get(x.id)!.isTrashed)).toBe(false);
});

test('historia: maksymalnie 20, bez nieudanych i już cofniętych', async () => {
  const d = await device();
  for (const a of d.own.slice(0, 23)) await d.decide(a, 'keep');
  t.services.db.prepare("UPDATE decisions SET action = 'trash', state = 'failed' WHERE asset_id = ?").run(d.own[22].id);
  t.services.db.prepare("UPDATE decisions SET action = 'trash', state = 'pending' WHERE asset_id = ?").run(d.own[21].id);
  const ids = (await d.history()).map((i) => i.card.id);
  expect(ids).toEqual(d.own.slice(1, 21).map((a) => a.id).reverse());
});

test('historia: tylko własne urządzenie i własne zasoby', async () => {
  const a = await device('anna');
  const j = await device('jan');
  await a.decide(a.own[0], 'keep');
  expect(await j.history()).toEqual([]);
  const foreign = await t.app.inject({ url: `/api/accounts/${a.id}/history`, cookies: { catswipe_device: j.cookie } });
  expect(foreign.statusCode).toBe(404);
  expect((await t.app.inject({ url: `/api/accounts/${a.id}/history` })).statusCode).toBe(404);
  // nawet gdyby w bazie znalazł się cudzy zasób, nie ma go w odpowiedzi
  t.services.db.prepare('UPDATE decisions SET asset_id = ?').run(j.own[0].id);
  expect(await a.history()).toEqual([]);
});

test('wygasła sesja: talia z pamięci zwraca account_expired i oznacza konto', async () => {
  const d = await device();
  expect((await d.deck()).statusCode).toBe(200);
  expect((await d.deck()).statusCode).toBe(200);
  mock.expireAll();
  // w ciągu 30 s od ostatniego sprawdzenia nie pytamy Immich ponownie
  const real = Date.now;
  Date.now = () => real() + 31_000;
  try {
    const res = await d.deck();
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('account_expired');
  } finally {
    Date.now = real;
  }
  expect(t.services.accounts.sessionById(d.id)).toBeNull();
});

test.each(['preview', 'video'])('401 z Immich dla %s: account_expired i konto oznaczone', async (kind) => {
  const d = await device();
  const asset = d.own.find((a) => a.type === (kind === 'video' ? 'VIDEO' : 'IMAGE'))!;
  expect((await d.call('GET', `/assets/${asset.id}/${kind}`)).statusCode).toBe(200);
  mock.expireAll();
  const res = await d.call('GET', `/assets/${asset.id}/${kind}`);
  expect(res.statusCode).toBe(409);
  expect(res.json().error).toBe('account_expired');
  expect(t.services.accounts.sessionById(d.id)).toBeNull();
});

test('usunięcie konta anuluje niewysłane usunięcia, a przywrócenia wysyła', async () => {
  const d = await device();
  const [a, b] = d.own;
  await d.decide(a, 'trash');
  await sent();
  mock.state.down = true;
  expect((await d.call('DELETE', `/decisions/${a.id}`)).json()).toEqual({ restore: 'queued' });
  mock.state.down = false;
  t.services.db.prepare('UPDATE decisions SET due_at = NULL').run();
  await d.decide(b, 'trash'); // jeszcze niewysłany
  const writes = mock.log.length;

  expect((await d.call('DELETE', '')).statusCode).toBe(204);
  await sent();
  expect(mock.log.slice(writes).map((l) => l.path)).toEqual(['/api/trash/restore/assets', '/api/auth/logout']);
  expect(mock.assets.get(a.id)!.isTrashed).toBe(false);
  expect(mock.assets.get(b.id)!.isTrashed).toBe(false);
  expect(t.services.decisions.decidedIds(d.userId).size).toBe(0);

  // po ponownym dodaniu konta nic nie zostaje do wysłania
  const again = await device('anna', d.cookie);
  await sent();
  expect(mock.assets.get(b.id)!.isTrashed).toBe(false);
  expect(await again.history()).toEqual([]);
});

test('usunięcie wygasłego konta też anuluje niewysłane usunięcia', async () => {
  const d = await device();
  await d.decide(d.own[0], 'trash');
  t.services.accounts.markExpired(d.id);
  expect((await d.call('DELETE', '')).statusCode).toBe(204);
  await device('anna', d.cookie);
  await sent();
  expect(mock.assets.get(d.own[0].id)!.isTrashed).toBe(false);
});

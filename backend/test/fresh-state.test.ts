// F1: stan zasobu jest czytany od nowa przy przyjęciu usunięcia i tuż przed wysłaniem DELETE.
// F5: pierwsza talia dużej biblioteki mieści się w budżecie przy wolnym Immich.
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catswipe-fresh-'));
  const config: Config = {
    immichUrl: url, port: 0, dataDir: dir, staticDir: path.join(dir, 'none'), tlsMode: 'proxy', undoMs: 60_000, loginLimit: 100,
  };
  t = await buildApp(config);
});
afterEach(async () => {
  expect(mock.log.filter((l) => (l.body as { force?: boolean } | undefined)?.force || l.path.includes('empty'))).toEqual([]);
  await t.app.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function device(favorites = false) {
  const res = await t.app.inject({ method: 'POST', url: '/api/accounts', payload: { email: 'anna@example.com', password: 'anna-pass' } });
  const id = res.json().id as string;
  const jar = res.cookies[0].value;
  const call = (method: 'GET' | 'POST' | 'DELETE', rest: string, payload?: object) =>
    t.app.inject({ method, url: `/api/accounts/${id}${rest}`, payload, cookies: { catswipe_device: jar } });
  const userId = mock.users.find((u) => u.name === 'Anna')!.id;
  const own = [...mock.assets.values()].filter((a) => a.ownerId === userId && a.visibility === 'timeline' && !a.isFavorite);
  // indeks talii powstaje teraz, przed zmianami w Immich
  expect((await call('POST', '/deck', { count: 1, exclude: [], videos: true, favorites })).statusCode).toBe(200);
  return {
    userId, call, own,
    trash: (a: MockAsset, favorite = false) => call('POST', '/decisions', { assetId: a.id, action: 'trash', favorite }),
    status: async (a: MockAsset) => (await call('GET', `/decisions/${a.id}`)).json(),
    history: async () => (await call('GET', '/history')).json(),
    deckIds: async () => ((await call('POST', '/deck', { count: 50, exclude: [], videos: true, favorites })).json().cards as { id: string }[]).map((c) => c.id),
  };
}

const due = () => t.services.db.prepare("UPDATE decisions SET due_at = 0 WHERE state = 'pending' AND due_at IS NOT NULL").run();
const flush = () => { due(); return t.services.decisions.flush(); };
const deletes = () => mock.log.filter((l) => l.method === 'DELETE' && l.path === '/api/assets');

const CHANGES: [string, Partial<MockAsset>][] = [
  ['favorite', { isFavorite: true }],
  ['archived', { visibility: 'archive' }],
  ['hidden', { visibility: 'hidden' }],
  ['hidden', { visibility: 'locked' }],
  ['trashed', { isTrashed: true }],
];

test.each(CHANGES)('przy przyjęciu: %s → odmowa, nic nie zapisane ani wysłane', async (reason, patch) => {
  const d = await device();
  const a = d.own[0];
  Object.assign(a, patch);
  const res = await d.trash(a);
  expect(res.statusCode).toBe(409);
  expect(res.json()).toMatchObject({ error: 'asset_changed', reason });
  expect(t.services.decisions.decidedIds(d.userId).size).toBe(0);
  await flush();
  expect(deletes()).toEqual([]);
  // „Cofnij” nie przywraca czegoś, co ktoś inny wyrzucił do kosza
  // nic nie zapisano, więc nie ma czego cofać
  expect((await d.call('DELETE', `/decisions/${a.id}`)).statusCode).toBe(404);
  expect(mock.log.some((l) => l.path === '/api/trash/restore/assets')).toBe(false);
  expect(a.isTrashed).toBe(patch.isTrashed === true);
});

test.each(CHANGES)('tuż przed DELETE: %s → anulowane i zgłoszone', async (reason, patch) => {
  const d = await device();
  const [a, b] = d.own;
  expect((await d.trash(a)).statusCode).toBe(201);
  expect((await d.trash(b)).statusCode).toBe(201);
  Object.assign(a, patch);
  await flush();
  expect(deletes().map((l) => (l.body as { ids: string[] }).ids)).toEqual([[b.id]]);
  expect(await d.status(a)).toEqual({ state: 'refused', reason });
  expect((await d.call('DELETE', `/decisions/${a.id}`)).json()).toEqual({ restore: 'done' });
  expect(mock.log.some((l) => l.path === '/api/trash/restore/assets')).toBe(false);
  expect(a.isTrashed).toBe(patch.isTrashed === true);
});

test('ulubione z talii z ulubionymi wolno usunąć', async () => {
  const d = await device(true);
  const a = d.own[0];
  a.isFavorite = true;
  expect((await d.trash(a, true)).statusCode).toBe(201);
  await flush();
  expect(a.isTrashed).toBe(true);
});

test('brak zasobu: z indeksu → asset_changed, obcy lub nieznany → 403', async () => {
  const d = await device();
  const a = d.own[0];
  mock.assets.delete(a.id);
  expect((await d.trash(a)).json()).toMatchObject({ error: 'asset_changed', reason: 'gone' });
  const foreign = [...mock.assets.values()].find((x) => x.ownerId !== d.userId)!;
  expect((await d.trash(foreign)).statusCode).toBe(403);
  expect(deletes()).toEqual([]);
});

test('bez świeżego odczytu nic nie jest usuwane, a decyzja czeka na ponowienie', async () => {
  const d = await device();
  const a = d.own[0];
  expect((await d.trash(a)).statusCode).toBe(201);
  mock.state.down = true;
  await flush();
  expect(deletes()).toEqual([]);
  expect((await d.status(a)).state).toBe('waiting');
  const b = d.own[1];
  expect((await d.trash(b)).statusCode).toBeGreaterThanOrEqual(500);
  expect(t.services.decisions.decidedIds(d.userId)).toEqual(new Set([a.id]));
  mock.state.down = false;
  await new Promise((r) => setTimeout(r, 2100)); // po pierwszym błędzie backoff trwa 2 s
  await flush();
  expect(a.isTrashed).toBe(true);
});

test('odmowa trafia do historii raz, a zasób znika z talii', async () => {
  const d = await device();
  const a = d.own[0];
  expect((await d.trash(a)).statusCode).toBe(201);
  a.visibility = 'archive';
  await flush();
  expect((await d.history()).refused).toEqual([{ assetId: a.id, name: a.originalFileName, reason: 'archived' }]);
  expect((await d.history()).refused).toEqual([]);
  expect(await d.deckIds()).not.toContain(a.id);
});

test('deck/check zgłasza nieaktualne karty i usuwa je z talii', async () => {
  const d = await device();
  const [a, b, c] = d.own;
  a.isTrashed = true;
  b.isFavorite = true;
  const res = await d.call('POST', '/deck/check', { cards: [a, b, c].map((x) => ({ id: x.id, isFavorite: false })) });
  expect(res.json().stale).toEqual([{ id: a.id, reason: 'trashed' }, { id: b.id, reason: 'favorite' }]);
  const ids = await d.deckIds();
  expect(ids).not.toContain(a.id);
  expect(ids).not.toContain(b.id);
});

test('pierwsza talia 20 000 zdjęć przy 150 ms opóźnienia Immich: poniżej 3 s', async () => {
  mock.reset({ assetsPerUser: 20_000 });
  const res = await t.app.inject({ method: 'POST', url: '/api/accounts', payload: { email: 'anna@example.com', password: 'anna-pass' } });
  mock.state.latencyMs = 150;
  const started = performance.now();
  const deck = await t.app.inject({
    method: 'POST', url: `/api/accounts/${res.json().id}/deck`, cookies: { catswipe_device: res.cookies[0].value },
    payload: { count: 10, exclude: [], videos: true, favorites: false },
  });
  const ms = performance.now() - started;
  expect(deck.json().cards).toHaveLength(10);
  console.log(`pierwsza talia: ${Math.round(ms)} ms`);
  expect(ms).toBeLessThan(3000);
}, 30_000);

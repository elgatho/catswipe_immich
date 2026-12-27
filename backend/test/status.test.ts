// userKey, odpowiedź cofnięcia i status decyzji.
import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createMockImmich } from './mock-immich.js';
import { buildApp } from '../src/app.js';
import type { Config } from '../src/config.js';

const mock = createMockImmich();
const url = await mock.listen();
afterAll(() => mock.close());

let dir: string;
let t: Awaited<ReturnType<typeof buildApp>>;
const start = async (undoMs = 0) => {
  const config: Config = {
    immichUrl: url, port: 0, dataDir: dir, staticDir: path.join(dir, 'none'), tlsMode: 'proxy', undoMs, loginLimit: 100,
  };
  t = await buildApp(config);
};
beforeEach(async () => {
  mock.reset();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catswipe-status-'));
  await start();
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
  const account = res.json() as { id: string; userKey: string };
  const jar = cookie ?? res.cookies[0].value;
  const call = (method: 'GET' | 'POST' | 'DELETE', rest: string, payload?: object) =>
    t.app.inject({ method, url: `/api/accounts/${account.id}${rest}`, payload, cookies: { catswipe_device: jar } });
  const userId = mock.users.find((u) => u.name.toLowerCase() === name)!.id;
  const own = [...mock.assets.values()].filter((a) => a.ownerId === userId && a.visibility === 'timeline').map((a) => a.id);
  return {
    ...account, cookie: jar, userId, own, call,
    trash: (assetId: string) => call('POST', '/decisions', { assetId, action: 'trash' }),
    state: async (assetId: string) => (await call('GET', `/decisions/${assetId}`)).json().state as string,
    undo: async (assetId: string) => (await call('DELETE', `/decisions/${assetId}`)).json(),
  };
}
const flush = () => t.services.decisions.flush();
const isTrashed = (id: string) => mock.assets.get(id)!.isTrashed;
const paths = () => mock.log.map((l) => l.path);

test('userKey: stały dla użytkownika Immich, różny między użytkownikami, bez surowego id', async () => {
  const a = await device('anna');
  const other = await device('anna'); // drugie urządzenie, inne id konta
  const j = await device('jan');
  expect(a.userKey).toMatch(/^[0-9a-f]{32}$/);
  expect(other.id).not.toBe(a.id);
  expect(other.userKey).toBe(a.userKey);
  expect((await device('anna', a.cookie)).userKey).toBe(a.userKey);
  expect(j.userKey).not.toBe(a.userKey);
  expect(a.userKey).not.toContain(a.userId.replaceAll('-', '').slice(0, 8));
  const list = await t.app.inject({ url: '/api/accounts', cookies: { catswipe_device: a.cookie } });
  expect(list.json()).toEqual([expect.objectContaining({ id: a.id, userKey: a.userKey })]);
  expect(list.body).not.toContain(a.userId);
});

test('status: brak decyzji, keep, waiting (także bez Immich), done, cofnięcie w kolejce', async () => {
  const d = await device();
  const [x, y] = d.own;
  expect(await d.state(x)).toBe('cancelled');
  await d.call('POST', '/decisions', { assetId: y, action: 'keep' });
  expect(await d.state(y)).toBe('done');
  await d.trash(x);
  mock.state.down = true;
  expect(await d.state(x)).toBe('waiting');
  await flush();
  expect(await d.state(x)).toBe('waiting');
  mock.state.down = false;
  t.services.db.prepare('UPDATE decisions SET due_at = 0 WHERE asset_id = ?').run(x);
  await t.app.close(); // nowy start: bez przerwy po nieudanej próbie
  await start();
  await flush();
  expect(await d.state(x)).toBe('done');

  mock.state.down = true;
  expect(await d.undo(x)).toEqual({ restore: 'queued' });
  expect(await d.state(x)).toBe('waiting');
  mock.state.down = false;
  await flush();
  expect(isTrashed(x)).toBe(false);
  expect(await d.state(x)).toBe('cancelled');
});

test('cofnięcie po niepewnej wysyłce przy niedostępnym Immich: queued; niewysłanego: done', async () => {
  const d = await device();
  const [x, y] = d.own;
  await d.trash(x);
  mock.state.down = true;
  expect(await d.undo(x)).toEqual({ restore: 'done' }); // nic nie wysłano
  mock.state.down = false;
  await d.trash(y);
  const real = t.services.immich.trash.bind(t.services.immich);
  t.services.immich.trash = async (token, ids) => { await real(token, ids); throw new Error('timeout'); };
  await flush();
  mock.state.down = true;
  expect(await d.undo(y)).toEqual({ restore: 'queued' });
});

test('status: kosz wyłączony po terminie, zanim ruszy worker: cancelled i nic nie pójdzie później', async () => {
  const d = await device();
  const [x] = d.own;
  await d.trash(x);
  mock.state.trashEnabled = false;
  expect(await d.state(x)).toBe('cancelled');
  mock.state.trashEnabled = true;
  await flush();
  expect(isTrashed(x)).toBe(false);
  expect(paths()).not.toContain('/api/assets');
});

test('status: przed terminem wyłączony kosz jeszcze nie anuluje', async () => {
  await t.app.close();
  await start(60_000);
  const d = await device();
  await d.trash(d.own[0]);
  mock.state.trashEnabled = false;
  expect(await d.state(d.own[0])).toBe('waiting');
});

test('status: niepewna wysyłka przy wyłączonym koszu: done tylko gdy zasób jest w koszu', async () => {
  const d = await device();
  const [x, y] = d.own;
  const real = t.services.immich.trash.bind(t.services.immich);
  t.services.immich.trash = async (token, ids) => {
    if (ids.includes(x)) await real(token, [x]);
    throw new Error('timeout');
  };
  await d.trash(x);
  await d.trash(y);
  await flush();
  mock.state.trashEnabled = false;
  expect(await d.state(x)).toBe('done');
  expect(await d.state(y)).toBe('cancelled');
});

test('status: wygasła sesja i odrzucone usunięcie', async () => {
  const d = await device();
  const [x, y] = d.own;
  await d.trash(x);
  t.services.accounts.markExpired(d.id);
  expect(await d.state(x)).toBe('expired');
  const other = await device('anna'); // ważna sesja tego samego użytkownika wyśle kolejkę
  expect(await d.state(x)).toBe('waiting');
  await flush();
  expect(await other.state(x)).toBe('done');
  t.services.db.prepare("UPDATE decisions SET state = 'failed'").run();
  expect(await d.state(x)).toBe('failed');
  expect(await d.state(y)).toBe('cancelled');
});

test('status: tylko własne urządzenie i własny użytkownik', async () => {
  const a = await device('anna');
  const j = await device('jan');
  await a.trash(a.own[0]);
  await flush();
  const get = (accountId: string, cookie?: string) => t.app.inject({
    url: `/api/accounts/${accountId}/decisions/${a.own[0]}`, cookies: cookie ? { catswipe_device: cookie } : {},
  });
  expect((await get(a.id, j.cookie)).statusCode).toBe(404);
  expect((await get(a.id)).statusCode).toBe(404);
  expect((await get(randomUUID(), a.cookie)).statusCode).toBe(404);
  expect(await j.state(a.own[0])).toBe('cancelled');
  t.services.accounts.markExpired(a.id);
  expect((await get(a.id, j.cookie)).statusCode).toBe(404);
  expect((await get(a.id, a.cookie)).json()).toEqual({ state: 'done' });
  expect((await a.call('GET', '/decisions/nie-uuid')).statusCode).toBe(400);
});

/** zegar, który test może przesunąć; serwis musi powstać już po podmianie */
async function movableClock() {
  const real = Date.now;
  let offset = 0;
  const spy = vi.spyOn(Date, 'now').mockImplementation(() => real() + offset);
  await t.app.close();
  await start();
  return { advance: (ms: number) => (offset += ms), restore: () => spy.mockRestore() };
}

test('wygasła sesja wychodzi przy samej decyzji, nie dopiero po czasie na cofnięcie', async () => {
  const clock = await movableClock();
  const d = await device();
  const [x, y] = d.own;
  expect((await d.call('POST', '/deck', { count: 1, exclude: [], videos: false, favorites: false })).statusCode).toBe(200);
  mock.expireAll();
  clock.advance(3_000);
  const res = await d.trash(x);
  clock.restore();
  expect(res.statusCode).toBe(409);
  expect(res.json()).toMatchObject({ error: 'account_expired' });
  expect(t.services.db.prepare('SELECT 1 FROM decisions WHERE asset_id = ?').get(x)).toBeUndefined();
  expect(isTrashed(x)).toBe(false);
  expect((await d.call('POST', '/decisions', { assetId: y, action: 'keep' })).statusCode).toBe(409);
});

test('sprawdzenie sesji przy decyzji jest pamiętane i nie blokuje, gdy Immich nie odpowiada', async () => {
  const clock = await movableClock();
  const d = await device();
  const [x, y, z] = d.own;
  await d.call('POST', '/deck', { count: 1, exclude: [], videos: false, favorites: false });
  await d.trash(x);
  const checks = () => paths().filter((p) => p.endsWith('/users/me')).length;
  const before = checks();
  await d.trash(y);
  expect(checks()).toBe(before);
  mock.state.down = true;
  clock.advance(3_000);
  expect((await d.call('POST', '/decisions', { assetId: z, action: 'keep' })).statusCode).toBe(201);
  clock.restore();
});

test('cofnięcie bez zapisanej decyzji: 404 i żadnego restore w Immich', async () => {
  const d = await device();
  const partner = [...mock.assets.values()].find((a) => a.ownerId !== d.userId)!;
  for (const id of [d.own[0], partner.id, randomUUID()]) {
    const res = await d.call('DELETE', `/decisions/${id}`);
    expect(res.statusCode).toBe(404);
  }
  expect(paths()).not.toContain('/api/trash/restore/assets');
  // decyzja innego użytkownika też nie jest moja
  const j = await device('jan');
  await j.trash(j.own[0]);
  expect((await d.call('DELETE', `/decisions/${j.own[0]}`)).statusCode).toBe(404);
});

test('overdue: liczy tylko usunięcia, których wysłanie się spóźnia', async () => {
  const d = await device();
  const count = async () => (await d.call('GET', '/decisions/overdue')).json().count as number;
  const [x, y, z] = d.own;
  await d.trash(x);
  await d.trash(y);
  await d.call('POST', '/decisions', { assetId: z, action: 'keep' });
  mock.state.down = true;
  expect(await count()).toBe(0); // dopiero co zlecone
  t.services.db.prepare("UPDATE decisions SET due_at = ? WHERE action = 'trash'").run(Date.now() - 60_000);
  await flush();
  expect(await count()).toBe(2);
  mock.state.down = false;
  t.services.db.prepare("UPDATE decisions SET due_at = 0 WHERE action = 'trash'").run();
  await t.app.close(); // nowy start: bez przerwy po nieudanej próbie
  await start();
  await flush();
  expect(await count()).toBe(0);
});

test('zdjęcie usunięte przez aplikację i przywrócone w Immich wraca do talii', async () => {
  const d = await device();
  const [x] = d.own;
  const draw = async (rescan?: boolean) => (await d.call('POST', '/deck', {
    count: 50, exclude: [], videos: true, favorites: true, rescan,
  })).json() as { cards: { id: string }[]; stats: { reviewed: number; total: number } };
  const before = await draw();
  await d.trash(x);
  await flush();
  expect((await draw()).stats.reviewed).toBe(1); // indeks sprzed usunięcia nadal je widzi
  expect(await d.state(x)).toBe('done');
  mock.assets.get(x)!.isTrashed = false;
  await new Promise((r) => setTimeout(r, 5));
  const after = await draw(true);
  expect(after.stats).toMatchObject({ reviewed: 0, total: before.stats.total });
  expect(await d.state(x)).toBe('cancelled');
});

test('DELETE w trakcie zapisu unieważnia go: nic nie zostaje zapisane ani usunięte', async () => {
  const d = await device();
  const [x] = d.own;
  mock.state.latencyMs = 100;
  const post = d.trash(x);
  await new Promise((r) => setTimeout(r, 40));
  const del = await d.call('DELETE', `/decisions/${x}`);
  expect(del.statusCode).toBe(404);
  expect((await post).statusCode).toBeGreaterThanOrEqual(400);
  mock.state.latencyMs = 0;
  await flush();
  expect(await d.state(x)).toBe('cancelled');
  expect(isTrashed(x)).toBeFalsy();
  // następny zapis działa normalnie
  expect((await d.trash(x)).statusCode).toBe(201);
});

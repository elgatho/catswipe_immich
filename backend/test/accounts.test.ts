import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMockImmich } from './mock-immich.js';
import { buildApp } from '../src/app.js';
import type { Config } from '../src/config.js';

const mock = createMockImmich();
const url = await mock.listen();
afterAll(() => mock.close());

let dir: string;
let t: Awaited<ReturnType<typeof buildApp>>;
const config = (extra: Partial<Config> = {}): Config => ({
  immichUrl: url, port: 0, dataDir: dir, staticDir: path.join(dir, 'none'), tlsMode: 'proxy', undoMs: 60_000, loginLimit: 100, ...extra,
});

beforeEach(async () => {
  mock.reset();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catswipe-acc-'));
  t = await buildApp(config());
  t.services.deck.owns = async (account, id) => mock.assets.get(id)?.ownerId === account.immichUserId;
});
afterEach(async () => {
  await t.app.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const login = (name: 'anna' | 'jan', cookie?: string, password = `${name}-pass`) => t.app.inject({
  method: 'POST', url: '/api/accounts', payload: { email: `${name}@example.com`, password },
  cookies: cookie ? { catswipe_device: cookie } : {},
});
const device = async (name: 'anna' | 'jan' = 'anna') => {
  const res = await login(name);
  return { cookie: res.cookies[0].value, id: res.json().id as string, res };
};
const call = (method: 'GET' | 'POST' | 'DELETE', u: string, cookie?: string, payload?: object) =>
  t.app.inject({ method, url: u, payload, cookies: cookie ? { catswipe_device: cookie } : {} });
const assetOf = (name: 'anna' | 'jan') => {
  const owner = mock.users.find((u) => u.name.toLowerCase() === name)!.id;
  return [...mock.assets.values()].find((a) => a.ownerId === owner && a.visibility === 'timeline')!;
};
const files = () => fs.readdirSync(dir).filter((f) => f.startsWith('catswipe.db')).map((f) => fs.readFileSync(path.join(dir, f), 'latin1')).join('');

describe('konta', () => {
  test('logowanie: ciasteczko, brak sekretów w odpowiedzi i w bazie', async () => {
    const { cookie, res } = await device();
    expect(res.statusCode).toBe(201);
    expect(Object.keys(res.json()).sort()).toEqual(['email', 'id', 'name', 'status', 'userKey']);
    expect(res.cookies[0]).toMatchObject({ name: 'catswipe_device', httpOnly: true, secure: true, sameSite: 'Strict', path: '/' });
    expect(res.cookies[0].maxAge).toBeGreaterThan(30 * 86400);
    expect(Buffer.from(cookie, 'base64url').length).toBe(32);

    let token = '';
    const spy = t.services.immich.logout.bind(t.services.immich);
    t.services.immich.logout = async (tk) => { token = tk; return spy(tk); };
    const row = t.services.db.prepare('SELECT id FROM accounts').get() as { id: string };
    const session = t.services.accounts.sessionById(row.id)!;
    const data = files();
    expect(data).toContain('anna@example.com');
    for (const secret of [session.token, cookie, 'anna-pass']) expect(data).not.toContain(secret);

    await call('DELETE', `/api/accounts/${row.id}`, cookie);
    expect(token).toBe(session.token);
    expect((await call('GET', '/api/accounts', cookie)).json()).toEqual([]);
    expect(mock.log.some((l) => l.path === '/api/auth/logout')).toBe(true);
  });

  test('dwa konta na urządzeniu; ponowne logowanie odświeża to samo konto', async () => {
    const { cookie, id } = await device('anna');
    await login('jan', cookie);
    t.services.accounts.markExpired(id);
    expect((await call('GET', '/api/accounts', cookie)).json()[0].status).toBe('expired');
    expect((await login('anna', cookie)).json()).toMatchObject({ id, status: 'ok' });
    expect((await call('GET', '/api/accounts', cookie)).json()).toHaveLength(2);
  });

  test('urządzenie B nie widzi ani nie używa kont A', async () => {
    const a = await device('anna');
    const b = await device('jan');
    const asset = assetOf('anna').id;
    expect((await call('GET', '/api/accounts', b.cookie)).json().map((x: { id: string }) => x.id)).toEqual([b.id]);
    expect((await call('GET', '/api/accounts')).json()).toEqual([]);
    for (const cookie of [b.cookie, undefined, 'forged']) {
      expect((await call('DELETE', `/api/accounts/${a.id}`, cookie)).statusCode).toBe(404);
      expect((await call('POST', `/api/accounts/${a.id}/decisions`, cookie, { assetId: asset, action: 'trash' })).statusCode).toBe(404);
      expect((await call('DELETE', `/api/accounts/${a.id}/decisions/${asset}`, cookie)).statusCode).toBe(404);
      expect((await call('DELETE', `/api/accounts/${a.id}/decisions?action=keep`, cookie)).statusCode).toBe(404);
    }
    expect((await call('GET', '/api/accounts', a.cookie)).json()).toHaveLength(1);
  });

  test('złe hasło, złe dane wejściowe, obcy Origin', async () => {
    const bad = await login('anna', undefined, 'nope');
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error).toBe('invalid_credentials');
    expect(bad.cookies).toEqual([]);
    expect(bad.body).not.toContain('nope');
    for (const payload of [{}, { email: 'x', password: 'y' }, { email: 'a@b.c', password: 5 }, { email: 'a@b.c', password: 'x'.repeat(2000) }]) {
      expect((await call('POST', '/api/accounts', undefined, payload)).statusCode).toBe(400);
    }
    const text = await t.app.inject({ method: 'POST', url: '/api/accounts', headers: { 'content-type': 'text/plain' }, payload: '{}' });
    expect(text.statusCode).toBe(400);
    const cross = await t.app.inject({ method: 'POST', url: '/api/accounts', headers: { origin: 'https://evil.example' }, payload: {} });
    expect(cross.statusCode).toBe(403);
  });

  test('limit prób logowania', async () => {
    await t.app.close();
    t = await buildApp(config({ loginLimit: 3 }));
    for (let i = 0; i < 3; i++) expect((await login('anna', undefined, 'bad')).statusCode).toBe(401);
    const res = await login('anna');
    expect(res.statusCode).toBe(429);
    expect(res.json().error).toBe('rate_limited');
  });
});

describe('trasy decyzji', () => {
  test('201, a zasób partnera i cudzy dają 403', async () => {
    const { cookie, id } = await device();
    const mine = assetOf('anna').id;
    const res = await call('POST', `/api/accounts/${id}/decisions`, cookie, { assetId: mine, action: 'trash' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ assetId: mine, action: 'trash', undoMs: 60_000 });
    for (const assetId of [assetOf('jan').id, '00000000-0000-0000-0000-000000000000']) {
      for (const action of ['trash', 'keep']) {
        expect((await call('POST', `/api/accounts/${id}/decisions`, cookie, { assetId, action })).statusCode).toBe(403);
      }
    }
    expect([...t.services.decisions.decidedIds(mock.users[0].id)]).toEqual([mine]);
    for (const payload of [{ assetId: '../x', action: 'trash' }, { assetId: mine, action: 'delete' }]) {
      expect((await call('POST', `/api/accounts/${id}/decisions`, cookie, payload)).statusCode).toBe(400);
    }
    expect((await call('DELETE', `/api/accounts/${id}/decisions?action=trash`, cookie)).statusCode).toBe(400);
  });

  test('wyłączony kosz: 409 i nic w kolejce', async () => {
    const { cookie, id } = await device();
    mock.state.trashEnabled = false;
    const res = await call('POST', `/api/accounts/${id}/decisions`, cookie, { assetId: assetOf('anna').id, action: 'trash' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('trash_disabled');
    expect(t.services.decisions.decidedIds(mock.users[0].id).size).toBe(0);
  });

  test('wygasłe konto: 409, ale cofnięcie niewysłanej decyzji działa', async () => {
    const { cookie, id } = await device();
    const asset = assetOf('anna').id;
    await call('POST', `/api/accounts/${id}/decisions`, cookie, { assetId: asset, action: 'trash' });
    t.services.accounts.markExpired(id);
    const res = await call('POST', `/api/accounts/${id}/decisions`, cookie, { assetId: asset, action: 'trash' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('account_expired');
    expect((await call('DELETE', `/api/accounts/${id}/decisions/${asset}`, cookie)).json()).toEqual({ restore: 'done' });
    expect(t.services.decisions.decidedIds(mock.users[0].id).size).toBe(0);
  });

  test('usunięcie konta anuluje niewysłane usunięcia i tylko wylogowuje', async () => {
    const { cookie, id } = await device();
    const asset = assetOf('anna').id;
    await call('POST', `/api/accounts/${id}/decisions`, cookie, { assetId: asset, action: 'trash' });
    const res = await call('DELETE', `/api/accounts/${id}`, cookie);
    expect(res.statusCode).toBe(204);
    // bez tego przeglądarka jeszcze godzinę pokazywałaby podglądy usuniętego konta
    expect(res.headers['clear-site-data']).toBe('"cache"');
    expect(mock.assets.get(asset)!.isTrashed).toBe(false);
    expect(mock.log.map((l) => l.path)).toEqual(['/api/auth/logout']);
    expect(t.services.decisions.decidedIds(mock.users[0].id).size).toBe(0);
  });
});

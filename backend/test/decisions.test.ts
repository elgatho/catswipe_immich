import { afterAll, afterEach, beforeEach, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createMockImmich } from './mock-immich.js';
import { openDb } from '../src/db/index.js';
import { ImmichClient } from '../src/immich/client.js';
import { createAccountService } from '../src/accounts/index.js';
import { createDecisionService } from '../src/decisions/index.js';
import { encrypt, loadKey } from '../src/crypto/index.js';
import type { Config } from '../src/config.js';

const mock = createMockImmich();
const url = await mock.listen();
afterAll(() => {
  // w żadnym teście nie poszło force:true ani opróżnianie kosza
  expect(forced).toEqual([]);
  return mock.close();
});
const forced: unknown[] = [];

let dir: string;
let clock: number;
let s: ReturnType<typeof open>;

function open() {
  const config: Config = { immichUrl: url, port: 0, dataDir: dir, staticDir: '', tlsMode: 'proxy', undoMs: 5000, loginLimit: 10 };
  const db = openDb(dir);
  const immich = new ImmichClient(url);
  const accounts = createAccountService({ config, db, immich });
  const decisions = createDecisionService({ config, db, immich, accounts, now: () => clock });
  return { db, immich, accounts, decisions, close: () => { decisions.stop(); db.close(); } };
}

/** Konto wpisane do bazy tak, jak robi to logowanie. */
async function account(name: 'anna' | 'jan' = 'anna') {
  const u = await s.immich.login(`${name}@example.com`, `${name}-pass`);
  const id = randomUUID();
  s.db.prepare('INSERT INTO devices VALUES (?, ?, 0, 0)').run(id, id);
  s.db.prepare("INSERT INTO accounts VALUES (?, ?, ?, 'n', 'e', ?, 'ok')").run(id, id, u.userId, encrypt(loadKey(dir), u.token, id));
  return s.accounts.sessionById(id)!;
}
const assets = (userId: string) => [...mock.assets.values()].filter((a) => a.ownerId === userId && a.visibility === 'timeline').map((a) => a.id);
const trashed = (id: string) => mock.assets.get(id)!.isTrashed;
const writes = () => mock.log.filter((l) => l.path !== '/api/auth/logout');
const row = (id: string) => s.db.prepare('SELECT state, due_at, attempts FROM decisions WHERE asset_id = ?').get(id) as
  { state: string; due_at: number | null; attempts: number } | undefined;

beforeEach(() => {
  mock.reset();
  clock = 1_000_000;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catswipe-dec-'));
  s = open();
});
afterEach(() => {
  forced.push(...mock.log.filter((l) => (l.body as { force?: boolean } | undefined)?.force || l.path.includes('empty')));
  s.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('wysyłka dopiero po terminie, jedną paczką na konto', async () => {
  const a = await account('anna');
  const j = await account('jan');
  const [x, y] = assets(a.immichUserId);
  const [z] = assets(j.immichUserId);
  s.decisions.add(a, x, 'trash');
  s.decisions.add(a, y, 'trash');
  s.decisions.add(j, z, 'trash');
  clock += 4999;
  await s.decisions.flush();
  expect(writes()).toEqual([]);
  clock += 1;
  await s.decisions.flush();
  expect(writes().map((l) => (l.body as { ids: string[] }).ids.length).sort()).toEqual([1, 2]);
  expect([x, y, z].every(trashed)).toBe(true);
  expect(row(x)!.state).toBe('trashed');
});

test('cofnięcie przed terminem nic nie wysyła; po terminie przywraca z kosza', async () => {
  const a = await account();
  const [x, y] = assets(a.immichUserId);
  s.decisions.add(a, x, 'trash');
  await s.decisions.undo(a, x);
  clock += 10_000;
  await s.decisions.flush();
  expect(writes()).toEqual([]);

  s.decisions.add(a, y, 'trash');
  clock += 5000;
  await s.decisions.flush();
  expect(trashed(y)).toBe(true);
  await s.decisions.undo(a, y);
  expect(trashed(y)).toBe(false);
  expect(s.decisions.decidedIds(a.immichUserId).size).toBe(0);
});

test('cofnięcie w trakcie wysyłki nie ginie', async () => {
  const a = await account();
  const [x, y] = assets(a.immichUserId);
  s.decisions.add(a, x, 'trash');
  clock += 5000;
  mock.state.latencyMs = 50;
  const flushing = s.decisions.flush();
  s.decisions.add(a, y, 'trash');
  // y jeszcze nie wysłany: anulowanie od razu; x jest w locie: undo czeka i przywraca
  await s.decisions.undo(a, y);
  while (!row(x).attempts) await new Promise((r) => setTimeout(r, 2)); // DELETE już w locie
  const undoing = s.decisions.undo(a, x);
  await Promise.all([flushing, undoing]);
  expect(mock.log.filter((l) => l.path.startsWith('/api/')).map((l) => l.path)).toContain('/api/trash/restore/assets');
  expect(trashed(x)).toBe(false);
  expect(trashed(y)).toBe(false);
  expect(s.decisions.decidedIds(a.immichUserId).size).toBe(0);
});

test('kolejka i niewykonane przywrócenie przeżywają restart', async () => {
  const a = await account();
  const [x, y] = assets(a.immichUserId);
  s.decisions.add(a, y, 'trash');
  clock += 5000;
  await s.decisions.flush();
  mock.state.down = true;
  await s.decisions.undo(a, y); // Immich niedostępny: intencja zapisana
  expect(row(y)).toMatchObject({ state: 'pending', due_at: null });
  expect(() => s.decisions.add(a, y, 'keep')).toThrow();
  s.decisions.add(a, x, 'trash');
  s.close();

  mock.state.down = false;
  clock += 5000;
  s = open();
  await s.decisions.flush();
  expect(trashed(x)).toBe(true);
  expect(trashed(y)).toBe(false);
  expect(row(y)).toBeUndefined();
});

test('niedostępny Immich: ponawianie z narastającą przerwą', async () => {
  const a = await account();
  const [x] = assets(a.immichUserId);
  s.decisions.add(a, x, 'trash');
  const spy = s.immich.trash.bind(s.immich);
  let calls = 0;
  s.immich.trash = async (t, ids) => { calls++; return spy(t, ids); };
  mock.state.down = true;
  clock += 5000;
  await s.decisions.flush();
  mock.state.down = false;
  await s.decisions.flush(); // jeszcze w przerwie
  expect(row(x)!.state).toBe('pending');
  expect(calls).toBe(0);
  clock += 2000;
  await s.decisions.flush();
  expect(calls).toBe(1);
  expect(trashed(x)).toBe(true);
});

test('po nieudanej wysyłce cofnięcie przywraca, bo żądanie mogło dotrzeć', async () => {
  const a = await account();
  const [x] = assets(a.immichUserId);
  const spy = s.immich.trash.bind(s.immich);
  s.immich.trash = async (t, ids) => { await spy(t, ids); throw new Error('timeout'); };
  s.decisions.add(a, x, 'trash');
  clock += 5000;
  await s.decisions.flush();
  expect(trashed(x)).toBe(true);
  await s.decisions.undo(a, x);
  expect(trashed(x)).toBe(false);
});

test('wyłączenie kosza po zakolejkowaniu anuluje usunięcie; włączenie go później nic nie wysyła', async () => {
  const a = await account();
  const [x] = assets(a.immichUserId);
  s.decisions.add(a, x, 'trash');
  mock.state.trashEnabled = false;
  clock += 5000;
  await s.decisions.flush();
  expect(writes()).toEqual([]);
  expect(mock.assets.has(x)).toBe(true);
  expect(row(x)).toBeUndefined();
  expect(s.decisions.decidedIds(a.immichUserId).size).toBe(0); // wraca do talii

  mock.state.trashEnabled = true;
  clock += 100_000;
  await s.decisions.flush();
  expect(writes()).toEqual([]);
  expect(trashed(x)).toBe(false);
});

test('wyłączony kosz anuluje też usunięcia czekające na wygasłej sesji i po nieudanej wysyłce', async () => {
  const a = await account();
  const [x, y, z] = assets(a.immichUserId);
  const spy = s.immich.trash.bind(s.immich);
  s.immich.trash = async (t, ids) => { await spy(t, ids); throw new Error('timeout'); };
  s.decisions.add(a, x, 'trash'); // dotrze do Immich, ale odpowiedź zginie
  clock += 5000;
  await s.decisions.flush();
  s.immich.trash = async () => { throw new Error('down'); };
  clock += 100_000;
  s.decisions.add(a, y, 'trash');
  clock += 5000;
  await s.decisions.flush(); // y: próba, która nie dotarła
  s.decisions.add(a, z, 'trash'); // z: niewysłany
  s.immich.trash = spy;

  mock.state.trashEnabled = false;
  clock += 100_000;
  await s.decisions.flush();
  expect(row(x)!.state).toBe('trashed'); // naprawdę w koszu: da się cofnąć
  expect(row(y)).toBeUndefined();
  expect(row(z)).toBeUndefined();

  mock.state.trashEnabled = true;
  s.decisions.add(a, z, 'trash');
  s.accounts.markExpired(a.id);
  mock.state.trashEnabled = false;
  clock += 10_000; // bez sesji kosz sprawdzamy co 10 s
  await s.decisions.flush();
  expect(row(z)).toBeUndefined();
});

test('wygasła sesja: wpisy czekają i idą po ponownym dodaniu konta', async () => {
  const a = await account();
  const [x] = assets(a.immichUserId);
  s.decisions.add(a, x, 'trash');
  mock.expireAll();
  clock += 5000;
  await s.decisions.flush();
  expect(s.accounts.sessionById(a.id)).toBeNull();
  expect(row(x)!.state).toBe('pending');
  s.db.prepare('DELETE FROM accounts WHERE id = ?').run(a.id);
  await s.decisions.flush();
  expect(trashed(x)).toBe(false);

  await account(); // nowe id konta, ten sam użytkownik Immich
  await s.decisions.flush();
  expect(trashed(x)).toBe(true);
});

test('odrzucony zasób nie blokuje paczki', async () => {
  const a = await account();
  const [x] = assets(a.immichUserId);
  const gone = randomUUID();
  s.decisions.add(a, x, 'trash');
  s.decisions.add(a, gone, 'trash');
  clock += 5000;
  await s.decisions.flush();
  expect(trashed(x)).toBe(true);
  expect(row(gone)!.state).toBe('failed');
  // nieudane nie liczy się jako przejrzane – zdjęcie wróci do talii
  expect(s.decisions.decidedIds(a.immichUserId).has(gone)).toBe(false);
});

test('keep: cofnięcie usuwa wpis, reset kasuje tylko zostawione', async () => {
  const a = await account();
  const [x, y, z] = assets(a.immichUserId);
  s.decisions.add(a, x, 'keep');
  await s.decisions.undo(a, x);
  expect(row(x)).toBeUndefined();
  s.decisions.add(a, y, 'keep');
  s.decisions.add(a, z, 'trash');
  expect(s.decisions.decidedIds(a.immichUserId)).toEqual(new Set([y, z]));
  s.decisions.resetKept(a.immichUserId);
  expect(s.decisions.decidedIds(a.immichUserId)).toEqual(new Set([z]));
  expect(writes()).toEqual([]);
});

test('worker z timerem wysyła sam', async () => {
  const a = await account();
  const [x] = assets(a.immichUserId);
  s.decisions.add(a, x, 'trash');
  clock += 5000;
  s.decisions.start();
  await expect.poll(() => trashed(x)).toBe(true);
});

test('przywrócone w Immich: decyzja znika tylko dla wykonanego usunięcia i nowszej osi czasu', async () => {
  const a = await account();
  const [x, y] = assets(a.immichUserId);
  s.decisions.add(a, x, 'trash');
  clock += 5000;
  await s.decisions.flush();
  s.decisions.add(a, y, 'trash'); // jeszcze czeka
  const timeline = new Set([x, y]);
  s.decisions.backOnTimeline(a.immichUserId, timeline, clock); // oś czytana nie później niż usunięcie
  expect(row(x)?.state).toBe('trashed');
  s.decisions.backOnTimeline(a.immichUserId, new Set(), clock + 1); // nie ma go na osi
  expect(row(x)?.state).toBe('trashed');
  s.decisions.backOnTimeline(a.immichUserId, timeline, clock + 1);
  expect(row(x)).toBeUndefined();
  expect(row(y)?.state).toBe('pending');
});

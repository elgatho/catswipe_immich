import fs from 'node:fs';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { onTimeline, setup } from './deck-helpers.js';

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => { t = await setup(); });
afterEach(() => t.close());

const clip = fs.readFileSync(new URL('./fixtures/clip.webm', import.meta.url));
const get = (assetId: string, kind: 'preview' | 'video', headers: Record<string, string> = {}, account = 'acc-anna') =>
  t.app.inject({ url: `/api/accounts/${account}/assets/${assetId}/${kind}`, headers });
const own = (type: 'IMAGE' | 'VIDEO') => t.assetsOf(t.anna, (a) => onTimeline(a) && a.type === type)[0].id;

test('preview: strumień z prywatnym cache i bez tokenu', async () => {
  const r = await get(own('IMAGE'), 'preview');
  expect(r.statusCode).toBe(200);
  expect(r.headers['content-type']).toBe('image/jpeg');
  expect(r.headers['cache-control']).toMatch(/^private/);
  expect(Number(r.headers['content-length'])).toBe(r.rawPayload.length);
  expect(r.rawPayload.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  expect(JSON.stringify(r.headers)).not.toContain(t.anna.token);
});

test('video: całość i Range', async () => {
  const id = own('VIDEO');
  const full = await get(id, 'video');
  expect(full.statusCode).toBe(200);
  expect(full.headers['accept-ranges']).toBe('bytes');
  expect(full.rawPayload).toEqual(clip);
  const part = await get(id, 'video', { range: 'bytes=10-19' });
  expect(part.statusCode).toBe(206);
  expect(part.headers['content-range']).toBe(`bytes 10-19/${clip.length}`);
  expect(part.headers['content-length']).toBe('10');
  expect(part.headers['cache-control']).toMatch(/^private/);
  expect(part.rawPayload).toEqual(clip.subarray(10, 20));
  expect((await get(id, 'video', { range: 'bytes=-5' })).rawPayload).toEqual(clip.subarray(-5));
});

test('video: 416 przechodzi dalej', async () => {
  const id = own('VIDEO');
  t.immich.video = async () => new Response('x', { status: 416, headers: { 'content-range': 'bytes */100', 'set-cookie': 'a=b' } });
  const r = await get(id, 'video', { range: 'bytes=500-' });
  expect(r.statusCode).toBe(416);
  expect(r.headers['content-range']).toBe('bytes */100');
  expect(r.headers['set-cookie']).toBeUndefined();
  expect(r.rawPayload.length).toBe(0);
});

test('partner i archiwum: 403; cudze konto: 404', async () => {
  const partner = t.assetsOf(t.jan, onTimeline)[0].id;
  const archived = t.assetsOf(t.anna, (a) => a.visibility === 'archive')[0].id;
  for (const id of [partner, archived]) {
    expect((await get(id, 'preview')).statusCode).toBe(403);
    expect((await get(id, 'video')).statusCode).toBe(403);
  }
  expect((await get(partner, 'preview', {}, 'acc-jan')).statusCode).toBe(404);
});

test('zasób usunięty do kosza przez to konto nadal się wyświetla', async () => {
  const id = own('IMAGE');
  t.decide(t.anna, id);
  await t.immich.trash(t.anna.token, [id]);
  t.deck.invalidate(t.anna.immichUserId);
  expect((await get(id, 'preview')).statusCode).toBe(200);
});

test('wygasła sesja: account_expired także po zbudowaniu indeksu', async () => {
  const id = own('IMAGE');
  await get(id, 'preview');
  t.mock.expireAll();
  const r = await get(id, 'preview');
  expect(r.statusCode).toBe(409);
  expect(r.json().error).toBe('account_expired');
});

test('zasób usunięty poza aplikacją: 404 (nie 403), znika z indeksu i z liczb', async () => {
  const draw = async () => (await t.app.inject({
    method: 'POST', url: '/api/accounts/acc-anna/deck', payload: { count: 1, exclude: [], videos: true, favorites: true },
  })).json().stats as { total: number; remaining: number };
  const before = await draw();
  const id = own('IMAGE');
  t.mock.assets.delete(id);
  expect((await get(id, 'preview')).statusCode).toBe(404);
  expect((await get(id, 'preview')).statusCode).toBe(404); // drugie pytanie klienta o status
  expect(await draw()).toMatchObject({ total: before.total - 1, remaining: before.remaining - 1 });
});

test('brak samej miniatury nie usuwa zasobu z indeksu', async () => {
  const id = own('IMAGE');
  t.immich.thumbnail = async () => new Response('', { status: 404 });
  expect((await get(id, 'preview')).statusCode).toBe(502);
  expect(await t.deck.owns(t.anna, id)).toBe(true);
});

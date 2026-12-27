import { afterAll, expect, test } from 'vitest';
import { createMockImmich } from './mock-immich.js';
import { ImmichClient, ImmichAuthError } from '../src/immich/client.js';

const mock = createMockImmich();
const url = mock.listen();
afterAll(() => mock.close());

test('klient Immich rozmawia z atrapą', async () => {
  const c = new ImmichClient(await url);
  const u = await c.login('anna@example.com', 'anna-pass');
  const buckets = await c.listBuckets(u.token);
  const b = await c.getBucket(u.token, buckets[0]);
  expect(b.id.length).toBeGreaterThan(0);
  expect(new Set(b.ownerId)).toEqual(new Set([u.userId]));
  await c.trash(u.token, [b.id[0]]);
  expect(mock.assets.get(b.id[0])!.isTrashed).toBe(true);
  await c.restore(u.token, [b.id[0]]);
  expect((await c.thumbnail(u.token, b.id[0])).headers.get('content-type')).toBe('image/jpeg');
  expect((await c.video(u.token, b.id[0], 'bytes=0-9')).status).toBe(206);
  mock.expireAll();
  await expect(c.listBuckets(u.token)).rejects.toBeInstanceOf(ImmichAuthError);
});

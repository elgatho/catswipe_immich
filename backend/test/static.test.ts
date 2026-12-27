import { afterAll, beforeAll, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catswipe-static-'));
const pub = path.join(dir, 'public');
const js = 'console.log("catswipe");\n'.repeat(200);
const html = `<!doctype html><title>x</title>${'<p>catswipe</p>'.repeat(100)}`;
const png = Buffer.alloc(4000);
let t: Awaited<ReturnType<typeof buildApp>>;

beforeAll(async () => {
  fs.mkdirSync(path.join(pub, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(pub, 'index.html'), html);
  fs.writeFileSync(path.join(pub, 'assets/app.js'), js);
  fs.writeFileSync(path.join(pub, 'icon.png'), png);
  execFileSync(process.execPath, [fileURLToPath(new URL('../../docker/precompress.mjs', import.meta.url)), pub]);
  t = await buildApp({
    immichUrl: 'http://127.0.0.1:1', port: 0, dataDir: path.join(dir, 'data'), staticDir: pub,
    tlsMode: 'proxy', undoMs: 0, loginLimit: 10,
  });
});
afterAll(async () => {
  await t.app.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const get = (url: string, encoding?: string) => t.app.inject({ url, headers: encoding ? { 'accept-encoding': encoding } : {} });

test.each([
  ['/', html, 'text/html', 'no-cache'],
  ['/assets/app.js', js, 'javascript', 'immutable'],
])('%s: br i gzip z gotowych plików', async (url, body, type, cache) => {
  for (const [encoding, unpack] of [['br', zlib.brotliDecompressSync], ['gzip', zlib.gunzipSync]] as const) {
    const res = await get(url, encoding);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-encoding']).toBe(encoding);
    expect(res.headers['content-type']).toContain(type);
    expect(res.headers['cache-control']).toContain(cache);
    expect(res.headers.vary).toContain('accept-encoding');
    expect(unpack(res.rawPayload).toString()).toBe(body);
  }
  const plain = await get(url);
  expect(plain.headers['content-encoding']).toBeUndefined();
  expect(plain.payload).toBe(body);
});

test('obrazów nie kompresujemy', async () => {
  expect(fs.existsSync(path.join(pub, 'icon.png.br'))).toBe(false);
  const res = await get('/icon.png', 'br, gzip');
  expect(res.headers['content-encoding']).toBeUndefined();
  expect(res.rawPayload).toEqual(png);
});

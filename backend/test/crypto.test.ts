import { afterAll, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decrypt, encrypt, loadKey } from '../src/crypto/index.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catswipe-crypto-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

test('klucz: 32 bajty, 0600, trwały, bez plików tymczasowych', () => {
  const key = loadKey(dir);
  expect(key.length).toBe(32);
  expect(fs.statSync(path.join(dir, 'secret.key')).mode & 0o777).toBe(0o600);
  expect(loadKey(dir).equals(key)).toBe(true);
  expect(fs.readdirSync(dir)).toEqual(['secret.key']);
});

test('uszkodzony klucz nie jest po cichu zastępowany', () => {
  const bad = path.join(dir, 'bad');
  fs.mkdirSync(bad);
  fs.writeFileSync(path.join(bad, 'secret.key'), 'short');
  expect(() => loadKey(bad)).toThrow(/Invalid key/);
});

test('AES-GCM: losowy IV, AAD i manipulacja wykrywane', () => {
  const key = loadKey(dir);
  const a = encrypt(key, 'token', 'acc-1');
  expect(encrypt(key, 'token', 'acc-1')).not.toBe(a);
  expect(decrypt(key, a, 'acc-1')).toBe('token');
  expect(() => decrypt(key, a, 'acc-2')).toThrow();
  const raw = Buffer.from(a, 'base64');
  raw[raw.length - 1] ^= 1;
  expect(() => decrypt(key, raw.toString('base64'), 'acc-1')).toThrow();
});

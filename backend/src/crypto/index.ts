// Klucz $DATA_DIR/secret.key, szyfrowanie tokenów (AES-256-GCM) i skróty ciasteczek urządzeń.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Czyta klucz; gdy go brak, tworzy atomowo (plik pojawia się od razu w całości, nigdy nie jest nadpisywany). */
export function loadKey(dataDir: string): Buffer {
  const file = path.join(dataDir, 'secret.key');
  if (!fs.existsSync(file)) createKey(file);
  const key = fs.readFileSync(file);
  if (key.length !== KEY_BYTES) throw new Error(`Invalid key file ${file}: expected ${KEY_BYTES} bytes`);
  if (fs.statSync(file).mode & 0o077) fs.chmodSync(file, 0o600);
  return key;
}

function createKey(file: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(8).toString('hex')}.tmp`;
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, randomBytes(KEY_BYTES));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.linkSync(tmp, file);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') return; // inny proces był szybszy
    if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'ENOSYS') throw e;
    fs.renameSync(tmp, file); // system plików bez twardych dowiązań
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** `aad` wiąże szyfrogram z konkretnym wierszem (id konta). Wynik: base64(iv | tag | dane). */
export function encrypt(key: Buffer, plain: string, aad: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

export function decrypt(key: Buffer, sealed: string, aad: string): string {
  const buf = Buffer.from(sealed, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, buf.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(buf.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(buf.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
}

export const newDeviceToken = (): string => randomBytes(32).toString('base64url');
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

/** Publiczny identyfikator użytkownika Immich: HMAC z kluczem serwera, więc nie da się z niego odtworzyć ani sprawdzić id. */
export const userKey = (key: Buffer, immichUserId: string): string =>
  createHmac('sha256', key).update(`userKey:${immichUserId}`).digest('hex').slice(0, 32);

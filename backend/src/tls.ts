import fs from 'node:fs';
import path from 'node:path';

export interface TlsMaterial { key: Buffer; cert: Buffer; mtime: number }

export function loadTls(certDir: string): TlsMaterial {
  const cert = path.join(certDir, 'cert.pem');
  const key = path.join(certDir, 'key.pem');
  for (const f of [cert, key]) {
    try {
      fs.accessSync(f, fs.constants.R_OK);
    } catch {
      throw new Error(`Cannot read ${f} / Brak lub brak odczytu: ${f}. Put cert.pem and key.pem there, or set TLS_MODE=proxy.`);
    }
  }
  const mtime = Math.max(fs.statSync(cert).mtimeMs, fs.statSync(key).mtimeMs);
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert), mtime };
}

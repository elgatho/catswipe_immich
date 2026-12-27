import path from 'node:path';

export interface Config {
  immichUrl: string;      // bez końcowego "/" i bez "/api"
  port: number;
  dataDir: string;
  staticDir: string;
  tlsMode: 'files' | 'proxy';
  undoMs: number;
  loginLimit: number;     // próby logowania na minutę z jednego adresu
  trustProxy?: string | false; // adresy/CIDR zaufanego proxy (X-Forwarded-For)
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const immichUrl = (env.IMMICH_URL ?? '').replace(/\/+$/, '').replace(/\/api$/, '');
  if (!/^https?:\/\//.test(immichUrl)) {
    throw new Error('Set IMMICH_URL, e.g. http://immich-server:2283 / Ustaw IMMICH_URL.');
  }
  const tlsMode = env.TLS_MODE ?? 'files';
  if (tlsMode !== 'files' && tlsMode !== 'proxy') throw new Error('TLS_MODE must be "files" or "proxy".');
  return {
    immichUrl,
    port: Number(env.PORT ?? 8443),
    dataDir: path.resolve(env.DATA_DIR ?? '/data'),
    staticDir: path.resolve(env.STATIC_DIR ?? 'public'),
    tlsMode,
    undoMs: Number(env.UNDO_MS ?? 5000),
    loginLimit: Number(env.LOGIN_LIMIT ?? 10),
    trustProxy: env.TRUST_PROXY || false,
  };
}

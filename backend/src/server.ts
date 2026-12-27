import path from 'node:path';
import { loadConfig } from './config.js';
import { buildApp } from './app.js';
import { loadTls } from './tls.js';

async function main() {
  const config = loadConfig();
  const certDir = path.join(config.dataDir, 'certs');
  let tls = config.tlsMode === 'files' ? loadTls(certDir) : undefined;

  const { app, services } = await buildApp(config, {
    logger: { level: process.env.LOG_LEVEL ?? 'warn' },
    ...(tls ? { https: { key: tls.key, cert: tls.cert } } : {}),
  });

  const reloadTls = () => {
    if (!tls) return;
    try {
      const next = loadTls(certDir);
      if (next.mtime !== tls.mtime) {
        (app.server as unknown as { setSecureContext(o: object): void }).setSecureContext({ key: next.key, cert: next.cert });
        tls = next;
      }
    } catch (e) {
      app.log.error((e as Error).message);
    }
  };
  setInterval(reloadTls, 12 * 3_600_000).unref();
  process.on('SIGHUP', reloadTls);

  services.decisions.start();
  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.once(sig, () => void app.close().then(() => process.exit(0)));
  }
  await app.listen({ port: config.port, host: '0.0.0.0' });
  console.log(`Catswipe: ${tls ? 'https' : 'http'}://0.0.0.0:${config.port} -> ${config.immichUrl}`);
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});

import fs from 'node:fs';
import Fastify, { type FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import type { Config } from './config.js';
import { AppError } from './errors.js';
import { ImmichAuthError, ImmichClient } from './immich/client.js';
import { openDb } from './db/index.js';
import { createAccountService, registerAccountRoutes } from './accounts/index.js';
import { createDecisionService, registerDecisionRoutes } from './decisions/index.js';
import { createDeckService, registerDeckRoutes } from './deck/index.js';
import { registerMediaRoutes } from './media/index.js';
import type { DeckService, Services } from './types.js';
import type { ApiError, Health } from '../../shared/api.js';

const CSP = "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; " +
  "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

export async function buildApp(config: Config, options: FastifyServerOptions & { https?: unknown } = {}) {
  const app = Fastify({ bodyLimit: 64 * 1024, trustProxy: config.trustProxy ?? false, ...options } as FastifyServerOptions);
  const db = openDb(config.dataDir);
  const immich = new ImmichClient(config.immichUrl);
  const accounts = createAccountService({ config, db, immich });
  const decisions = createDecisionService({
    config, db, immich, accounts,
    onRefused: (userId, assetId, reason) => deck.forget(userId, assetId, reason),
  });
  const deck: DeckService = createDeckService({ immich, accounts, decisions });
  const services: Services = { config, db, immich, accounts, decisions, deck };

  await app.register(cookie);
  // limit włączany tylko na trasach z `config.rateLimit`
  await app.register(rateLimit, { global: false });

  app.addHook('onRequest', async (req, reply) => {
    reply.header('content-security-policy', CSP);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      if (req.headers['sec-fetch-site'] === 'cross-site') throw new AppError('forbidden');
      if (origin) {
        let host: string | null = null;
        try { host = new URL(origin).host; } catch { /* "null" */ }
        if (host !== req.headers.host) throw new AppError('forbidden', 'Bad origin');
      }
    }
  });

  app.setErrorHandler((err: any, req, reply) => {
    let e: AppError;
    if (err instanceof AppError) e = err;
    else if (err instanceof ImmichAuthError) e = new AppError('account_expired');
    else if (err.statusCode === 429) e = new AppError('rate_limited');
    else if (err.statusCode >= 400 && err.statusCode < 500) e = new AppError('bad_request');
    else {
      req.log.error(err);
      e = new AppError('internal');
    }
    // sesja wygasła w trakcie żądania dotyczącego konta
    const accountId = (req.params as { id?: string } | undefined)?.id;
    if (err instanceof ImmichAuthError && accountId) accounts.markExpired(accountId);
    return reply.code(e.statusCode).send({ error: e.code, message: e.message, reason: e.reason } satisfies ApiError);
  });

  app.get('/api/health', async (): Promise<Health> => {
    const up = await immich.ping();
    const trash = up ? await immich.trashEnabled().catch(() => false) : false;
    return { ok: true, immich: up, trash };
  });

  await registerAccountRoutes(app, services);
  await registerDecisionRoutes(app, services);
  await registerDeckRoutes(app, services);
  await registerMediaRoutes(app, services);

  if (fs.existsSync(config.staticDir)) {
    await app.register(fastifyStatic, {
      root: config.staticDir,
      // warianty .br i .gz powstają przy budowaniu obrazu (docker/precompress.mjs)
      preCompressed: true,
      setHeaders(res, file) {
        const immutable = file.includes('/assets/');
        res.header('cache-control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
      cacheControl: false,
    });
  }
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not_found', message: 'not_found' } satisfies ApiError));

  app.addHook('onClose', async () => {
    decisions.stop();
    db.close();
  });
  return { app, services };
}

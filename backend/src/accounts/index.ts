import { randomUUID } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Account, LoginRequest } from '../../../shared/api.js';
import type { AccountService, Db, RouteRegistrar } from '../types.js';
import type { Config } from '../config.js';
import type { ImmichClient } from '../immich/client.js';
import { AppError } from '../errors.js';
import { decrypt, encrypt, hashToken, loadKey, newDeviceToken, userKey } from '../crypto/index.js';
import { isUuid, jsonBody } from './validate.js';

export const DEVICE_COOKIE = 'catswipe_device';
const COOKIE_MAX_AGE = 400 * 24 * 3600; // górna granica przeglądarek; odnawiane przy każdej liście kont

interface Row {
  id: string; device_id: string; immich_user_id: string; name: string; email: string;
  token_enc: string; status: 'ok' | 'expired';
}

const toAccount = (key: Buffer, r: Row): Account =>
  ({ id: r.id, name: r.name, email: r.email, status: r.status, userKey: userKey(key, r.immich_user_id) });

function setDeviceCookie(reply: FastifyReply, token: string): void {
  reply.setCookie(DEVICE_COOKIE, token, {
    path: '/', httpOnly: true, secure: true, sameSite: 'strict', maxAge: COOKIE_MAX_AGE,
  });
}

function deviceId(db: Db, request: FastifyRequest): string | null {
  const token = request.cookies?.[DEVICE_COOKIE];
  if (!token || token.length > 128) return null;
  const row = db.prepare('SELECT id FROM devices WHERE token_hash = ?').get(hashToken(token)) as { id: string } | undefined;
  if (!row) return null;
  db.prepare('UPDATE devices SET last_seen = ? WHERE id = ?').run(Date.now(), row.id);
  return row.id;
}

/** Konto należące do urządzenia z żądania (także wygasłe); w przeciwnym razie 404. */
function ownedRow(db: Db, request: FastifyRequest, accountId: string): Row {
  const device = deviceId(db, request);
  const row = device && isUuid(accountId)
    ? db.prepare('SELECT * FROM accounts WHERE id = ? AND device_id = ?').get(accountId, device) as Row | undefined
    : undefined;
  if (!row) throw new AppError('not_found');
  return row;
}

export function createAccountService(deps: { config: Config; db: Db; immich: ImmichClient }): AccountService {
  const { config, db } = deps;
  const key = loadKey(config.dataDir);

  const markExpired = (accountId: string) => {
    db.prepare("UPDATE accounts SET status = 'expired' WHERE id = ?").run(accountId);
  };
  const open = (row: Row) => {
    try {
      return { id: row.id, immichUserId: row.immich_user_id, token: decrypt(key, row.token_enc, row.id) };
    } catch {
      markExpired(row.id); // np. podmieniony secret.key: wystarczy zalogować się ponownie
      return null;
    }
  };

  return {
    resolve(request, accountId) {
      const row = ownedRow(db, request, accountId);
      const session = row.status === 'ok' ? open(row) : null;
      if (!session) throw new AppError('account_expired');
      return session;
    },
    sessionById(accountId) {
      const row = db.prepare("SELECT * FROM accounts WHERE id = ? AND status = 'ok'").get(accountId) as Row | undefined;
      return row ? open(row) : null;
    },
    markExpired,
    listFor(request) {
      const device = deviceId(db, request);
      if (!device) return [];
      return (db.prepare('SELECT * FROM accounts WHERE device_id = ? ORDER BY rowid').all(device) as Row[]).map((r) => toAccount(key, r));
    },
  };
}

function credentials(request: FastifyRequest): LoginRequest {
  const { email, password } = jsonBody(request);
  if (typeof email !== 'string' || typeof password !== 'string') throw new AppError('bad_request');
  const mail = email.trim();
  if (mail.length < 3 || mail.length > 254 || !mail.includes('@')) throw new AppError('bad_request');
  if (!password || password.length > 1024) throw new AppError('bad_request');
  return { email: mail, password };
}

/** /api/accounts (GET, POST), /api/accounts/:id (DELETE) */
export const registerAccountRoutes: RouteRegistrar = (app, services) => {
  const { db, immich, config } = services;
  const key = loadKey(config.dataDir);
  const logout = async (token: string) => {
    try { await immich.logout(token); } catch { /* sesja już nieważna lub Immich niedostępny */ }
  };
  const tokenOf = (row: Row): string | null => {
    try { return decrypt(key, row.token_enc, row.id); } catch { return null; }
  };

  app.get('/api/accounts', async (request, reply) => {
    const list = services.accounts.listFor(request);
    const cookie = request.cookies[DEVICE_COOKIE];
    if (cookie && list.length) setDeviceCookie(reply, cookie);
    reply.header('cache-control', 'no-store');
    return list;
  });

  app.post('/api/accounts', {
    config: { rateLimit: { max: config.loginLimit, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { email, password } = credentials(request);
    const user = await immich.login(email, password);

    let device = deviceId(db, request);
    let cookie = request.cookies[DEVICE_COOKIE]!;
    if (!device) {
      device = randomUUID();
      cookie = newDeviceToken();
      db.prepare('INSERT INTO devices (id, token_hash, created_at, last_seen) VALUES (?, ?, ?, ?)')
        .run(device, hashToken(cookie), Date.now(), Date.now());
    }

    // od odczytu do zapisu bez `await`, więc równoległe logowania nie zdublują konta
    const old = db.prepare('SELECT * FROM accounts WHERE device_id = ? AND immich_user_id = ?')
      .get(device, user.userId) as Row | undefined;
    const id = old?.id ?? randomUUID();
    db.prepare(`
      INSERT INTO accounts (id, device_id, immich_user_id, name, email, token_enc, status)
      VALUES (?, ?, ?, ?, ?, ?, 'ok')
      ON CONFLICT (device_id, immich_user_id)
      DO UPDATE SET name = excluded.name, email = excluded.email, token_enc = excluded.token_enc, status = 'ok'
    `).run(id, device, user.userId, user.name, user.email, encrypt(key, user.token, id));

    const oldToken = old && tokenOf(old);
    if (oldToken) await logout(oldToken);

    setDeviceCookie(reply, cookie);
    reply.header('cache-control', 'no-store');
    return reply.code(201).send({
      id, name: user.name, email: user.email, status: 'ok', userKey: userKey(key, user.userId),
    } satisfies Account);
  });

  app.delete<{ Params: { id: string } }>('/api/accounts/:id', async (request, reply) => {
    const row = ownedRow(db, request, request.params.id);
    const session = services.accounts.sessionById(row.id);
    // konto znika i niewysłane usunięcia są anulowane przed pierwszym `await`
    db.prepare('DELETE FROM accounts WHERE id = ?').run(row.id);
    try {
      await services.decisions.dropAccount(row.id, session);
    } catch (e) {
      request.log.error(e);
    }
    const token = tokenOf(row);
    if (token) await logout(token);
    // podglądy usuniętego konta nie mogą zostać w pamięci przeglądarki
    return reply.header('clear-site-data', '"cache"').code(204).send();
  });
};

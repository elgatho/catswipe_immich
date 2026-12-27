// Wspólne dla testów talii i mediów: atrapa Immich + proste atrapy AccountService/DecisionService.
import Fastify from 'fastify';
import { createMockImmich, type MockAsset, type MockOptions } from './mock-immich.js';
import { ImmichAuthError, ImmichClient } from '../src/immich/client.js';
import { createDeckService, registerDeckRoutes } from '../src/deck/index.js';
import { registerMediaRoutes } from '../src/media/index.js';
import { AppError } from '../src/errors.js';
import type { AccountService, AccountSession, DecisionService, Services } from '../src/types.js';

export async function setup(options: MockOptions = {}) {
  const mock = createMockImmich(options);
  const immich = new ImmichClient(await mock.listen());
  const login = async (who: 'anna' | 'jan'): Promise<AccountSession> => {
    const u = await immich.login(`${who}@example.com`, `${who}-pass`);
    return { id: `acc-${who}`, immichUserId: u.userId, token: u.token };
  };
  const anna = await login('anna');
  const jan = await login('jan');
  const decided = new Map<string, Set<string>>();
  const decidedFor = (user: string) => decided.get(user) ?? decided.set(user, new Set()).get(user)!;
  const decisions = { backOnTimeline: () => {}, decidedIds: (user: string) => new Set(decidedFor(user)) } as unknown as DecisionService;
  // „to urządzenie” ma tylko konto Anny
  const accounts = {
    resolve(_req: unknown, id: string) {
      if (id !== anna.id) throw new AppError('not_found');
      return anna;
    },
  } as unknown as AccountService;
  const clock = { now: 1_000_000 };
  const deck = createDeckService({ immich, accounts, decisions, now: () => clock.now });
  const app = Fastify();
  app.setErrorHandler((err: any, _req, reply) => {
    const e = err instanceof AppError ? err : err instanceof ImmichAuthError ? new AppError('account_expired') : null;
    return reply.code(e?.statusCode ?? err.statusCode ?? 500).send({ error: e?.code ?? 'internal', message: err.message });
  });
  const services = { immich, accounts, decisions, deck } as unknown as Services;
  await registerDeckRoutes(app, services);
  await registerMediaRoutes(app, services);

  const assetsOf = (s: AccountSession, filter: (a: MockAsset) => boolean = () => true) =>
    [...mock.assets.values()].filter((a) => a.ownerId === s.immichUserId && filter(a));

  return {
    mock, immich, anna, jan, deck, app, clock, assetsOf,
    decide: (s: AccountSession, id: string) => decidedFor(s.immichUserId).add(id),
    close: async () => { await app.close(); await mock.close(); },
  };
}

export const onTimeline = (a: MockAsset) => a.visibility === 'timeline' && !a.isTrashed;

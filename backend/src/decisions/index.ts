// Kolejka decyzji w SQLite.
//
// Znaczenie pól dla action='trash':
//   pending, due_at = liczba, attempts = 0  – czeka, nic nie wysłano; cofnięcie tylko usuwa wiersz
//   pending, due_at = liczba, attempts > 0  – żądanie mogło dotrzeć do Immich; cofnięcie wymaga przywrócenia
//   pending, due_at = NULL                  – cofnięte, czeka na przywrócenie z kosza
//   trashed                                 – w koszu Immich
//   failed                                  – Immich odrzucił żądanie (np. zasób już nie istnieje)
//   failed + reason                         – nie wysłane: zdjęcie zmieniło się w Immich (odmowa)
//
// Przed wysłaniem każdy zasób jest czytany od nowa z Immich. Gdy nie da się tego zrobić,
// wiersz czeka (nic nie jest usuwane), a gdy zdjęcie przestało się kwalifikować – odmowa.
//
// Niewysłane usunięcia są anulowane (wiersz znika, zasób wraca do talii), gdy kosz Immich
// zostanie wyłączony albo konto, z którego je zlecono, zostanie usunięte.
//
// Wiersze należą do użytkownika Immich. `account_id` to tylko preferowana sesja: gdy konto
// wygasło lub zostało usunięte, worker bierze dowolną ważną sesję tego samego użytkownika
// (także po ponownym dodaniu konta, z nowym id).
import type { Action, DecisionRequest, DecisionResponse, DecisionStatus, HistoryResponse, Refusal, OverdueResponse, UndoResponse } from '../../../shared/api.js';
import type { FastifyRequest } from 'fastify';
import type { AccountService, AccountSession, Db, DecisionService, RouteRegistrar } from '../types.js';
import type { Config } from '../config.js';
import { ImmichAuthError, type ImmichClient } from '../immich/client.js';
import { AppError } from '../errors.js';
import { assetInfo, refusalOf } from '../immich/state.js';
import { mapLimit } from '../deck/library.js';
import { isUuid, jsonBody } from '../accounts/validate.js';

const TICK_MS = 500;
/** tyle po terminie wysłania usunięcie uznajemy za zaległe */
const OVERDUE_MS = 3000;
const BATCH = 100;
/** mniejsze paczki: krótki odstęp między sprawdzeniem zasobu a jego usunięciem */
const TRASH_BATCH = 24;
const CHECK_CONCURRENCY = 8;
const MAX_BACKOFF_MS = 60_000;
const TRASH_RECHECK_MS = 10_000;
const HISTORY_LIMIT = 20;

interface Row {
  immich_user_id: string; asset_id: string; account_id: string; action: Action;
  state: 'kept' | 'pending' | 'trashed' | 'failed'; due_at: number | null; attempts: number;
  favorite_seen: number; file_name: string | null; reason: Refusal | null;
}

const unsent = (r: Row) => r.state === 'pending' && r.due_at !== null && r.attempts === 0;
const maybeTrashed = (r: Row | undefined): boolean =>
  !!r && r.action === 'trash' && (r.state === 'trashed' || (r.state === 'pending' && !unsent(r)));

/** Immich odpowiedział i odmówił (4xx) – ponawianie tego samego żądania nie pomoże. */
const rejected = (e: unknown) =>
  e instanceof AppError && Math.floor((e.upstreamStatus ?? 0) / 100) === 4 && ![408, 429].includes(e.upstreamStatus!);

export function createDecisionService(deps: {
  config: Config; db: Db; immich: ImmichClient; accounts: AccountService; now?: () => number;
  onRefused?: (immichUserId: string, assetId: string, reason: Refusal) => void;
}): DecisionService {
  const { config, db, immich, accounts } = deps;
  const now = deps.now ?? Date.now;
  const locks = new Map<string, Promise<unknown>>();
  const backoff = new Map<string, { failures: number; until: number }>();
  const trashChecked = new Map<string, number>(); // dla użytkowników bez ważnej sesji
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  /** Operacje w Immich dla jednego użytkownika idą po kolei, więc cofnięcie nie wyprzedzi wysyłki. */
  function locked<T>(userId: string, work: () => Promise<T>): Promise<T> {
    const run = (locks.get(userId) ?? Promise.resolve()).then(work, work);
    const tail = run.catch(() => {}).then(() => {
      if (locks.get(userId) === tail) locks.delete(userId);
    });
    locks.set(userId, tail);
    return run;
  }

  const get = (userId: string, assetId: string) =>
    db.prepare('SELECT * FROM decisions WHERE immich_user_id = ? AND asset_id = ?').get(userId, assetId) as Row | undefined;
  const remove = (userId: string, assetId: string) => {
    db.prepare('DELETE FROM decisions WHERE immich_user_id = ? AND asset_id = ?').run(userId, assetId);
  };
  // poniższe zmieniają wiersz tylko, gdy nikt go w międzyczasie nie zmienił (due_at bez zmian)
  const same = 'WHERE immich_user_id = ? AND asset_id = ? AND state = \'pending\' AND due_at IS ?';
  const args = (r: Row) => [r.immich_user_id, r.asset_id, r.due_at] as const;
  const markTrashed = (r: Row) => {
    db.prepare(`UPDATE decisions SET state = 'trashed', trashed_at = ? ${same}`).run(now(), ...args(r));
  };

  function sessionFor(userId: string, preferred: string): AccountSession | null {
    const ids = db.prepare("SELECT id FROM accounts WHERE immich_user_id = ? AND status = 'ok' ORDER BY id = ? DESC")
      .all(userId, preferred) as { id: string }[];
    for (const { id } of ids) {
      const session = accounts.sessionById(id);
      if (session) return session;
    }
    return null;
  }

  function delay(userId: string): void {
    const failures = (backoff.get(userId)?.failures ?? 0) + 1;
    backoff.set(userId, { failures, until: now() + Math.min(1000 * 2 ** failures, MAX_BACKOFF_MS) });
  }

  /** Jedna paczka: trash albo restore. Rzuca przy 401 i błędach przejściowych. */
  async function send(session: AccountSession, restore: boolean, rows: Row[]): Promise<void> {
    if (stopped) return;
    // zaznaczenie „wysłane” synchronicznie przed żądaniem; wiersze cofnięte w międzyczasie odpadają
    const mark = db.prepare(`UPDATE decisions SET attempts = attempts + 1 ${same}`);
    const live = rows.filter((r) => mark.run(...args(r)).changes === 1);
    if (!live.length) return;
    try {
      const ids = live.map((r) => r.asset_id);
      if (restore) await immich.restore(session.token, ids);
      else await immich.trash(session.token, ids);
    } catch (e) {
      if (!rejected(e)) throw e;
      if (stopped) return;
      if (live.length > 1) {
        // jeden zły zasób nie może blokować paczki
        for (const r of live) await send(session, restore, [r]);
      } else if (restore) {
        db.prepare(`DELETE FROM decisions ${same}`).run(...args(live[0]));
      } else {
        db.prepare(`UPDATE decisions SET state = 'failed' ${same}`).run(...args(live[0]));
      }
      return;
    }
    if (stopped) return; // baza może być już zamknięta; po starcie wyślemy ponownie
    for (const r of live) {
      if (restore) db.prepare(`DELETE FROM decisions ${same}`).run(...args(r));
      else markTrashed(r);
    }
  }

  /**
   * Usunięcia, których nie wolno już wysłać. Niewysłane znikają od razu. Te, które mogły dotrzeć
   * do Immich, zostają jako `trashed`, jeśli zasób naprawdę jest w koszu, inaczej też znikają.
   */
  async function cancelDeletions(rows: Row[], session: AccountSession | null): Promise<void> {
    const drop = db.prepare(`DELETE FROM decisions ${same} AND attempts = ?`);
    for (const r of rows) if (unsent(r)) drop.run(...args(r), 0);
    for (const r of rows.filter((x) => !unsent(x))) {
      let inTrash = false;
      if (session) {
        try {
          inTrash = (await immich.getAsset(session.token, r.asset_id)).isTrashed === true;
        } catch { /* nie da się sprawdzić: ważniejsze, żeby nic nie poszło później */ }
      }
      if (stopped) return;
      if (inTrash) markTrashed(r);
      else drop.run(...args(r), r.attempts);
    }
  }

  /**
   * Czyta od nowa każdy zasób tuż przed usunięciem. Zwraca wiersze, które nadal wolno wysłać,
   * i pierwszy błąd odczytu (te wiersze zostają w kolejce).
   */
  async function recheck(session: AccountSession, rows: Row[]): Promise<{ ok: Row[]; error?: unknown }> {
    let error: unknown;
    const checked = await mapLimit(rows, CHECK_CONCURRENCY, async (r) => {
      try {
        return { r, info: await assetInfo(immich, session.token, r.asset_id) };
      } catch (e) {
        if (e instanceof ImmichAuthError) throw e;
        error ??= e;
        return null;
      }
    });
    const ok: Row[] = [];
    if (stopped) return { ok, error };
    for (const c of checked) {
      if (!c) continue;
      const { r, info } = c;
      // po wysłanym żądaniu „w koszu” znaczy, że to my go tam wyrzuciliśmy
      if (r.attempts > 0 && info?.ownerId === r.immich_user_id && info.isTrashed === true) {
        markTrashed(r);
        continue;
      }
      const reason = refusalOf(info, r.immich_user_id, r.favorite_seen === 1);
      if (!reason) ok.push(r);
      else if (db.prepare(`UPDATE decisions SET state = 'failed', reason = ? ${same}`).run(reason, ...args(r)).changes) {
        deps.onRefused?.(r.immich_user_id, r.asset_id, reason);
      }
    }
    return { ok, error };
  }

  const pendingOf = (userId: string) =>
    db.prepare("SELECT * FROM decisions WHERE immich_user_id = ? AND state = 'pending'").all(userId) as Row[];

  async function sendRestores(session: AccountSession, rows: Row[]): Promise<void> {
    const restores = rows.filter((r) => r.due_at === null);
    for (let i = 0; i < restores.length; i += BATCH) await send(session, true, restores.slice(i, i + BATCH));
  }

  function failed(userId: string, session: AccountSession | null, e: unknown): void {
    if (stopped) return;
    if (session && e instanceof ImmichAuthError) {
      // tylko jeśli to nadal ten sam token (w międzyczasie mogło być ponowne logowanie)
      if (accounts.sessionById(session.id)?.token === session.token) accounts.markExpired(session.id);
    } else delay(userId);
  }

  async function flushUser(userId: string): Promise<void> {
    if (stopped || (backoff.get(userId)?.until ?? 0) > now()) return;
    const rows = db.prepare("SELECT * FROM decisions WHERE immich_user_id = ? AND state = 'pending' AND (due_at IS NULL OR due_at <= ?)")
      .all(userId, now()) as Row[];
    if (!rows.length) return;
    const session = sessionFor(userId, rows[0].account_id);
    try {
      if (session) await sendRestores(session, rows);
      const trashes = rows.filter((r) => r.due_at !== null);
      // bez sesji nic nie wysyłamy, ale wyłączony kosz i tak anuluje czekające usunięcia
      if (!trashes.length || (!session && now() - (trashChecked.get(userId) ?? -Infinity) < TRASH_RECHECK_MS)) return;
      trashChecked.set(userId, now());
      let unchecked: unknown;
      for (let i = 0; i < trashes.length; i += TRASH_BATCH) {
        let batch = trashes.slice(i, i + TRASH_BATCH);
        if (session) {
          const result = await recheck(session, batch);
          batch = result.ok;
          unchecked ??= result.error;
        }
        if (stopped) return;
        // bez kosza Immich usunąłby trwale, więc sprawdzamy tuż przed wysyłką
        if (!(await immich.trashEnabled())) {
          if (!stopped) await cancelDeletions(pendingOf(userId).filter((r) => r.due_at !== null), session);
          break;
        }
        if (!session) return;
        await send(session, false, batch);
      }
      if (unchecked) throw unchecked;
      backoff.delete(userId);
    } catch (e) {
      failed(userId, session, e);
    }
  }

  async function flush(): Promise<void> {
    if (stopped) return;
    const users = db.prepare("SELECT DISTINCT immich_user_id FROM decisions WHERE state = 'pending' AND (due_at IS NULL OR due_at <= ?)")
      .all(now()) as { immich_user_id: string }[];
    await Promise.all(users.map((u) => locked(u.immich_user_id, () => flushUser(u.immich_user_id))));
  }

  async function dropAccount(accountId: string, session: AccountSession | null): Promise<void> {
    const users = db.prepare("SELECT DISTINCT immich_user_id FROM decisions WHERE state = 'pending' AND account_id = ?")
      .all(accountId) as { immich_user_id: string }[];
    // synchronicznie, żeby worker nie zdążył niczego wysłać
    db.prepare("DELETE FROM decisions WHERE account_id = ? AND state = 'pending' AND due_at IS NOT NULL AND attempts = 0")
      .run(accountId);
    await Promise.all(users.map(({ immich_user_id: userId }) => locked(userId, async () => {
      if (stopped) return;
      const mine = () => pendingOf(userId).filter((r) => r.account_id === accountId);
      await cancelDeletions(mine().filter((r) => r.due_at !== null), session);
      if (!session || stopped) return;
      try {
        await sendRestores(session, mine());
      } catch (e) {
        failed(userId, session, e); // przywrócenie pójdzie z inną sesją tego użytkownika
      }
    })));
  }

  return {
    decidedIds(immichUserId) {
      // nieudane usunięcie to brak decyzji: zdjęcie wraca do talii i nie liczy się jako przejrzane
      const rows = db.prepare('SELECT asset_id FROM decisions WHERE immich_user_id = ? AND state != \'failed\'').all(immichUserId) as { asset_id: string }[];
      return new Set(rows.map((r) => r.asset_id));
    },

    backOnTimeline(immichUserId, timeline, builtAt) {
      // tylko `trashed`: czekające (pending) rozstrzyga worker. Stare wiersze bez `trashed_at` = sprzed startu.
      const rows = db.prepare("SELECT asset_id FROM decisions WHERE immich_user_id = ? AND state = 'trashed' AND COALESCE(trashed_at, 0) < ?")
        .all(immichUserId, builtAt) as { asset_id: string }[];
      for (const { asset_id: id } of rows) if (timeline.has(id)) remove(immichUserId, id);
    },

    add(account, assetId, action, card) {
      const row = get(account.immichUserId, assetId);
      if (action === 'keep') {
        // nie wolno zgubić informacji, że zasób trzeba jeszcze przywrócić (najpierw `undo`)
        if (maybeTrashed(row)) throw new AppError('immich_unreachable', 'Restore pending');
      } else if (row?.action === 'trash') {
        if (row.state === 'trashed' || (row.state === 'pending' && row.due_at !== null)) return; // powtórka
      }
      // ponowne usunięcie przed przywróceniem: zachowujemy `attempts`, bo zasób może już być w koszu
      const attempts = row?.state === 'pending' ? row.attempts : 0;
      db.prepare(`
        INSERT OR REPLACE INTO decisions
          (immich_user_id, asset_id, account_id, action, state, due_at, attempts, decided_at, favorite_seen, file_name)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(account.immichUserId, assetId, account.id, action,
        action === 'keep' ? 'kept' : 'pending', action === 'keep' ? null : now() + config.undoMs, attempts, now(),
        card?.favoriteSeen ? 1 : 0, card?.fileName ?? null);
    },

    /** Pusty `account.token` = wygasłe konto: anulowanie działa, przywrócenie czeka na logowanie (409). */
    async undo(account, assetId) {
      const userId = account.immichUserId;
      const cancel = (): boolean => {
        const row = get(userId, assetId);
        if (row && !(row.action === 'keep' || row.state === 'failed' || unsent(row))) return false;
        if (row) remove(userId, assetId);
        return true;
      };
      if (cancel()) return 'done'; // bez czekania na trwającą wysyłkę innych zasobów
      return locked(userId, async () => {
        if (cancel()) return 'done';
        if (stopped) throw new AppError('internal'); // nic nie zapisano, więc nie udajemy sukcesu
        // najpierw trwały zapis intencji, potem żądanie
        db.prepare("UPDATE decisions SET state = 'pending', due_at = NULL, account_id = ? WHERE immich_user_id = ? AND asset_id = ?")
          .run(account.id, userId, assetId);
        if (!account.token) throw new AppError('account_expired');
        try {
          await immich.restore(account.token, [assetId]);
        } catch (e) {
          if (e instanceof ImmichAuthError) throw e;
          if (rejected(e)) {
            if (!stopped) remove(userId, assetId);
            throw e;
          }
          return 'queued'; // Immich niedostępny: worker przywróci później
        }
        if (!stopped) {
          db.prepare("DELETE FROM decisions WHERE immich_user_id = ? AND asset_id = ? AND state = 'pending' AND due_at IS NULL")
            .run(userId, assetId);
        }
        return 'done';
      });
    },

    async status(account, assetId) {
      const userId = account.immichUserId;
      const due = (r: Row | undefined) => r?.state === 'pending' && r.due_at !== null && r.due_at <= now();
      // worker mógł jeszcze nie zauważyć wyłączonego kosza; anulujemy trwale, żeby nic nie poszło po jego włączeniu
      if (due(get(userId, assetId)) && (await immich.trashEnabled().catch(() => true)) === false) {
        await locked(userId, async () => {
          const row = get(userId, assetId);
          if (!stopped && due(row)) await cancelDeletions([row!], sessionFor(userId, account.id));
        });
      }
      const row = get(userId, assetId);
      if (!row) return 'cancelled';
      if (row.state === 'failed') return row.reason ? 'refused' : 'failed';
      if (row.state !== 'pending') return 'done';
      return sessionFor(userId, row.account_id) ? 'waiting' : 'expired';
    },

    overdue(immichUserId) {
      const { n } = db.prepare(`
        SELECT COUNT(*) AS n FROM decisions
        WHERE immich_user_id = ? AND state = 'pending' AND action = 'trash' AND due_at IS NOT NULL AND due_at <= ?
      `).get(immichUserId, now() - OVERDUE_MS) as { n: number };
      return n;
    },

    takeRefusals(immichUserId) {
      const rows = db.prepare('SELECT * FROM decisions WHERE immich_user_id = ? AND reason IS NOT NULL AND told = 0')
        .all(immichUserId) as Row[];
      db.prepare('UPDATE decisions SET told = 1 WHERE immich_user_id = ? AND reason IS NOT NULL').run(immichUserId);
      return rows.map((r) => ({ assetId: r.asset_id, name: r.file_name ?? '', reason: r.reason! }));
    },

    resetKept(immichUserId) {
      db.prepare("DELETE FROM decisions WHERE immich_user_id = ? AND state = 'kept'").run(immichUserId);
    },

    recent(immichUserId, limit) {
      return db.prepare(`
        SELECT asset_id AS assetId, action FROM decisions
        WHERE immich_user_id = ? AND (state IN ('kept', 'trashed') OR (state = 'pending' AND due_at IS NOT NULL))
        ORDER BY decided_at DESC, rowid DESC LIMIT ?
      `).all(immichUserId, limit) as { assetId: string; action: Action }[];
    },

    dropAccount,
    flush,

    start() {
      if (timer) return;
      stopped = false;
      const tick = () => void flush().catch(() => {});
      timer = setInterval(tick, TICK_MS);
      timer.unref();
      tick();
    },

    stop() {
      stopped = true;
      clearInterval(timer);
      timer = undefined;
    },
  };
}

function decisionRequest(body: Record<string, unknown>): DecisionRequest {
  const { assetId, action, favorite } = body;
  if (!isUuid(assetId) || (action !== 'keep' && action !== 'trash')) throw new AppError('bad_request');
  if (favorite !== undefined && typeof favorite !== 'boolean') throw new AppError('bad_request');
  return { assetId, action, favorite: favorite === true };
}

/** /api/accounts/:id/decisions (POST, DELETE ?action=keep), .../decisions/:assetId (GET, DELETE), .../history (GET) */
export const registerDecisionRoutes: RouteRegistrar = (app, services) => {
  const { db, config, immich } = services;
  const rowOf = (userId: string, assetId: string) =>
    db.prepare('SELECT * FROM decisions WHERE immich_user_id = ? AND asset_id = ?').get(userId, assetId) as Row | undefined;

  /** Cofnięcie; po przywróceniu z kosza talia musi przeczytać oś czasu od nowa. */
  async function undo(account: AccountSession, assetId: string): Promise<UndoResponse['restore']> {
    const restoring = maybeTrashed(rowOf(account.immichUserId, assetId));
    const restore = await services.decisions.undo(account, assetId);
    if (restoring) services.deck.invalidate(account.immichUserId);
    return restore;
  }

  /** Jak `resolve`, ale wpuszcza też wygasłe konto tego urządzenia (z pustym tokenem). */
  function resolveOwned(request: FastifyRequest, id: string): AccountSession {
    try {
      return services.accounts.resolve(request, id);
    } catch (e) {
      if (!(e instanceof AppError) || e.code !== 'account_expired') throw e;
      // własność konta sprawdzona (inaczej byłoby 404)
      const row = db.prepare('SELECT immich_user_id FROM accounts WHERE id = ?').get(id) as { immich_user_id: string };
      return { id, immichUserId: row.immich_user_id, token: '' };
    }
  }

  /** zapisy w toku (użytkownik + zasób); DELETE w tym czasie je unieważnia */
  const saving = new Map<string, Set<{ cancelled: boolean }>>();

  app.post<{ Params: { id: string } }>('/api/accounts/:id/decisions', async (request, reply) => {
    const account = services.accounts.resolve(request, request.params.id);
    const { assetId, action, favorite = false } = decisionRequest(jsonBody(request));
    const key = `${account.immichUserId}:${assetId}`;
    const attempt = { cancelled: false };
    const running = saving.get(key) ?? new Set();
    saving.set(key, running.add(attempt));
    try {
      await save(request, account, assetId, action, favorite, attempt);
    } finally {
      running.delete(attempt);
      if (!running.size) saving.delete(key);
    }
    return reply.code(201).send({ assetId, action, undoMs: config.undoMs } satisfies DecisionResponse);
  });

  async function save(
    request: FastifyRequest<{ Params: { id: string } }>, account: AccountSession, assetId: string,
    action: Action, favorite: boolean, attempt: { cancelled: boolean },
  ): Promise<void> {
    if (action === 'trash' && !(await immich.trashEnabled())) throw new AppError('trash_disabled');
    await services.deck.verifySession(account);
    let fileName = '';
    const row = rowOf(account.immichUserId, assetId);
    // powtórka przyjętego usunięcia niczego nie dodaje, więc nie ma czego sprawdzać
    const repeat = row?.action === 'trash' && (row.state === 'trashed' || (row.state === 'pending' && row.due_at !== null));
    if (action === 'trash' && !repeat) {
      // świeży odczyt: indeks talii może mieć 10 minut. Błąd sieci = nic nie zapisujemy, można ponowić.
      const info = await assetInfo(immich, account.token, assetId);
      const reason = refusalOf(info, account.immichUserId, favorite, maybeTrashed(row));
      if (reason === 'foreign' || (reason === 'gone' && !services.deck.indexed(account.immichUserId, assetId))) {
        throw new AppError('forbidden');
      }
      if (reason) {
        services.deck.forget(account.immichUserId, assetId, reason);
        throw new AppError('asset_changed', 'asset_changed', undefined, reason);
      }
      fileName = info!.originalFileName;
    }
    if (!(await services.deck.owns(account, assetId))) throw new AppError('forbidden');
    if (action === 'keep') await undo(account, assetId);
    services.accounts.resolve(request, request.params.id); // konto mogło zostać usunięte w trakcie
    // klient przestał czekać i cofnął ten zapis: nie wolno go teraz przyjąć
    if (attempt.cancelled) throw new AppError('immich_unreachable', 'Cancelled');
    services.decisions.add(account, assetId, action, { favoriteSeen: favorite, fileName });
  }

  app.get<{ Params: { id: string } }>('/api/accounts/:id/history', async (request, reply) => {
    const account = services.accounts.resolve(request, request.params.id);
    const rows = services.decisions.recent(account.immichUserId, HISTORY_LIMIT);
    const cards = await services.deck.cards(account, rows.map((r) => r.assetId));
    reply.header('cache-control', 'private, no-store');
    return {
      items: rows.flatMap(({ action }, i) => (cards[i] ? [{ action, card: cards[i] }] : [])),
      refused: services.decisions.takeRefusals(account.immichUserId),
    } satisfies HistoryResponse;
  });

  app.get<{ Params: { id: string } }>('/api/accounts/:id/decisions/overdue', async (request) => {
    const account = resolveOwned(request, request.params.id);
    return { count: services.decisions.overdue(account.immichUserId) } satisfies OverdueResponse;
  });

  app.get<{ Params: { id: string; assetId: string } }>('/api/accounts/:id/decisions/:assetId', async (request, reply) => {
    const { id, assetId } = request.params;
    const account = resolveOwned(request, id);
    if (!isUuid(assetId)) throw new AppError('bad_request');
    reply.header('cache-control', 'private, no-store');
    const state = await services.decisions.status(account, assetId);
    if (state !== 'refused') return { state } satisfies DecisionStatus;
    db.prepare('UPDATE decisions SET told = 1 WHERE immich_user_id = ? AND asset_id = ?').run(account.immichUserId, assetId);
    return { state, reason: rowOf(account.immichUserId, assetId)!.reason! } satisfies DecisionStatus;
  });

  app.delete<{ Params: { id: string; assetId: string } }>('/api/accounts/:id/decisions/:assetId', async (request) => {
    const { id, assetId } = request.params;
    const account = resolveOwned(request, id); // anulowanie nie wymaga sesji
    if (!isUuid(assetId)) throw new AppError('bad_request');
    for (const attempt of saving.get(`${account.immichUserId}:${assetId}`) ?? []) attempt.cancelled = true;
    // bez zapisanej decyzji nie ma czego cofać – inaczej dałoby się „przywrócić” dowolny zasób (np. partnera)
    if (!rowOf(account.immichUserId, assetId)) throw new AppError('not_found', 'No decision for this asset');
    return { restore: await undo(account, assetId) } satisfies UndoResponse;
  });

  app.delete<{ Params: { id: string }; Querystring: { action?: string } }>('/api/accounts/:id/decisions', async (request, reply) => {
    const account = services.accounts.resolve(request, request.params.id);
    if (request.query.action !== 'keep') throw new AppError('bad_request');
    services.decisions.resetKept(account.immichUserId);
    return reply.code(204).send();
  });
};

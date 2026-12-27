import { AppError } from '../errors.js';
import { assetInfo, refusalOf } from '../immich/state.js';
import { ImmichAuthError, type AssetInfo, type ImmichClient } from '../immich/client.js';
import type { AccountService, AccountSession, DeckService, DecisionService, RouteRegistrar } from '../types.js';
import type { Card, CheckRequest, CheckResponse, DeckRequest, DeckResponse, Refusal } from '../../../shared/api.js';
import { Library, mapLimit, type Entry, type Index } from './library.js';

const TTL_MS = 10 * 60_000;
export const MAX_COUNT = 50;
export const MAX_EXCLUDE = 1000;
const DETAIL_CONCURRENCY = 10;
export const MAX_CHECK = 50;
const SESSION_CHECK_MS = 30_000;
/** najkrótszy odstęp między przeskanowaniami biblioteki na życzenie */
export const RESCAN_MIN_MS = 15_000;
/** przy decyzji sprawdzamy świeżej: swipe nie może udawać udanego, gdy sesja już wygasła */
const DECISION_CHECK_MS = 2_000;
const ASSET_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function toCardShape({ id, type, fileName, takenAt, city, country, ratio, isFavorite }: Required<Entry>): Card {
  return { id, type, fileName, takenAt, city, country, ratio, isFavorite };
}

/** Karta z GET /assets/:id, dla zasobów, których nie ma już w indeksie (np. w koszu). */
function cardFromInfo(a: AssetInfo): Card {
  const exif = a.exifInfo;
  let ratio = a.width && a.height ? a.width / a.height : 0;
  if (!ratio && exif?.exifImageWidth && exif.exifImageHeight) {
    ratio = exif.exifImageWidth / exif.exifImageHeight;
    // orientacje 5-8 to obrót o 90°: wymiary z EXIF są zamienione
    if (['5', '6', '7', '8'].includes(exif.orientation ?? '')) ratio = 1 / ratio;
  }
  return {
    id: a.id,
    type: a.type === 'VIDEO' ? 'video' : 'image',
    fileName: a.originalFileName,
    takenAt: a.localDateTime ?? a.fileCreatedAt ?? '',
    city: exif?.city ?? null,
    country: exif?.country ?? null,
    ratio: ratio || 1,
    isFavorite: a.isFavorite === true,
  };
}

/** Losuje `n` elementów bez powtórzeń i usuwa je z puli (częściowy Fisher–Yates). */
function take<T>(pool: T[], n: number): T[] {
  const out: T[] = [];
  while (out.length < n && pool.length) {
    const i = Math.floor(Math.random() * pool.length);
    out.push(pool[i]);
    pool[i] = pool[pool.length - 1];
    pool.pop();
  }
  return out;
}

export function createDeckService({ immich, decisions, now = Date.now }: {
  immich: ImmichClient; accounts: AccountService; decisions: DecisionService; now?: () => number;
}): DeckService {
  const library = new Library(immich, TTL_MS, now);
  const checked = new Map<string, number>(); // token -> kiedy Immich ostatnio go przyjął
  const gone = new Map<string, number>(); // użytkownik + zasób -> kiedy stwierdziliśmy brak

  /** Indeks z pamięci nie dotyka Immich, więc wygasłą sesję trzeba wykryć osobno. */
  async function indexWithLiveSession(account: AccountSession): Promise<Index> {
    const before = library.mark();
    const index = await library.get(account);
    // indeks zbudowany właśnie teraz sam potwierdził token
    if (index.seq <= before) {
      if (now() - (checked.get(account.token) ?? -Infinity) < SESSION_CHECK_MS) return index;
      await immich.checkSession(account.token);
    }
    checked.set(account.token, now());
    return index;
  }

  /** Uzupełnia nazwę pliku i sprawdza zasób jeszcze raz; null = nie pokazywać. */
  async function toCard(account: AccountSession, index: Index, e: Entry): Promise<Card | null> {
    if (e.fileName === undefined) {
      const info = await assetInfo(immich, account.token, e.id);
      if (!info || info.ownerId !== account.immichUserId || info.isTrashed
        || (info.visibility !== undefined && info.visibility !== 'timeline')) {
        index.assets.delete(e.id);
        return null;
      }
      e.fileName = info.originalFileName;
    }
    return toCardShape(e as Required<Entry>);
  }

  function forget(immichUserId: string, assetId: string, reason: Refusal): void {
    const assets = library.peek(immichUserId)?.assets;
    const entry = assets?.get(assetId);
    if (reason === 'favorite') {
      if (entry) entry.isFavorite = true;
      return;
    }
    assets?.delete(assetId);
    if (reason === 'gone') gone.set(`${immichUserId}:${assetId}`, now());
  }

  const rescanned = new Map<string, number>();
  return {
    forget,

    indexed(immichUserId, assetId) {
      return library.peek(immichUserId)?.assets.has(assetId) === true;
    },

    async check(account, cards) {
      const decided = decisions.decidedIds(account.immichUserId);
      const found = await mapLimit(cards, DETAIL_CONCURRENCY, async ({ id, isFavorite }) => {
        // o zdecydowanych rozstrzyga kolejka decyzji (np. usunięte przez nas są w koszu)
        if (decided.has(id)) return null;
        const reason = refusalOf(await assetInfo(immich, account.token, id), account.immichUserId, isFavorite);
        if (reason) forget(account.immichUserId, id, reason);
        return reason ? { id, reason } : null;
      });
      return found.filter((x) => x !== null);
    },

    async verifySession(account) {
      if (now() - (checked.get(account.token) ?? -Infinity) < DECISION_CHECK_MS) return;
      try {
        await immich.checkSession(account.token);
      } catch (e) {
        if (e instanceof ImmichAuthError) throw e;
        return; // brak Immich nie blokuje decyzji – czekają w kolejce
      }
      checked.set(account.token, now());
    },

    async draw(account, req): Promise<DeckResponse> {
      // „Sprawdź ponownie”: czytamy bibliotekę od nowa, ale nie częściej niż co RESCAN_MIN_MS
      if (req.rescan && now() - (rescanned.get(account.immichUserId) ?? -Infinity) >= RESCAN_MIN_MS) {
        rescanned.set(account.immichUserId, now());
        library.invalidate(account.immichUserId);
      }
      const index = await indexWithLiveSession(account);
      decisions.backOnTimeline(account.immichUserId, index.assets, index.builtAt);
      const decided = decisions.decidedIds(account.immichUserId);
      const exclude = new Set(req.exclude);
      const pool: Entry[] = [];
      let remaining = 0;
      for (const e of index.assets.values()) {
        if ((!req.videos && e.type === 'video') || (!req.favorites && e.isFavorite) || decided.has(e.id)) continue;
        remaining++;
        if (!exclude.has(e.id)) pool.push(e);
      }

      const cards: Card[] = [];
      while (cards.length < req.count && pool.length) {
        const picked = take(pool, req.count - cards.length);
        for (const card of await mapLimit(picked, DETAIL_CONCURRENCY, (e) => toCard(account, index, e))) {
          if (card) cards.push(card);
          else remaining--;
        }
      }
      // reviewed liczone z decyzji, więc nie maleje, gdy usunięte znikają z indeksu
      return { cards, stats: { total: decided.size + remaining, reviewed: decided.size, remaining } };
    },

    async cards(account, assetIds) {
      const index = library.peek(account.immichUserId);
      return mapLimit(assetIds, DETAIL_CONCURRENCY, async (id) => {
        const e = index?.assets.get(id); // indeks zawiera tylko własne zasoby
        if (e?.fileName !== undefined) return toCardShape(e as Required<Entry>);
        const info = await assetInfo(immich, account.token, id);
        if (!info || info.ownerId !== account.immichUserId) return null;
        return e ? toCardShape({ ...e, fileName: info.originalFileName }) : cardFromInfo(info);
      });
    },

    async owns(account, assetId) {
      if (!ASSET_ID.test(assetId)) return false;
      // własność w Immich się nie zmienia, więc trafienie w starszym indeksie wystarcza
      if (library.peek(account.immichUserId)?.assets.has(assetId)) return true;
      const before = library.mark();
      const index = await library.get(account);
      if (index.assets.has(assetId)) return true;

      const info = await assetInfo(immich, account.token, assetId);
      if (!info || info.ownerId !== account.immichUserId) return false;
      // usunięte przez to konto: nie ma ich na osi czasu, ale muszą dać się pokazać po „Cofnij”
      if (decisions.decidedIds(account.immichUserId).has(assetId)) return true;
      // dodane po zbudowaniu indeksu: rozstrzyga tylko nowy odczyt osi czasu
      return (await library.load(account, before)).assets.has(assetId);
    },

    async dropIfGone(account, assetId) {
      const info = await assetInfo(immich, account.token, assetId);
      // brak samej miniatury (np. świeżo dodane zdjęcie) to nie brak zasobu
      if (info && info.ownerId === account.immichUserId
        && (!info.isTrashed || decisions.decidedIds(account.immichUserId).has(assetId))) return false;
      library.peek(account.immichUserId)?.assets.delete(assetId);
      gone.set(`${account.immichUserId}:${assetId}`, now());
      return true;
    },

    isGone(immichUserId, assetId) {
      return now() - (gone.get(`${immichUserId}:${assetId}`) ?? -Infinity) < TTL_MS;
    },

    invalidate(immichUserId) {
      library.invalidate(immichUserId);
    },
  };
}

export function parseDeckRequest(body: unknown): DeckRequest {
  const bad = (message: string) => new AppError('bad_request', message);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw bad('body must be an object');
  const { count, exclude, videos, favorites, rescan } = body as Record<string, unknown>;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) throw bad('count must be a positive integer');
  if (!Array.isArray(exclude) || exclude.length > MAX_EXCLUDE || !exclude.every((x) => typeof x === 'string')) {
    throw bad(`exclude must be an array of at most ${MAX_EXCLUDE} strings`);
  }
  if (typeof videos !== 'boolean' || typeof favorites !== 'boolean') throw bad('videos and favorites must be booleans');
  if (rescan !== undefined && typeof rescan !== 'boolean') throw bad('rescan must be a boolean');
  return { count: Math.min(count, MAX_COUNT), exclude: exclude as string[], videos, favorites, ...(rescan ? { rescan } : {}) };
}

function parseCheckRequest(body: unknown): CheckRequest['cards'] {
  const cards = (body as Partial<CheckRequest> | null)?.cards;
  if (!Array.isArray(cards) || cards.length > MAX_CHECK
    || !cards.every((c) => typeof c?.id === 'string' && ASSET_ID.test(c.id) && typeof c.isFavorite === 'boolean')) {
    throw new AppError('bad_request', `cards must be an array of at most ${MAX_CHECK} {id, isFavorite}`);
  }
  return cards;
}

/** POST /api/accounts/:id/deck, .../deck/check */
export const registerDeckRoutes: RouteRegistrar = (app, { accounts, deck }) => {
  app.post<{ Params: { id: string } }>('/api/accounts/:id/deck', async (req, reply) => {
    const account = accounts.resolve(req, req.params.id);
    reply.header('cache-control', 'private, no-store');
    return deck.draw(account, parseDeckRequest(req.body));
  });
  app.post<{ Params: { id: string } }>('/api/accounts/:id/deck/check', async (req, reply) => {
    const account = accounts.resolve(req, req.params.id);
    reply.header('cache-control', 'private, no-store');
    return { stale: await deck.check(account, parseCheckRequest(req.body)) } satisfies CheckResponse;
  });
};

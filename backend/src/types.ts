// Interfejsy między modułami backendu.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Database } from 'better-sqlite3';
import type { Account, Action, Card, DecisionStatus, DeckRequest, DeckResponse, UndoResponse, CheckRequest, CheckResponse, Refusal } from '../../shared/api.js';
import type { Config } from './config.js';
import type { ImmichClient } from './immich/client.js';

export type Db = Database;

/** Konto z odszyfrowanym tokenem. Nigdy nie wysyłać do klienta ani do logów. */
export interface AccountSession {
  id: string;
  immichUserId: string;
  token: string;
}

/** backend/src/accounts */
export interface AccountService {
  /** Konto tego urządzenia; 404 `not_found` dla cudzego/nieznanego, 409 `account_expired` dla wygasłego. */
  resolve(request: FastifyRequest, accountId: string): AccountSession;
  /** Dla workera kolejki: null, gdy konto usunięte lub wygasłe. */
  sessionById(accountId: string): AccountSession | null;
  markExpired(accountId: string): void;
  listFor(request: FastifyRequest): Account[];
}

/** backend/src/decisions */
export interface DecisionService {
  /** Zasoby z jakąkolwiek decyzją (kept/pending/trashed/failed) – pomijane w talii. */
  decidedIds(immichUserId: string): Set<string>;
  /**
   * Usunięte przez aplikację, które znów są na osi czasu (przywrócone w Immich): decyzja znika.
   * `builtAt` = kiedy zaczęto czytać oś czasu; starsza od usunięcia niczego nie dowodzi.
   */
  backOnTimeline(immichUserId: string, timeline: { has(assetId: string): boolean }, builtAt: number): void;
  add(account: AccountSession, assetId: string, action: Action, card?: { favoriteSeen: boolean; fileName: string }): void;
  /** Odmowy, o których użytkownik jeszcze nie wie; wywołanie uznaje je za przekazane. */
  /** przyjęte usunięcia po terminie, które jeszcze nie poszły do Immich */
  overdue(immichUserId: string): number;
  takeRefusals(immichUserId: string): { assetId: string; name: string; reason: Refusal }[];
  /** Cofa: przed terminem anuluje, po usunięciu przywraca z kosza; `queued` = przywróci worker. */
  undo(account: AccountSession, assetId: string): Promise<UndoResponse['restore']>;
  /** Stan decyzji; należne usunięcie przy wyłączonym koszu anuluje od razu. */
  status(account: AccountSession, assetId: string): Promise<DecisionStatus['state']>;
  resetKept(immichUserId: string): void;
  /** Ostatnie decyzje, które `undo` może cofnąć; najnowsza pierwsza. */
  recent(immichUserId: string, limit: number): { assetId: string; action: Action }[];
  /**
   * Usuwane konto: niewysłane usunięcia są anulowane (synchronicznie, przed pierwszym `await`),
   * cofnięte usunięcia dostają jeszcze próbę przywrócenia. `session` = null dla wygasłego konta.
   */
  dropAccount(accountId: string, session: AccountSession | null): Promise<void>;
  /** Wysyła do Immich wszystkie należne decyzje. */
  flush(): Promise<void>;
  start(): void;
  stop(): void;
}

/** backend/src/deck */
export interface DeckService {
  draw(account: AccountSession, req: DeckRequest): Promise<DeckResponse>;
  /** Czy zasób należy do własnej osi czasu konta (kontrola przed usunięciem i przed podaniem mediów). */
  owns(account: AccountSession, assetId: string): Promise<boolean>;
  /** Podgląd 404: true = zasobu naprawdę nie ma; usuwa go wtedy z indeksu. */
  dropIfGone(account: AccountSession, assetId: string): Promise<boolean>;
  /** niedawno usunięty z indeksu przez `dropIfGone` */
  isGone(immichUserId: string, assetId: string): boolean;
  /** Karty w kolejności `assetIds`; null = zasobu nie ma albo nie jest własny. */
  cards(account: AccountSession, assetIds: string[]): Promise<(Card | null)[]>;
  /** tanie, buforowane sprawdzenie sesji; rzuca ImmichAuthError, inne błędy ignoruje */
  verifySession(account: AccountSession): Promise<void>;
  invalidate(immichUserId: string): void;
  /** Zasób zmienił się w Immich: poprawia indeks (ulubiony) albo go z niego usuwa. */
  forget(immichUserId: string, assetId: string, reason: Refusal): void;
  /** czy indeks użytkownika zawiera zasób (bez pytania Immich) */
  indexed(immichUserId: string, assetId: string): boolean;
  /** Świeże sprawdzenie kart z kolejki klienta. */
  check(account: AccountSession, cards: CheckRequest['cards']): Promise<CheckResponse['stale']>;
}

export interface Services {
  config: Config;
  db: Db;
  immich: ImmichClient;
  accounts: AccountService;
  decisions: DecisionService;
  deck: DeckService;
}

export type RouteRegistrar = (app: FastifyInstance, services: Services) => void | Promise<void>;

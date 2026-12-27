// Kontrakt HTTP między backendem a frontendem.
export interface Account {
  id: string;
  name: string;
  email: string;
  status: 'ok' | 'expired';
  /** stały dla użytkownika Immich (nieodwracalny skrót id); do koloru awatara */
  userKey: string;
}

export interface Card {
  id: string;
  type: 'image' | 'video';
  fileName: string;
  takenAt: string; // ISO, czas lokalny zdjęcia
  city: string | null;
  country: string | null;
  ratio: number; // szerokość / wysokość
  isFavorite: boolean;
}

export interface DeckStats { total: number; reviewed: number; remaining: number }

/** POST /api/accounts/:id/deck */
export interface DeckRequest { count: number; exclude: string[]; videos: boolean; favorites: boolean; rescan?: boolean }
export interface DeckResponse { cards: Card[]; stats: DeckStats }

export type Action = 'keep' | 'trash';
/** GET /api/accounts/:id/decisions/overdue – usunięcia, których czas wysłania już minął, a nie poszły */
export interface OverdueResponse { count: number }
/** POST /api/accounts/:id/decisions  ->  201 DecisionResponse */
/** `favorite` = karta miała serduszko; bez tego serwer nie wyrzuci zdjęcia, które jest teraz ulubione */
export interface DecisionRequest { assetId: string; action: Action; favorite?: boolean }
export interface DecisionResponse { assetId: string; action: Action; undoMs: number }

/** POST /api/accounts  ->  201 Account */
export interface LoginRequest { email: string; password: string }

export interface Health { ok: boolean; immich: boolean; trash: boolean }

export type ErrorCode =
  | 'bad_request' | 'invalid_credentials' | 'account_expired' | 'not_found' | 'forbidden'
  | 'trash_disabled' | 'asset_changed' | 'immich_unreachable' | 'rate_limited' | 'internal';
/** dlaczego zdjęcia nie wyrzucono: zmieniło się w Immich po rozlosowaniu */
export type Refusal = 'favorite' | 'archived' | 'hidden' | 'trashed' | 'gone' | 'foreign';
export interface ApiError { error: ErrorCode; message: string; reason?: Refusal }

/** POST /api/accounts/:id/deck/check – czy karty czekające w kolejce są nadal aktualne */
export interface CheckRequest { cards: { id: string; isFavorite: boolean }[] }
export interface CheckResponse { stale: { id: string; reason: Refusal }[] }

/** GET /api/accounts/:id/history  ->  HistoryResponse (ostatnie decyzje, które można cofnąć; najnowsza pierwsza, maks. 20) */
export interface HistoryResponse {
  items: Array<{ action: Action; card: Card }>;
  /** odłożone usunięcia, których serwer odmówił, a użytkownik jeszcze o nich nie słyszał */
  refused?: Array<{ assetId: string; name: string; reason: Refusal }>;
}

/** DELETE /api/accounts/:id/decisions/:assetId  ->  200 UndoResponse; queued = przywrócenie z kosza czeka na Immich */
export interface UndoResponse { restore: 'done' | 'queued' }

/** GET /api/accounts/:id/decisions/:assetId  ->  DecisionStatus
 *  waiting = jeszcze nie wysłane (w tym: brak Immich); expired = czeka na ponowne zalogowanie;
 *  refused = zdjęcie zmieniło się w Immich, więc go nie wyrzucono (`reason`); done = wykonane; cancelled = anulowane (np. kosz wyłączony) lub brak decyzji; failed = Immich odrzucił */
export interface DecisionStatus { state: 'waiting' | 'expired' | 'done' | 'cancelled' | 'failed' | 'refused'; reason?: Refusal }

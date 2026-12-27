import type { Account, Action, DecisionResponse, DecisionStatus, DeckRequest, DeckResponse, CheckRequest, CheckResponse, ErrorCode, Refusal, Health, HistoryResponse, OverdueResponse, UndoResponse } from './types';
import { fakeApi, fakeMediaUrl } from './fake';

export class ApiFailure extends Error {
  constructor(readonly code: ErrorCode | 'network', readonly status = 0, readonly reason?: Refusal) {
    super(code);
  }
}

export interface Api {
  health(): Promise<Health>;
  accounts(): Promise<Account[]>;
  addAccount(email: string, password: string): Promise<Account>;
  removeAccount(id: string): Promise<void>;
  deck(accountId: string, req: DeckRequest): Promise<DeckResponse>;
  /** `favorite`: karta, o której zdecydowano, miała serduszko */
  decide(accountId: string, assetId: string, action: Action, favorite: boolean): Promise<DecisionResponse>;
  check(accountId: string, cards: CheckRequest['cards']): Promise<CheckResponse>;
  undo(accountId: string, assetId: string): Promise<UndoResponse>;
  status(accountId: string, assetId: string): Promise<DecisionStatus>;
  resetKept(accountId: string): Promise<void>;
  overdue(accountId: string): Promise<OverdueResponse>;
  history(accountId: string): Promise<HistoryResponse>;
}

/**
 * Bez limitu zawieszone żądanie wisi bez końca. Przekroczenie = `network`: dla zapisu to „nie wiadomo”,
 * bo serwer mógł go przyjąć (talia to potem wyjaśnia z serwerem).
 */
export const TIMEOUT_MS = {
  default: 12_000,
  decide: 15_000,
  /** logowanie, sprawdzanie kart i historia czytają Immich zasób po zasobie */
  slow: 30_000,
  /** pierwsza talia czyta całą oś czasu */
  deck: 60_000,
};

async function call<T>(method: string, url: string, body?: unknown, timeout = TIMEOUT_MS.default): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      // obejmuje też odczyt treści odpowiedzi
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new ApiFailure('network');
  }
  if (!res.ok) {
    const e = (await res.json().catch(() => null)) as { error?: ErrorCode; reason?: Refusal } | null;
    // 504 od proxy to to samo co brak odpowiedzi
    throw new ApiFailure(e?.error ?? (res.status === 504 ? 'network' : 'internal'), res.status, e?.reason);
  }
  if (res.status === 204) return undefined as T;
  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiFailure('network', res.status);
  }
}

const base = (id: string) => `/api/accounts/${encodeURIComponent(id)}`;

const httpApi: Api = {
  health: () => call('GET', '/api/health'),
  accounts: () => call('GET', '/api/accounts'),
  addAccount: (email, password) => call('POST', '/api/accounts', { email, password }, TIMEOUT_MS.slow),
  removeAccount: (id) => call('DELETE', base(id)),
  deck: (id, req) => call('POST', `${base(id)}/deck`, req, TIMEOUT_MS.deck),
  decide: (id, assetId, action, favorite) => call('POST', `${base(id)}/decisions`, { assetId, action, favorite }, TIMEOUT_MS.decide),
  check: (id, cards) => call('POST', `${base(id)}/deck/check`, { cards }, TIMEOUT_MS.slow),
  undo: (id, assetId) => call('DELETE', `${base(id)}/decisions/${encodeURIComponent(assetId)}`),
  status: (id, assetId) => call('GET', `${base(id)}/decisions/${encodeURIComponent(assetId)}`),
  resetKept: (id) => call('DELETE', `${base(id)}/decisions?action=keep`),
  history: (id) => call('GET', `${base(id)}/history`, undefined, TIMEOUT_MS.slow),
  overdue: (id) => call('GET', `${base(id)}/decisions/overdue`),
};

export const isMock = import.meta.env.VITE_MOCK === '1';
export const api: Api = isMock ? fakeApi : httpApi;

export function previewUrl(accountId: string, assetId: string): string {
  return isMock ? fakeMediaUrl(assetId, 'image') : `${base(accountId)}/assets/${encodeURIComponent(assetId)}/preview`;
}
export function videoUrl(accountId: string, assetId: string): string {
  return isMock ? fakeMediaUrl(assetId, 'video') : `${base(accountId)}/assets/${encodeURIComponent(assetId)}/video`;
}

// Czy przyjęte usunięcie naprawdę się wykonało: serwer może je później anulować albo Immich odrzucić.
// Pytamy po upływie czasu na cofnięcie, po jednym żądaniu naraz i skończoną liczbę razy.
import type { DecisionStatus, Refusal } from '../../api/types';

/** zapas po `undoMs` na wysłanie przez serwer */
export const SEND_MARGIN_MS = 1500;
/** najmniejszy odstęp między zapytaniami (seria swipe'ów nie zalewa serwera) */
export const GAP_MS = 250;
/** kolejne odstępy, gdy usunięcie jeszcze czeka; po ostatnim przestajemy pytać */
export const RETRY_MS = [5_000, 10_000, 20_000, 40_000, 60_000];
export const MAX_WATCHED = 200;

export interface OutcomeOptions {
  status(accountId: string, assetId: string): Promise<DecisionStatus>;
  onFailure(kind: 'cancelled' | 'failed', accountId: string, assetId: string, name: string): void;
  onRefused(accountId: string, assetId: string, name: string, reason: Refusal): void;
  onExpired(accountId: string): void;
}

interface Item { accountId: string; assetId: string; name: string; due: number; tries: number }

export function createOutcomeTracker(opts: OutcomeOptions) {
  const items = new Map<string, Item>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let lastRequest = -Infinity;

  const key = (accountId: string, assetId: string) => `${accountId}/${assetId}`;
  const next = () => [...items.values()].reduce<Item | undefined>((a, b) => (a && a.due <= b.due ? a : b), undefined);

  function schedule() {
    clearTimeout(timer);
    const item = next();
    if (busy || !item) return;
    timer = setTimeout(() => void check(), Math.max(0, item.due - Date.now(), lastRequest + GAP_MS - Date.now()));
  }

  async function check() {
    const item = next();
    if (!item) return;
    const id = key(item.accountId, item.assetId);
    busy = true;
    lastRequest = Date.now();
    let state: DecisionStatus['state'] | 'gone' | 'unknown';
    let reason: Refusal | undefined;
    try {
      ({ state, reason } = await opts.status(item.accountId, item.assetId));
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      state = code === 'account_expired' ? 'expired' : code === 'not_found' ? 'gone' : 'unknown';
    }
    busy = false;
    // w trakcie pytania użytkownik mógł cofnąć decyzję albo podjąć nową
    if (items.get(id) === item) {
      const wait = state === 'waiting' || state === 'unknown' ? RETRY_MS[item.tries++] : undefined;
      if (wait !== undefined) item.due = Date.now() + wait;
      else {
        items.delete(id);
        if (state === 'expired') opts.onExpired(item.accountId);
        else if (state === 'refused') opts.onRefused(item.accountId, item.assetId, item.name, reason!);
        else if (state === 'cancelled' || state === 'failed') opts.onFailure(state, item.accountId, item.assetId, item.name);
      }
    }
    schedule();
  }

  return {
    watch(accountId: string, assetId: string, undoMs: number, name = '') {
      items.set(key(accountId, assetId), { accountId, assetId, name, due: Date.now() + undoMs + SEND_MARGIN_MS, tries: 0 });
      if (items.size > MAX_WATCHED) items.delete(items.keys().next().value!);
      schedule();
    },
    forget(accountId: string, assetId: string) {
      items.delete(key(accountId, assetId));
      schedule();
    },
    /** konto usunięte z urządzenia: serwer i tak odpowiedziałby 404 */
    forgetAccount(accountId: string) {
      for (const [id, item] of items) if (item.accountId === accountId) items.delete(id);
      schedule();
    },
  };
}

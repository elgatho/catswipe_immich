// Kolejka talii: bieżące karty, decyzje w locie, historia cofania. Bez zależności od DOM.
import type {
  Action, Card, DecisionResponse, DecisionStatus, DeckRequest, DeckResponse, DeckStats, ErrorCode, HistoryResponse, UndoResponse,
  CheckRequest, CheckResponse, Refusal,
} from '../../api/types';

export type FailureCode = ErrorCode | 'network';

export interface DeckApi {
  deck(accountId: string, req: DeckRequest): Promise<DeckResponse>;
  decide(accountId: string, assetId: string, action: Action, favorite: boolean): Promise<DecisionResponse>;
  check(accountId: string, cards: CheckRequest['cards']): Promise<CheckResponse>;
  undo(accountId: string, assetId: string): Promise<UndoResponse>;
  status(accountId: string, assetId: string): Promise<DecisionStatus>;
  history(accountId: string): Promise<HistoryResponse>;
}

export type Filters = { videos: boolean; favorites: boolean };

export interface DeckState {
  /** pierwsza pozycja to karta w ręku */
  cards: Card[];
  status: 'loading' | 'ready' | 'empty' | 'error' | 'expired';
  error: FailureCode | null;
  stats: DeckStats | null;
  canUndo: boolean;
  trashBlocked: boolean;
  /** pominięte bez oznaczania jako przejrzane */
  skipped: number;
}

export type DeckEvent =
  | { type: 'decided'; card: Card; action: Action; undoMs: number }
  /** nieudana decyzja: gdzie wróciła karta; null = nigdzie (nic nie wysłano albo sam ją cofnął) */
  /** unconfirmed = serwer nie odpowiedział i nie dało się tego wyjaśnić: zdjęcie mogło trafić do kosza */
  | { type: 'decideFailed'; card: Card; action: Action; code: FailureCode; returned: 'next' | 'top' | null; unconfirmed?: boolean }
  /** restored = było już w koszu; queued = przywrócenie czeka na Immich */
  | { type: 'undone'; card: Card; action: Action; outcome: 'undone' | 'restored' | 'queued' }
  /** sent = czas na cofnięcie już minął, usunięcie mogło się wykonać */
  | { type: 'undoFailed'; card: Card; action: Action; code: FailureCode; sent: boolean }
  /** auto = karta wróciła sama (błąd), nie na życzenie użytkownika; top = leży na wierzchu */
  | { type: 'restored'; card: Card; from: Action; auto: boolean; top: boolean };

export interface ControllerOptions {
  api: DeckApi;
  accountId: string;
  filters: Filters;
  onChange: (state: DeckState) => void;
  onEvent?: (event: DeckEvent) => void;
  onAuthExpired?: () => void;
  /** serwer nie zna konta (usunięte np. w innej karcie przeglądarki) */
  onNotFound?: () => void;
  /** decyzja nie została zapisana, bo sesja wygasła (także po zniszczeniu talii) */
  onExpiredDecision?: (card: Card, action: Action) => void;
  /** błąd po zniszczeniu talii (np. po zmianie konta): nie może przepaść po cichu */
  onLost?: (event: Extract<DeckEvent, { type: 'decideFailed' | 'undoFailed' }>) => void;
  /** Immich lub serwer zawiódł – warto od razu sprawdzić stan */
  onServerTrouble?: () => void;
  onStats?: (stats: DeckStats) => void;
  /** pilnowanie, czy wysłane usunięcie naprawdę się wykonało (żyje dłużej niż talia) */
  outcomes?: { watch(assetId: string, undoMs: number, name: string): void; forget(assetId: string): void };
  /** serwer odmówił usunięcia, bo zdjęcie zmieniło się w Immich (także po zniszczeniu talii) */
  onRefused?: (assetId: string, name: string, reason: Refusal) => void;
  /** decyzja bez odpowiedzi została w końcu wyjaśniona: serwer jej nie ma (także po zniszczeniu talii) */
  onReconciled?: (card: Card) => void;
  /** serwer odmówił usunięcia, bo kosz jest wyłączony */
  onTrashDisabled?: () => void;
  now?: () => number;
}

/** przy tylu kartach w kolejce dobieramy następne (karta w ręku + 5 wstępnie ładowanych + zapas) */
export const REFILL_AT = 10;
export const BATCH = 20;
export const HISTORY_LIMIT = 100;
/** ponawianie wyjaśniania decyzji bez odpowiedzi; ostatni odstęp powtarza się */
export const RECONCILE_MS = [5_000, 10_000, 20_000, 40_000, 60_000];

interface Entry {
  card: Card; action: Action; seq: number; at: number; undoMs: number; undone?: boolean;
  /** wcześniejsza, wciąż obowiązująca decyzja o tej samej karcie (po nieudanym cofnięciu) */
  prior?: Entry;
}

const TROUBLE: FailureCode[] = ['immich_unreachable', 'network', 'internal'];

export function errorCode(err: unknown): FailureCode {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? (code as FailureCode) : 'internal';
}

export function createDeckController(opts: ControllerOptions) {
  const now = opts.now ?? Date.now;
  let filters = { ...opts.filters };
  let queue: Card[] = [];
  let history: Entry[] = [];
  /** zdecydowane w tej sesji – chroni przed powtórką ze spóźnionej odpowiedzi */
  const decided = new Set<string>();
  /** karty, o których zdecydowano w tej talii (także cofnięte) – historia z serwera ich nie dubluje */
  const touched = new Set<string>();
  /** pominięte: nie wracają do „Sprawdź ponownie”, na serwerze nic o nich nie ma */
  const skipped = new Set<string>();
  /** zniknęły z biblioteki (podgląd 404): ani w talii, ani w liczbach */
  const vanished = new Set<string>();
  let seeding: Promise<void> | null = null;
  /** decyzje i cofnięcia w locie; łańcuch na zasób trzyma kolejność POST/DELETE */
  const chains = new Map<string, Promise<unknown>>();
  /** karty w kolejce, których decyzja na serwerze nadal obowiązuje (nieudane cofnięcie) */
  const standing = new Map<string, Entry>();
  /** kolejność, w jakiej nieudane karty wracają do kolejki */
  const returned = new Map<string, number>();
  /** decyzje bez odpowiedzi: nie wiadomo, czy serwer je ma */
  const unsure = new Map<string, ReturnType<typeof setTimeout>>();
  let stats: DeckStats | null = null;
  let loading: Promise<void> | null = null;
  let loadError: FailureCode | null = null;
  let exhausted = false;
  let expired = false;
  let trashBlocked = false;
  let destroyed = false;
  let generation = 0;
  let seq = 0;
  /** rośnie przy każdej decyzji i cofnięciu */
  let changes = 0;

  function state(): DeckState {
    const status: DeckState['status'] = expired ? 'expired'
      : queue.length ? 'ready'
      : loadError ? 'error'
      : exhausted && !loading ? 'empty'
      : 'loading';
    return { cards: queue.slice(), status, error: loadError, stats, canUndo: history.length > 0, trashBlocked, skipped: skipped.size };
  }

  function emit() {
    if (!destroyed) opts.onChange(state());
  }

  function event(e: DeckEvent) {
    if (!destroyed) opts.onEvent?.(e);
  }

  function setStats(next: DeckStats) {
    stats = next;
    if (!destroyed) opts.onStats?.(next);
  }

  function shiftStats(delta: number) {
    changes++;
    if (!stats) return;
    setStats({
      total: stats.total,
      reviewed: Math.max(0, stats.reviewed + delta),
      remaining: Math.max(0, stats.remaining - delta),
    });
  }

  function expire() {
    if (expired || destroyed) return;
    expired = true;
    opts.onAuthExpired?.();
  }

  function chain<T>(id: string, task: () => Promise<T>): Promise<T> {
    const run = (chains.get(id) ?? Promise.resolve()).then(task);
    const tail: Promise<unknown> = run.catch(() => {}).then(() => {
      if (chains.get(id) === tail) chains.delete(id);
    });
    chains.set(id, tail);
    return run;
  }

  function load(): Promise<void> {
    if (loading) return loading;
    if (expired || destroyed) return Promise.resolve();
    const gen = generation;
    // serwer przyjmuje najwyżej 1000 pozycji; pominięte są ostatnie, więc to one by odpadły
    const exclude = [...new Set([...queue.map((c) => c.id), ...chains.keys(), ...vanished, ...skipped])].slice(0, 1000);
    loadError = null;
    const before = chains.size === 0 ? changes : -1;
    const again = rescan;
    const request = (async () => {
      try {
        const res = await opts.api.deck(opts.accountId, { count: BATCH, exclude, ...filters, ...(rescan ? { rescan } : {}) });
        if (gen !== generation || destroyed) return;
        rescan = false;
        // „Sprawdź ponownie”: serwer podaje zdjęcie jako niezdecydowane, np. przywrócone z kosza w Immich
        if (again && before === changes) for (const c of res.cards) {
          if (decided.has(c.id) && !chains.has(c.id)) forgetDecisions(c.id);
        }
        const have = new Set(queue.map((c) => c.id));
        const fresh = res.cards.filter((c) => {
          if (have.has(c.id) || decided.has(c.id) || skipped.has(c.id) || vanished.has(c.id)) return false;
          have.add(c.id);
          return true;
        });
        queue = [...queue, ...fresh];
        exhausted = res.cards.length < BATCH || fresh.length === 0;
        // liczby serwera są pewne tylko, gdy w trakcie nic się nie zmieniało; inaczej liczymy sami
        if (!stats || before === changes) setStats(res.stats);
        else setStats({ total: res.stats.total, reviewed: stats.reviewed, remaining: Math.max(0, res.stats.total - stats.reviewed) });
      } catch (err) {
        if (gen !== generation || destroyed) return;
        const code = errorCode(err);
        if (code === 'account_expired') expire();
        else loadError = code;
        if (code === 'not_found') opts.onNotFound?.();
        if (TROUBLE.includes(code)) opts.onServerTrouble?.();
      } finally {
        if (gen === generation) {
          loading = null;
          emit();
        }
      }
    })();
    loading = request;
    emit();
    return request;
  }

  /** Decyzje sprzed przeładowania trafiają pod te z tej talii. Nie wstrzymuje pierwszej karty. */
  async function seedHistory() {
    try {
      const { items, refused = [] } = await opts.api.history(opts.accountId);
      // serwer mówi o odmowie tylko raz, więc przekazujemy ją nawet po zniszczeniu talii
      for (const r of refused) opts.onRefused?.(r.assetId, r.name, r.reason);
      if (destroyed) return;
      const skip = new Set([...touched, ...queue.map((c) => c.id)]);
      const older: Entry[] = items
        .filter((item) => !skip.has(item.card.id))
        .reverse()
        // decyzja już jest na serwerze: cofnięcie musi wysłać DELETE (`undoMs` różne od 0)
        .map(({ card, action }) => ({ card, action, seq: 0, at: 0, undoMs: 1 }));
      if (!older.length) return;
      history = [...older, ...history].slice(-HISTORY_LIMIT);
      emit();
    } catch (err) {
      // bez historii da się przeglądać dalej
      if (errorCode(err) === 'account_expired') {
        expire();
        emit();
      }
    }
  }

  function refill() {
    // po błędzie nie dobijamy się w pętli: ponawia `retry` albo kolejny swipe
    if (!exhausted && queue.length <= REFILL_AT) void load();
  }

  /** Decyzja o karcie w ręku. `id` chroni przed decyzją o innej karcie, niż widział użytkownik. */
  function decide(action: Action, id?: string): Card | null {
    const card = queue[0];
    if (!card || expired || destroyed || (id !== undefined && card.id !== id)) return null;
    if (action === 'trash' && trashBlocked) {
      event({ type: 'decideFailed', card, action, code: 'trash_disabled', returned: null });
      return null;
    }
    const entry: Entry = { card, action, seq: ++seq, at: now(), undoMs: 0 };
    queue = queue.slice(1);
    decided.add(card.id);
    touched.add(card.id);
    returned.delete(card.id);
    opts.outcomes?.forget(card.id);
    entry.prior = standing.get(card.id);
    standing.delete(card.id);
    history = [...history.filter((e) => e !== entry.prior), entry].slice(-HISTORY_LIMIT);
    // karta z obowiązującą decyzją jest już policzona
    if (entry.prior) changes++;
    else shiftStats(1);
    void chain(card.id, async () => {
      try {
        const res = await opts.api.decide(opts.accountId, card.id, action, card.isFavorite);
        entry.undoMs = res.undoMs;
        entry.at = now();
        settled(card.id);
        if (action === 'trash' && !entry.undone) opts.outcomes?.watch(card.id, res.undoMs, card.fileName);
        event({ type: 'decided', card, action, undoMs: res.undoMs });
      } catch (err) {
        const reason = (err as { reason?: Refusal }).reason;
        if (errorCode(err) === 'asset_changed' && reason) {
          settled(card.id);
          refused(card, reason);
        } else if (errorCode(err) === 'network') await unanswered(entry);
        else fail(entry, errorCode(err));
        throw err;
      }
    }).catch(() => {});
    refill();
    emit();
    return card;
  }

  /**
   * Miejsce dla karty, która wraca sama: zawsze za kartą w ręku – zdarzenie asynchroniczne
   * nie może podmienić zdjęcia, o którym użytkownik właśnie decyduje. W kolejności swipe'ów.
   */
  function insertReturned(card: Card, order: number): number {
    let at = Math.min(1, queue.length);
    while (at < queue.length && (returned.get(queue[at].id) ?? Infinity) < order) at++;
    returned.set(card.id, order);
    queue = [...queue.slice(0, at), card, ...queue.slice(at)];
    return at;
  }

  /** `true` = serwer na pewno nie ma już tej decyzji (cofnął ją albo jej nie zapisał) */
  async function cancel(id: string): Promise<boolean> {
    try {
      await opts.api.undo(opts.accountId, id);
    } catch (err) {
      const code = errorCode(err);
      if (code === 'account_expired') expire();
      return code === 'not_found';
    }
    return true;
  }

  function settled(id: string) {
    clearTimeout(unsure.get(id));
    unsure.delete(id);
  }

  function reconcileLater(card: Card, tries: number) {
    clearTimeout(unsure.get(card.id));
    unsure.set(card.id, setTimeout(() => void chain(card.id, async () => {
      // w międzyczasie nowa decyzja mogła zostać zapisana
      if (!unsure.has(card.id)) return;
      if (await cancel(card.id)) {
        settled(card.id);
        opts.onReconciled?.(card);
      } else if (!expired) reconcileLater(card, tries + 1);
    }), RECONCILE_MS[Math.min(tries, RECONCILE_MS.length - 1)]));
  }

  /**
   * Brak odpowiedzi (np. limit czasu): serwer mógł zapisać decyzję. Cofamy ją, zanim powiemy
   * „nie zapisano” – serwer odrzuca też zapis, który wciąż u niego trwa.
   */
  async function unanswered(entry: Entry) {
    const { card } = entry;
    const risky = entry.action === 'trash' || entry.prior?.action === 'trash';
    const confirmed = await cancel(card.id);
    // po cofnięciu wcześniejsza decyzja też nie obowiązuje
    entry.prior = undefined;
    if (confirmed) settled(card.id);
    else reconcileLater(card, 0);
    fail(entry, 'network', !confirmed && risky);
  }

  function fail(entry: Entry, code: FailureCode, unconfirmed = false) {
    const { card, action } = entry;
    const flag = unconfirmed ? { unconfirmed } : {};
    if (code === 'not_found') opts.onNotFound?.();
    if (code === 'account_expired') {
      opts.onExpiredDecision?.(card, action);
      expire();
    }
    if (destroyed) {
      if (code !== 'account_expired') opts.onLost?.({ type: 'decideFailed', card, action, code, returned: null, ...flag });
      return;
    }
    if (code === 'trash_disabled') {
      trashBlocked = true;
      opts.onTrashDisabled?.();
    }
    if (TROUBLE.includes(code)) opts.onServerTrouble?.();
    let where: 'next' | 'top' | null = null;
    // użytkownik mógł już sam cofnąć tę decyzję
    if (history.includes(entry)) {
      const { prior } = entry;
      history = prior ? history.map((e) => (e === entry ? prior : e)) : history.filter((e) => e !== entry);
      if (prior) standing.set(card.id, prior);
      else {
        decided.delete(card.id);
        shiftStats(-1);
      }
      where = insertReturned(card, entry.seq) === 0 ? 'top' : 'next';
      event({ type: 'restored', card, from: action, auto: true, top: where === 'top' });
    }
    event({ type: 'decideFailed', card, action, code, returned: where, ...flag });
    emit();
  }

  /** Karta i wszystkie jej decyzje znikają z talii; `true`, jeśli była policzona jako przejrzana. */
  function forgetDecisions(id: string): boolean {
    const counted = decided.delete(id) || standing.has(id);
    standing.delete(id);
    history = history.filter((e) => e.card.id !== id);
    return counted;
  }

  /** Zdjęcie przestało się kwalifikować: karta nie wraca i nie ma czego cofać. */
  function remove(id: string, reason: Refusal | 'gone') {
    const queued = queue.some((c) => c.id === id);
    const known = queued || decided.has(id) || history.some((e) => e.card.id === id);
    const counted = forgetDecisions(id);
    queue = queue.filter((c) => c.id !== id);
    // nowe ulubione może wrócić z serduszkiem, jeśli talia je obejmuje – serwer to rozstrzygnie
    if (reason !== 'favorite') vanished.add(id);
    if (!known) return;
    changes++;
    if (stats) {
      setStats({
        total: Math.max(0, stats.total - 1),
        reviewed: Math.max(0, stats.reviewed - (counted ? 1 : 0)),
        remaining: Math.max(0, stats.remaining - (counted ? 0 : 1)),
      });
    }
    refill();
    emit();
  }

  function refused(card: Card, reason: Refusal) {
    opts.onRefused?.(card.id, card.fileName, reason);
    if (!destroyed) remove(card.id, reason);
  }

  /** Po powrocie do aplikacji: czekające karty mogły się zmienić w Immich. */
  async function verify() {
    if (expired || destroyed || !queue.length) return;
    const gen = generation;
    const cards = queue.slice(0, 50).map(({ id, isFavorite }) => ({ id, isFavorite }));
    try {
      const { stale } = await opts.api.check(opts.accountId, cards);
      if (gen !== generation || destroyed) return;
      // tylko karty nadal czekające: o zdecydowanych w międzyczasie rozstrzyga decyzja
      for (const { id, reason } of stale) if (queue.some((c) => c.id === id)) remove(id, reason);
    } catch (err) {
      // bez sprawdzenia karty zostają; przed usunięciem i tak sprawdzi je serwer
      if (errorCode(err) === 'account_expired') {
        expire();
        emit();
      }
    }
  }

  function undo(): Card | null {
    const entry = history[history.length - 1];
    if (!entry || expired || destroyed) return null;
    const { card } = entry;
    history = history.slice(0, -1);
    entry.undone = true;
    opts.outcomes?.forget(card.id);
    decided.delete(card.id);
    standing.delete(card.id);
    queue = [card, ...queue.filter((c) => c.id !== card.id)];
    shiftStats(-1);
    event({ type: 'restored', card, from: entry.action, auto: false, top: true });
    void chain(card.id, async () => {
      // decyzja mogła się nie udać – wtedy nie ma czego cofać
      if (entry.undoMs === 0) return;
      // po czasie na cofnięcie (i po przeładowaniu) tylko serwer wie, czy zdjęcie trafiło do kosza;
      // świeże cofnięcie nie pyta, żeby nie opóźniać DELETE
      let trashed = false;
      if (entry.action === 'trash' && now() - entry.at >= entry.undoMs) {
        try {
          trashed = (await opts.api.status(opts.accountId, card.id)).state === 'done';
        } catch { /* bez tej wiedzy piszemy tylko „Cofnięto” */ }
      }
      let queued = false;
      try {
        queued = (await opts.api.undo(opts.accountId, card.id)).restore === 'queued';
      } catch (err) {
        const code = errorCode(err);
        if (code !== 'not_found') {
          undoFailed(entry, code);
          return;
        }
        opts.onNotFound?.();
      }
      event({ type: 'undone', card, action: entry.action, outcome: queued ? 'queued' : trashed ? 'restored' : 'undone' });
    });
    emit();
    return card;
  }

  function undoFailed(entry: Entry, code: FailureCode) {
    if (code === 'account_expired') expire();
    // decyzja nadal obowiązuje: trzeba pilnować jej wyniku
    entry.undone = false;
    const { card, action } = entry;
    const left = entry.at + entry.undoMs - now();
    if (action === 'trash') opts.outcomes?.watch(card.id, Math.max(0, left), card.fileName);
    const failure = { type: 'undoFailed', card, action, code, sent: left <= 0 } as const;
    if (destroyed) {
      opts.onLost?.(failure);
      return;
    }
    if (TROUBLE.includes(code)) opts.onServerTrouble?.();
    // jeśli karta wciąż czeka w kolejce, decyzja na serwerze nadal obowiązuje
    const at = queue.findIndex((c) => c.id === card.id);
    if (at >= 0) {
      decided.add(card.id);
      history = [...history, entry];
      shiftStats(1);
      // karty w ręku nie zabieramy (następna wskoczyłaby pod palec); dalsze po prostu znikają
      if (at === 0) standing.set(card.id, entry);
      else queue = queue.filter((c) => c.id !== card.id);
    }
    event(failure);
    emit();
  }

  /** Przyjęte usunięcie jednak się nie wykonało: nie liczy się, a karta wraca jako następna. */
  function revert(assetId: string) {
    const entry = [...history].reverse().find((e) => e.card.id === assetId && e.action === 'trash');
    if (!entry || destroyed) return;
    history = history.filter((e) => e !== entry);
    decided.delete(assetId);
    standing.delete(assetId);
    if (!queue.some((c) => c.id === assetId)) insertReturned(entry.card, entry.seq);
    shiftStats(-1);
    emit();
  }

  function setTrashBlocked(blocked: boolean) {
    if (blocked === trashBlocked) return;
    trashBlocked = blocked;
    emit();
  }

  /** Odkłada kartę w ręku bez decyzji: nic nie idzie na serwer i nie liczy się jako przejrzane. */
  function skip(id: string) {
    const card = queue[0];
    if (!card || card.id !== id || expired || destroyed) return;
    queue = queue.slice(1);
    standing.delete(id);
    skipped.add(id);
    refill();
    emit();
  }

  /** Zasobu nie ma już w bibliotece: karta znika bez decyzji, nic nie idzie na serwer. */
  function drop(id: string) {
    if (expired || destroyed || !queue.some((c) => c.id === id)) return;
    remove(id, 'gone');
  }

  /** następne żądanie talii ma przeskanować bibliotekę od nowa */
  let rescan = false;

  function reload() {
    exhausted = false;
    loadError = null;
    void load();
  }

  return {
    state,
    start() {
      void load();
      seeding = seedHistory().finally(() => (seeding = null));
    },
    decide,
    undo,
    skip,
    drop,
    revert,
    refuse(assetId: string, reason: Refusal) {
      if (!destroyed) remove(assetId, reason);
    },
    verify,
    setTrashBlocked,
    /** `again` = „Sprawdź ponownie” na końcu talii: serwer czyta bibliotekę od nowa */
    retry(again = false) {
      rescan ||= again;
      skipped.clear();
      reload();
    },
    setFilters(next: Filters) {
      if (next.videos === filters.videos && next.favorites === filters.favorites) return;
      filters = { ...next };
      generation++;
      loading = null;
      queue = [];
      standing.clear();
      reload();
      emit();
    },
    /** czeka na wszystkie żądania w locie (testy) */
    async idle() {
      while (loading || seeding || chains.size) await Promise.all([loading, seeding, ...chains.values()]);
    },
    destroy() {
      destroyed = true;
    },
  };
}
export type DeckController = ReturnType<typeof createDeckController>;

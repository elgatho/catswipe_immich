import { api, ApiFailure } from '../../api/client';
import type { Account, DeckStats, Health } from '../../api/types';
import { shortName } from '../deck/format';
import { createOutcomeTracker } from '../deck/outcomes';
import { t } from '../../i18n/index.svelte';
import { clearToast, toast } from '../ui/toast.svelte';
import { clearAccountNotices, clearNotice, notices, showNotice } from '../ui/notice.svelte';
import { loadActive, loadFilters, loadMix, saveActive, saveFilters, saveMix, type Filters } from './prefs';
import type { Refusal } from '../../api/types';

/** co sesja potrafi zmienić w zamontowanej talii */
export interface DeckHandle {
  revert(assetId: string): void;
  refuse(assetId: string, reason: Refusal): void;
}

const OVERDUE_POLL_MS = 5_000;
const HEALTH_RETRY_MS = 10_000;
/** częściej, gdy usuwanie jest zablokowane – użytkownik czeka na włączenie kosza */
const TRASH_RETRY_MS = 5_000;

class Session {
  phase = $state<'loading' | 'ready' | 'error'>('loading');
  accounts = $state<Account[]>([]);
  private activeId = $state<string | null>(loadActive());
  filters = $state<Filters>(loadFilters());
  private mixOn = $state(loadMix());
  /** po ponownym logowaniu z paska wracamy do trybu na przemian */
  private resumeMix = false;
  /** rośnie po resecie i ponownym logowaniu – przeładowuje talię */
  generation = $state(0);
  stats = $state<DeckStats | null>(null);
  health = $state<Health | null>(null);
  /** Immich nie odpowiadał już przy starcie: zamiast talii pokazujemy ekran błędu */
  immichDownAtStart = $state(false);
  online = $state(typeof navigator === 'undefined' || navigator.onLine);

  /** usunięcia aktywnego konta, które już powinny były pójść do Immich, a czekają */
  overdue = $state(0);
  private overdueTimer: ReturnType<typeof setTimeout> | undefined;
  /** do kiedy warto pytać, choć nic jeszcze nie jest zaległe */
  private expecting = 0;

  /** przyjęto usunięcie: po czasie na cofnięcie sprawdzamy, czy naprawdę poszło */
  expectDeletion(undoMs: number): void {
    this.expecting = Math.max(this.expecting, Date.now() + undoMs + OVERDUE_POLL_MS * 2);
    if (this.overdueTimer === undefined) this.watchOverdue(undoMs);
  }

  watchOverdue(delay = 0): void {
    clearTimeout(this.overdueTimer);
    this.overdueTimer = setTimeout(() => void this.pollOverdue(), delay);
  }

  private async pollOverdue(): Promise<void> {
    this.overdueTimer = undefined;
    const ids = this.deckAccounts.map((a) => a.id);
    if (!ids.length) return;
    if (this.online) {
      try {
        const counts = await Promise.all(ids.map((id) => api.overdue(id)));
        if (ids.join() !== this.deckAccounts.map((a) => a.id).join()) return;
        this.overdue = counts.reduce((n, c) => n + c.count, 0);
      } catch {
        // zostaje ostatnia znana liczba
      }
    }
    // bez `watchOverdue`, gdy w trakcie pytania ktoś już zaplanował następne
    if (this.overdueTimer === undefined && (this.overdue > 0 || Date.now() < this.expecting)) this.watchOverdue(OVERDUE_POLL_MS);
  }

  /** zdjęcia, o których decyzji nie zapisano, bo sesja wygasła (per konto) */
  unsaved = $state<Record<string, string[]>>({});

  active = $derived(this.accounts.find((a) => a.id === this.activeId) ?? this.accounts[0] ?? null);

  private ready = $derived(this.accounts.filter((a) => a.status !== 'expired'));
  /** zdjęcia kilku kont na przemian */
  mixed = $derived(this.mixOn && this.ready.length >= 2);
  /** konta, z których pochodzi talia */
  deckAccounts = $derived(this.mixed ? this.ready : this.active ? [this.active] : []);

  /** wybór jednego konta w menu */
  pick(id: string): void {
    this.resumeMix = false;
    if (this.mixed) this.resetDeckState();
    this.mixOn = false;
    saveMix(false);
    this.switchTo(id);
  }

  mixAll(): void {
    this.resumeMix = false;
    if (this.mixed) return;
    this.mixOn = true;
    saveMix(true);
    if (this.mixed) this.resetDeckState();
    this.watchOverdue();
  }

  /** ekran logowania wygasłego konta; zapisany tryb na przemian zostaje */
  relogin(id: string): void {
    this.resumeMix = true;
    this.resetDeckState();
    this.mixOn = false;
    this.switchTo(id);
  }

  private resetDeckState(): void {
    this.stats = null;
    this.overdue = 0;
    clearToast();
  }

  /** żyje tu, żeby przełączenie konta czy filtrów nie gubiło pilnowanych usunięć */
  readonly outcomes = createOutcomeTracker({
    status: (accountId, assetId) => api.status(accountId, assetId),
    onFailure: (kind, accountId, assetId, name) => this.deletionFailed(kind, accountId, assetId, name),
    onRefused: (accountId, assetId, name, reason) => {
      this.deletionRefused(accountId, assetId, name, reason);
      this.decks.get(accountId)?.refuse(assetId, reason);
    },
    onExpired: (accountId) => this.expire(accountId),
  });

  private retry: ReturnType<typeof setTimeout> | undefined;
  /** zamontowane talie: cofają u siebie usunięcia, które się nie wykonały */
  private decks = new Map<string, DeckHandle>();

  registerDeck(accountId: string, deck: DeckHandle): () => void {
    this.decks.set(accountId, deck);
    return () => {
      if (this.decks.get(accountId) === deck) this.decks.delete(accountId);
    };
  }

  /** Zdjęcie nie trafiło do kosza, bo zmieniło się w Immich: komunikat mówi które i dlaczego. */
  deletionRefused(accountId: string, assetId: string, name: string, reason: Refusal): void {
    const tag = `refused-${reason}:${accountId}`;
    const count = (notices.items.find((n) => n.tag === tag)?.count ?? 0) + 1;
    showNotice({ tag, accountId, key: `deck.refused.${reason}${count > 1 ? 'Many' : ''}`, count, name: shortName(name) });
    clearNotice(`undo:${assetId}`);
    clearNotice(`lost:${assetId}`);
  }

  private deletionFailed(kind: 'cancelled' | 'failed', accountId: string, assetId: string, name: string): void {
    const tag = `${kind}:${accountId}`;
    const count = (notices.items.find((n) => n.tag === tag)?.count ?? 0) + 1;
    showNotice({ tag, accountId, key: `deck.toast.${kind}${count > 1 ? 'Many' : ''}`, count, name: shortName(name) });
    // „zdjęcie trafi do kosza” po nieudanym cofnięciu przestało być prawdą
    clearNotice(`undo:${assetId}`);
    // bez talii nie ma czego poprawiać: następna pobierze liczby i kartę z serwera
    this.decks.get(accountId)?.revert(assetId);
    void this.checkHealth();
  }

  /** Serwer odmówił usunięcia: blokujemy od razu i czekamy, aż kosz wróci. */
  trashDisabled(): void {
    this.health = { ok: true, ...this.health, immich: true, trash: false };
    this.scheduleHealth(TRASH_RETRY_MS);
  }

  private scheduleHealth(ms: number): void {
    clearTimeout(this.retry);
    this.retry = setTimeout(() => void this.checkHealth(), ms);
  }

  async boot(): Promise<void> {
    this.phase = 'loading';
    void this.checkHealth(true);
    try {
      this.accounts = await api.accounts();
      this.phase = 'ready';
      this.watchOverdue();
    } catch {
      this.phase = 'error';
    }
  }

  /** tylko odpowiedź na najnowsze pytanie się liczy */
  private healthRequest = 0;
  private startCheck = false;

  async checkHealth(starting = false): Promise<void> {
    clearTimeout(this.retry);
    const request = ++this.healthRequest;
    this.startCheck ||= starting;
    try {
      const health = await api.health();
      if (request !== this.healthRequest) return;
      this.health = health;
    } catch (e) {
      if (!(e instanceof ApiFailure)) throw e;
      // zablokowany albo nieosiągalny stan trzeba sprawdzić jeszcze raz
      if (this.health && !(this.health.immich && this.health.trash)) this.scheduleHealth(TRASH_RETRY_MS);
      return; // serwer aplikacji nieosiągalny – obsługuje to ładowanie kont i baner offline
    }
    if (!this.health.immich) {
      // tylko zanim pokazała się talia – potem wystarcza baner, a zdjęcie w ręku zostaje
      if (this.startCheck && !this.stats) this.immichDownAtStart = true;
      this.startCheck = false;
      this.scheduleHealth(HEALTH_RETRY_MS);
    } else {
      this.startCheck = false;
      this.immichDownAtStart = false;
      if (!this.health.trash) this.scheduleHealth(TRASH_RETRY_MS);
    }
  }

  setOnline(online: boolean): void {
    this.online = online;
    if (!online) return;
    if (this.phase === 'error') void this.boot();
    else void this.checkHealth();
  }

  switchTo(id: string): void {
    if (id !== this.active?.id) {
      this.stats = null;
      // potwierdzenia dotyczyły poprzedniego konta
      clearToast();
      this.overdue = 0;
    }
    this.activeId = id;
    saveActive(id);
    this.watchOverdue();
  }

  setFilters(filters: Filters): void {
    this.filters = filters;
    saveFilters(filters);
  }

  /**
   * `wanted` = użytkownik nadal czeka na to logowanie. Gdy zamknął formularz, spóźniona odpowiedź
   * nie może podmienić konta ani talii pod jego palcem.
   */
  async login(email: string, password: string, wanted: () => boolean = () => true): Promise<{ account: Account; switched: boolean }> {
    const account = await api.addAccount(email, password);
    const i = this.accounts.findIndex((a) => a.id === account.id);
    const wasExpired = this.accounts[i]?.status === 'expired';
    if (i >= 0) this.accounts[i] = account;
    else this.accounts.push(account);
    delete this.unsaved[account.id];
    if (this.resumeMix) {
      this.resumeMix = false;
      this.mixOn = true;
    }
    // wygasłe aktywne konto i tak nie ma talii
    const switched = wanted() || (wasExpired && this.active?.id === account.id);
    if (switched) {
      this.stats = null;
      this.generation++;
      this.switchTo(account.id);
    }
    // udane logowanie = Immich już odpowiada; bez tego ekran „nieosiągalny” wisiałby do kolejnej próby
    if (this.immichDownAtStart || this.health?.immich === false) {
      this.immichDownAtStart = false;
      void this.checkHealth();
    }
    return { account, switched };
  }

  lostDecision(accountId: string, name: string): void {
    this.unsaved[accountId] = [...(this.unsaved[accountId] ?? []), shortName(name)];
  }

  async remove(id: string): Promise<void> {
    // najpierw, żeby pytanie o status nie trafiło na już usunięte konto
    this.outcomes.forgetAccount(id);
    await api.removeAccount(id);
    clearAccountNotices(id);
    clearTimeout(this.overdueTimer);
    this.overdueTimer = undefined;
    this.overdue = 0;
    this.accounts = this.accounts.filter((a) => a.id !== id);
    this.stats = null;
    if (this.active) this.switchTo(this.active.id);
  }

  async resetKept(id: string): Promise<void> {
    await api.resetKept(id);
    this.stats = null;
    this.generation++;
  }

  expire(id: string): void {
    const account = this.accounts.find((a) => a.id === id);
    if (account) account.status = 'expired';
  }

  private rechecking: Promise<void> | null = null;

  /** Pyta serwer o konta: wygasłe sesje (nieudany podgląd) i konta usunięte np. w innej karcie (404). */
  recheck(): Promise<void> {
    this.rechecking ??= (async () => {
      try {
        // konto dodane w trakcie tego pytania nie może wyglądać na usunięte
        const known = this.accounts.map((a) => a.id);
        const list = await api.accounts();
        for (const a of list) if (a.status === 'expired') this.expire(a.id);
        const left = new Set(list.map((a) => a.id));
        this.dropRemoved(new Set(known.filter((id) => !left.has(id))));
      } catch {
        // brak połączenia: karta i tak pokazuje błąd z ponowieniem
      } finally {
        this.rechecking = null;
      }
    })();
    return this.rechecking;
  }

  /** Konta, których serwer już nie zna: znikają stąd z jasnym komunikatem. */
  private dropRemoved(ids: Set<string>): void {
    const gone = this.accounts.filter((a) => ids.has(a.id));
    if (!gone.length) return;
    const activeGone = this.active !== null && ids.has(this.active.id);
    for (const { id } of gone) {
      this.outcomes.forgetAccount(id);
      clearAccountNotices(id);
      delete this.unsaved[id];
    }
    this.accounts = this.accounts.filter((a) => !ids.has(a.id));
    if (activeGone) {
      this.stats = null;
      this.overdue = 0;
      clearToast();
      if (this.active) this.switchTo(this.active.id);
    }
    toast(t('app.accountGone', { name: gone.map((a) => a.name).join(', ') }), 6000);
  }

  setStats(ids: string[], stats: DeckStats): void {
    if (ids.join() === this.deckAccounts.map((a) => a.id).join()) this.stats = stats;
  }
}

export const session = new Session();

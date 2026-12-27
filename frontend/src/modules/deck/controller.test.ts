import { describe, expect, test, vi } from 'vitest';
import type { Action, Card, DecisionStatus, DeckRequest, HistoryResponse, CheckResponse, Refusal } from '../../api/types';
import { BATCH, RECONCILE_MS, createDeckController, type DeckEvent, type DeckState } from './controller';

const card = (i: number): Card => ({
  id: `c${i}`, type: 'image', fileName: `${i}.jpg`, takenAt: '2024-05-01T10:00:00', city: null, country: null, ratio: 1, isFavorite: false,
});

const failure = (code: string) => Object.assign(new Error(code), { code });
const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(count = 100) {
  const all = Array.from({ length: count }, (_, i) => card(i));
  const server = new Map<string, Action>();
  const log: string[] = [];
  const requests: DeckRequest[] = [];
  const api = {
    history: vi.fn(async (_a: string): Promise<HistoryResponse> => ({ items: [] })),
    deck: vi.fn(async (_a: string, req: DeckRequest) => {
      requests.push(req);
      const pool = all.filter((c) => !server.has(c.id) && !req.exclude.includes(c.id));
      return { cards: pool.slice(0, req.count), stats: { total: count, reviewed: server.size, remaining: count - server.size } };
    }),
    decide: vi.fn(async (_a: string, assetId: string, action: Action) => {
      await tick();
      server.set(assetId, action);
      log.push(`post ${assetId}`);
      return { assetId, action, undoMs: 5000 };
    }),
    undo: vi.fn(async (_a: string, assetId: string) => {
      server.delete(assetId);
      log.push(`delete ${assetId}`);
      return { restore: 'done' as 'done' | 'queued' };
    }),
    status: vi.fn(async (_a: string, _id: string): Promise<DecisionStatus> => ({ state: 'done' })),
    check: vi.fn(async (_a: string, _cards: { id: string; isFavorite: boolean }[]): Promise<CheckResponse> => ({ stale: [] })),
  };
  const onRefused = vi.fn();
  const outcomes = { watch: vi.fn(), forget: vi.fn() };
  let time = 1_000_000;
  let state!: DeckState;
  const events: DeckEvent[] = [];
  const onAuthExpired = vi.fn();
  const controller = createDeckController({
    api, accountId: 'a', filters: { videos: false, favorites: false },
    outcomes, onRefused, now: () => time, onChange: (s) => (state = s), onEvent: (e) => events.push(e), onAuthExpired,
  });
  const start = async () => {
    controller.start();
    await controller.idle();
  };
  const advance = (ms: number) => (time += ms);
  return { onRefused, outcomes, advance, controller, api, server, log, requests, events, onAuthExpired, start, state: () => state ?? controller.state(), ids: () => controller.state().cards.map((c) => c.id) };
}

describe('kolejka talii', () => {
  test('seria 30 swipe\'ów: każda decyzja raz, bez powtórek', async () => {
    const s = setup();
    await s.start();
    const seen: string[] = [];
    for (let i = 0; i < 30; i++) {
      // kolejka może chwilowo się opróżnić – czekamy tylko wtedy
      if (!s.controller.state().cards.length) await s.controller.idle();
      seen.push(s.controller.decide(i % 2 ? 'keep' : 'trash')!.id);
      if (i % 7 === 0) await tick();
    }
    await s.controller.idle();
    expect(new Set(seen).size).toBe(30);
    expect(s.api.decide).toHaveBeenCalledTimes(30);
    expect(s.server.size).toBe(30);
    expect(s.ids().filter((id) => seen.includes(id))).toEqual([]);
    expect(s.state().stats).toMatchObject({ reviewed: 30, remaining: 70 });
  });

  test('dobieranie wyklucza karty w ręku i decyzje w locie', async () => {
    const s = setup();
    await s.start();
    for (let i = 0; i < BATCH - 10; i++) s.controller.decide('keep');
    const exclude = s.requests[1].exclude;
    expect(exclude).toContain('c0');
    expect(exclude).toContain('c19');
    await s.controller.idle();
    expect(new Set(s.ids()).size).toBe(s.ids().length);
  });

  test('decyzja o innej karcie niż widoczna jest ignorowana', async () => {
    const s = setup();
    await s.start();
    expect(s.controller.decide('trash', 'c5')).toBeNull();
    expect(s.api.decide).not.toHaveBeenCalled();
  });

  test('nieudana decyzja przywraca karty w kolejności swipe\'ów', async () => {
    const s = setup();
    await s.start();
    s.api.decide.mockImplementation(async () => { await tick(); throw failure('network'); });
    s.controller.decide('trash');
    s.controller.decide('keep');
    await s.controller.idle();
    // karta w ręku zostaje, zwrócone wracają za nią w kolejności swipe'ów
    expect(s.ids().slice(0, 4)).toEqual(['c2', 'c0', 'c1', 'c3']);
    expect(s.state().canUndo).toBe(false);
    expect(s.events.filter((e) => e.type === 'decideFailed')).toHaveLength(2);
    expect(s.state().stats?.reviewed).toBe(0);
  });

  test('cofnięcie czeka na zapis decyzji i przywraca kartę', async () => {
    const s = setup();
    await s.start();
    s.controller.decide('trash');
    expect(s.controller.undo()?.id).toBe('c0');
    expect(s.ids()[0]).toBe('c0');
    await s.controller.idle();
    expect(s.log).toEqual(['post c0', 'delete c0']);
    expect(s.server.size).toBe(0);
  });

  test('można cofać wiele kroków', async () => {
    const s = setup();
    await s.start();
    for (const a of ['trash', 'keep', 'trash'] as const) s.controller.decide(a);
    await s.controller.idle();
    s.controller.undo();
    s.controller.undo();
    s.controller.undo();
    await s.controller.idle();
    expect(s.ids().slice(0, 4)).toEqual(['c0', 'c1', 'c2', 'c3']);
    expect(s.server.size).toBe(0);
    expect(s.controller.undo()).toBeNull();
  });

  test('cofnięcie nieudanej decyzji nie wysyła DELETE i nie dubluje karty', async () => {
    const s = setup();
    await s.start();
    s.api.decide.mockImplementation(async () => { await tick(); throw failure('network'); });
    s.controller.decide('trash');
    s.controller.undo();
    await s.controller.idle();
    // jeden DELETE: wyjaśnienie braku odpowiedzi; samo „Cofnij” nic nie wysyła
    expect(s.api.undo).toHaveBeenCalledTimes(1);
    expect(s.ids().filter((id) => id === 'c0')).toHaveLength(1);
  });

  test('nieudane cofnięcie: karta w ręku zostaje, decyzja dalej obowiązuje, można ponowić', async () => {
    const s = setup();
    await s.start();
    s.controller.decide('trash');
    await s.controller.idle();
    s.api.undo.mockRejectedValueOnce(failure('immich_unreachable'));
    s.controller.undo();
    await s.controller.idle();
    expect(s.ids()[0]).toBe('c0');
    expect(s.state().canUndo).toBe(true);
    expect(s.events.at(-1)).toMatchObject({ type: 'undoFailed', code: 'immich_unreachable' });
    expect(s.controller.undo()?.id).toBe('c0');
    await s.controller.idle();
    expect(s.log.at(-1)).toBe('delete c0');
  });

  test('trash_disabled blokuje dalsze usuwanie, zostawianie działa', async () => {
    const s = setup();
    await s.start();
    s.api.decide.mockRejectedValueOnce(failure('trash_disabled'));
    s.controller.decide('trash');
    await s.controller.idle();
    expect(s.controller.decide('trash')).toBeNull();
    expect(s.api.decide).toHaveBeenCalledTimes(1);
    expect(s.controller.decide('keep')?.id).toBe('c1');
    // odrzucone zdjęcie czeka jako następne
    expect(s.ids()[0]).toBe('c0');
  });

  test('wygasła sesja zgłaszana raz i blokuje decyzje', async () => {
    const s = setup();
    await s.start();
    s.api.decide.mockImplementation(async () => { await tick(); throw failure('account_expired'); });
    s.controller.decide('keep');
    s.controller.decide('keep');
    await s.controller.idle();
    expect(s.onAuthExpired).toHaveBeenCalledTimes(1);
    expect(s.state().status).toBe('expired');
    expect(s.controller.decide('keep')).toBeNull();
  });

  test('błąd pobrania, ponowienie, koniec zdjęć', async () => {
    const s = setup(2);
    s.api.deck.mockRejectedValueOnce(failure('rate_limited'));
    await s.start();
    expect(s.state()).toMatchObject({ status: 'error', error: 'rate_limited' });
    s.controller.retry();
    await s.controller.idle();
    expect(s.state().status).toBe('ready');
    s.controller.decide('keep');
    s.controller.decide('keep');
    await s.controller.idle();
    expect(s.state().status).toBe('empty');
    expect(s.state().canUndo).toBe(true);
  });

  test('zmiana filtrów odrzuca spóźnioną odpowiedź', async () => {
    const s = setup();
    s.controller.start();
    s.controller.setFilters({ videos: true, favorites: false });
    await s.controller.idle();
    await tick();
    expect(s.requests.at(-1)?.videos).toBe(true);
    expect(new Set(s.ids()).size).toBe(s.ids().length);
    expect(s.ids()).toHaveLength(BATCH);
  });

  const past = (i: number, action: Action = 'trash') => ({ action, card: card(i) });

  test('historia z serwera pozwala cofać po przeładowaniu, od najnowszej', async () => {
    const s = setup();
    s.server.set('c90', 'keep').set('c91', 'trash');
    s.api.history.mockResolvedValue({ items: [past(91), past(90, 'keep')] });
    await s.start();
    expect(s.state().canUndo).toBe(true);
    expect(s.controller.undo()?.id).toBe('c91');
    expect(s.controller.undo()?.id).toBe('c90');
    await s.controller.idle();
    // różne zdjęcia: kolejność DELETE między nimi nie ma znaczenia
    expect([...s.log].sort()).toEqual(['delete c90', 'delete c91']);
    expect(s.state().canUndo).toBe(false);
  });

  test('wolna historia nie wstrzymuje kart i ląduje pod nowszymi decyzjami, bez dubli', async () => {
    const s = setup();
    let answer!: (value: HistoryResponse) => void;
    s.api.history.mockReturnValue(new Promise((r) => (answer = r)));
    s.controller.start();
    await tick();
    expect(s.state().status).toBe('ready');
    s.controller.decide('trash'); // c0
    answer({ items: [past(0), past(90)] });
    await s.controller.idle();
    expect(s.controller.undo()?.id).toBe('c0');
    expect(s.controller.undo()?.id).toBe('c90');
    expect(s.controller.undo()).toBeNull();
    await s.controller.idle();
    expect(s.ids().filter((id) => id === 'c0')).toHaveLength(1);
  });

  test('błąd historii nie psuje talii; wygasła sesja jest zgłaszana', async () => {
    const s = setup();
    s.api.history.mockRejectedValueOnce(failure('network'));
    await s.start();
    expect(s.state()).toMatchObject({ status: 'ready', canUndo: false });

    const e = setup();
    e.api.history.mockRejectedValueOnce(failure('account_expired'));
    await e.start();
    expect(e.onAuthExpired).toHaveBeenCalledTimes(1);
    expect(e.state().status).toBe('expired');
  });

  test('account_expired z pobrania talii zgłasza się od razu', async () => {
    const s = setup();
    s.api.deck.mockRejectedValueOnce(failure('account_expired'));
    await s.start();
    expect(s.onAuthExpired).toHaveBeenCalledTimes(1);
    expect(s.state().status).toBe('expired');
  });

  const undone = (events: DeckEvent[]) => events.flatMap((e) => (e.type === 'undone' ? [e.outcome] : []));

  test('komunikat cofnięcia: świeże nie pyta o status, przywrócenie z kosza i zakolejkowane są odróżnione', async () => {
    const s = setup();
    await s.start();
    s.controller.decide('trash');
    await s.controller.idle();
    s.controller.undo();
    await s.controller.idle();
    expect(s.api.status).not.toHaveBeenCalled();

    s.controller.decide('trash');
    await s.controller.idle();
    s.advance(6000);
    s.controller.undo();
    await s.controller.idle();

    s.controller.decide('trash');
    await s.controller.idle();
    s.advance(6000);
    s.api.undo.mockResolvedValueOnce({ restore: 'queued' });
    s.controller.undo();
    await s.controller.idle();
    expect(undone(s.events)).toEqual(['undone', 'restored', 'queued']);
  });

  test('po przeładowaniu cofnięcie niewysłanego usunięcia to nie „przywrócono z kosza”', async () => {
    const s = setup();
    s.api.history.mockResolvedValue({ items: [past(91), past(90)] });
    s.api.status.mockResolvedValueOnce({ state: 'waiting' });
    await s.start();
    s.controller.undo();
    await s.controller.idle();
    s.controller.undo();
    await s.controller.idle();
    expect(undone(s.events)).toEqual(['undone', 'restored']);
  });

  test('pilnowane są tylko usunięcia, których użytkownik nie cofnął', async () => {
    const s = setup();
    await s.start();
    s.controller.decide('keep');
    s.controller.decide('trash'); // c1
    await s.controller.idle();
    expect(s.outcomes.watch.mock.calls).toEqual([['c1', 5000, '1.jpg']]);
    s.controller.undo();
    expect(s.outcomes.forget).toHaveBeenLastCalledWith('c1');
    s.controller.decide('trash'); // c1 i od razu cofnięte, zanim POST odpowie
    s.controller.undo();
    await s.controller.idle();
    expect(s.outcomes.watch).toHaveBeenCalledTimes(1);
  });

  test('niewykonane usunięcie: licznik w dół, karta wraca jako następna', async () => {
    const s = setup();
    await s.start();
    s.controller.decide('trash'); // c0
    await s.controller.idle();
    s.controller.revert('c0');
    expect(s.ids().slice(0, 3)).toEqual(['c1', 'c0', 'c2']);
    expect(s.state().stats).toMatchObject({ reviewed: 0, remaining: 100 });
    expect(s.state().canUndo).toBe(false);
    // drugi raz i dla cudzego identyfikatora nic się nie dzieje
    s.controller.revert('c0');
    s.controller.revert('c5');
    expect(s.state().stats).toMatchObject({ reviewed: 0 });
  });

  test('blokadę kosza można zdjąć bez przeładowania', async () => {
    const s = setup();
    await s.start();
    s.controller.setTrashBlocked(true);
    expect(s.controller.decide('trash')).toBeNull();
    s.controller.setTrashBlocked(false);
    expect(s.state().trashBlocked).toBe(false);
    expect(s.controller.decide('trash')?.id).toBe('c0');
    await s.controller.idle();
  });

  test('nieudane cofnięcie: mówi, czy czas minął, pilnuje dalej i pozwala ponowić', async () => {
    const s = setup();
    await s.start();
    s.controller.decide('trash');
    await s.controller.idle();
    s.advance(1000);
    s.api.undo.mockRejectedValueOnce(failure('network'));
    s.controller.undo();
    await s.controller.idle();
    expect(s.events.at(-1)).toMatchObject({ type: 'undoFailed', action: 'trash', code: 'network', sent: false });
    expect(s.outcomes.watch).toHaveBeenLastCalledWith('c0', 4000, '0.jpg');
    expect(s.controller.undo()?.id).toBe('c0');
    await s.controller.idle();
    expect(s.log.at(-1)).toBe('delete c0');
  });

  test('pominięcie nic nie zapisuje, nie liczy się i wraca dopiero po „Sprawdź ponownie”', async () => {
    const s = setup(2);
    await s.start();
    s.controller.skip('c5'); // nie ta karta
    s.controller.skip('c0');
    s.controller.decide('keep');
    await s.controller.idle();
    expect(s.state()).toMatchObject({ status: 'empty', skipped: 1, stats: { reviewed: 1 } });
    expect(s.api.decide).toHaveBeenCalledTimes(1);
    s.controller.retry();
    await s.controller.idle();
    expect(s.ids()).toEqual(['c0']);
    expect(s.state().skipped).toBe(0);
  });

  test('spóźniony błąd „zostaw” nie podmienia karty: „do kosza” dotyczy tej, którą widać', async () => {
    const s = setup();
    await s.start();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    s.api.decide.mockImplementationOnce(async () => { await gate; throw failure('immich_unreachable'); });
    s.controller.decide('keep'); // c0 – użytkownik chce je zachować
    expect(s.ids()[0]).toBe('c1');
    release();
    await s.controller.idle();
    expect(s.ids().slice(0, 2)).toEqual(['c1', 'c0']);
    expect(s.events).toContainEqual(expect.objectContaining({ type: 'decideFailed', returned: 'next' }));
    expect(s.controller.decide('trash')?.id).toBe('c1');
  });

  test.each(['keep', 'trash'] as const)('błąd „%s” na pustej talii: karta wraca na wierzch i jest to zgłoszone', async (action) => {
    const s = setup(1);
    await s.start();
    s.api.decide.mockImplementationOnce(async () => { await tick(); throw failure('network'); });
    s.controller.decide(action);
    await s.controller.idle();
    expect(s.ids()).toEqual(['c0']);
    expect(s.events).toContainEqual(expect.objectContaining({ type: 'restored', auto: true, top: true }));
  });

  test('dobranie, spóźniona historia i cofnięte przez serwer usunięcie nie zmieniają karty w ręku', async () => {
    const s = setup();
    s.api.history.mockImplementationOnce(async () => { await tick(); await tick(); return { items: [{ card: card(99), action: 'keep' as const }] }; });
    await s.start();
    for (let i = 0; i < BATCH - 9; i++) s.controller.decide(i ? 'keep' : 'trash');
    const top = s.ids()[0];
    await s.controller.idle();
    expect(s.ids()[0]).toBe(top);
    s.controller.revert('c0');
    expect(s.ids().slice(0, 2)).toEqual([top, 'c0']);
  });

  test('błąd po zniszczeniu talii nie przepada; wygasła sesja zgłasza też, czego nie zapisano', async () => {
    const lost = vi.fn();
    const expiredDecision = vi.fn();
    for (const code of ['network', 'account_expired']) {
      const s = setup();
      const controller = createDeckController({
        api: s.api, accountId: 'a', filters: { videos: false, favorites: false },
        onChange: () => {}, onLost: lost, onExpiredDecision: expiredDecision,
      });
      controller.start();
      await controller.idle();
      s.api.decide.mockImplementationOnce(async () => { await tick(); throw failure(code); });
      controller.decide('trash');
      controller.destroy();
      await controller.idle();
    }
    expect(lost.mock.calls).toEqual([[expect.objectContaining({ type: 'decideFailed', code: 'network' })]]);
    expect(expiredDecision.mock.calls).toEqual([[expect.objectContaining({ id: 'c0' }), 'trash']]);
  });

});

describe('zniknięte zasoby i konta', () => {
  test('drop: karta znika bez decyzji, liczby maleją, nie wraca w kolejnej porcji', async () => {
    const s = setup();
    await s.start();
    s.controller.drop('c0');
    expect(s.ids()[0]).toBe('c1');
    expect(s.state().stats).toEqual({ total: 99, reviewed: 0, remaining: 99 });
    expect(s.api.decide).not.toHaveBeenCalled();
    for (let i = 0; i < 12; i++) s.controller.decide('keep');
    await s.controller.idle();
    expect(s.requests.at(-1)!.exclude).toContain('c0');
    expect(s.ids()).not.toContain('c0');
  });

  test('not_found przy decyzji zgłasza, że konta trzeba sprawdzić', async () => {
    const onNotFound = vi.fn();
    const s = setup();
    const controller = createDeckController({
      api: s.api, accountId: 'a', filters: { videos: false, favorites: false }, onChange: () => {}, onNotFound,
    });
    controller.start();
    await controller.idle();
    s.api.decide.mockRejectedValueOnce(failure('not_found'));
    controller.decide('keep');
    await controller.idle();
    expect(onNotFound).toHaveBeenCalled();
  });
});

const refusal = (reason: Refusal) => Object.assign(failure('asset_changed'), { reason });

describe('zdjęcie zmienione w Immich po rozdaniu (F1)', () => {
  test('decyzja niesie flagę ulubionego z karty', async () => {
    const s = setup();
    await s.start();
    s.controller.decide('trash');
    await s.controller.idle();
    expect(s.api.decide).toHaveBeenCalledWith('a', 'c0', 'trash', false);
  });

  test('odmowa: karta nie wraca, nie da się cofnąć, komunikat ma nazwę i powód', async () => {
    const s = setup();
    await s.start();
    s.api.decide.mockRejectedValueOnce(refusal('archived'));
    s.controller.decide('trash');
    await s.controller.idle();
    expect(s.ids()).not.toContain('c0');
    expect(s.state().canUndo).toBe(false);
    expect(s.controller.undo()).toBeNull();
    expect(s.api.undo).not.toHaveBeenCalled();
    expect(s.onRefused).toHaveBeenCalledWith('c0', '0.jpg', 'archived');
    expect(s.state().stats).toMatchObject({ total: 99, reviewed: 0 });
  });

  test('odmowa po przyjęciu (przed DELETE): karta nie wraca ani przez revert, ani przez Cofnij', async () => {
    const s = setup();
    await s.start();
    s.controller.decide('trash');
    await s.controller.idle();
    s.controller.refuse('c0', 'trashed');
    s.controller.revert('c0');
    expect(s.ids()).not.toContain('c0');
    expect(s.controller.undo()).toBeNull();
  });

  test('historia z odmowami po powrocie do aplikacji zgłasza je raz i nie daje cofnięcia', async () => {
    const s = setup();
    s.api.history.mockResolvedValue({ items: [], refused: [{ assetId: 'c0', name: '0.jpg', reason: 'trashed' }] });
    await s.start();
    expect(s.onRefused.mock.calls).toEqual([['c0', '0.jpg', 'trashed']]);
    expect(s.state().canUndo).toBe(false);
  });

  test('verify: nieaktualne karty z kolejki znikają', async () => {
    const s = setup();
    await s.start();
    s.api.check.mockResolvedValue({ stale: [{ id: 'c0', reason: 'hidden' }, { id: 'c2', reason: 'trashed' }] });
    await s.controller.verify();
    expect(s.ids().slice(0, 2)).toEqual(['c1', 'c3']);
    expect(s.state().stats?.total).toBe(98);
    expect(s.api.check.mock.calls[0][1][0]).toEqual({ id: 'c0', isFavorite: false });
  });
});

describe('ponowne sprawdzenie', () => {
  test('retry(true) prosi o nowy odczyt biblioteki tylko raz', async () => {
    const s = setup(0);
    await s.start();
    s.controller.retry(true);
    await s.controller.idle();
    expect(s.requests.at(-1)!.rescan).toBe(true);
    s.controller.retry();
    await s.controller.idle();
    expect(s.requests.at(-1)!.rescan).toBeUndefined();
  });
});

describe('decyzja bez odpowiedzi serwera', () => {
  const failed = (s: ReturnType<typeof setup>) => s.events.find((e) => e.type === 'decideFailed');

  test('serwer zdążył zapisać: decyzja jest cofana, zanim powiemy „nie zapisano”', async () => {
    const s = setup();
    await s.start();
    s.api.decide.mockImplementationOnce(async (_a, id, action) => { await tick(); s.server.set(id, action); throw failure('network'); });
    s.controller.decide('trash');
    await s.controller.idle();
    expect(s.server.size).toBe(0);
    expect(s.ids().slice(0, 2)).toEqual(['c1', 'c0']);
    expect(failed(s)).not.toHaveProperty('unconfirmed');
    expect(s.state().stats?.reviewed).toBe(0);
  });

  test('nie da się wyjaśnić: komunikat o niepewności i ponawianie do skutku', async () => {
    const reconciled = vi.fn();
    const s = setup();
    const events: DeckEvent[] = [];
    const controller = createDeckController({
      api: s.api, accountId: 'a', filters: { videos: false, favorites: false },
      onChange: () => {}, onEvent: (e) => events.push(e), onReconciled: reconciled,
    });
    controller.start();
    await controller.idle();
    vi.useFakeTimers();
    try {
      s.api.decide.mockImplementationOnce(async (_a, id, action) => { s.server.set(id, action); throw failure('network'); });
      s.api.undo.mockRejectedValueOnce(failure('network')).mockRejectedValueOnce(failure('network'));
      controller.decide('trash');
      await vi.advanceTimersByTimeAsync(0);
      expect(events.find((e) => e.type === 'decideFailed')).toMatchObject({ unconfirmed: true });
      await vi.advanceTimersByTimeAsync(RECONCILE_MS[0]);
      expect(reconciled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(RECONCILE_MS[1]);
      expect(reconciled).toHaveBeenCalledTimes(1);
      expect(s.server.size).toBe(0);
      expect(s.api.decide).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('nowa zapisana decyzja kończy ponawianie – nie zostanie cofnięta', async () => {
    const s = setup(1);
    await s.start();
    vi.useFakeTimers();
    try {
      s.api.decide.mockImplementationOnce(async () => { throw failure('network'); });
      s.api.undo.mockRejectedValueOnce(failure('network'));
      s.controller.decide('trash');
      await vi.advanceTimersByTimeAsync(0);
      s.controller.decide('trash');
      await vi.advanceTimersByTimeAsync(RECONCILE_MS[0] * 3);
      expect(s.server.get('c0')).toBe('trash');
      expect(s.api.undo).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

test('„Sprawdź ponownie” pokazuje zdjęcie, które serwer znów uważa za niezdecydowane', async () => {
  const s = setup(1);
  await s.start();
  s.controller.decide('trash');
  await s.controller.idle();
  s.server.clear(); // przywrócone w Immich
  s.controller.retry(true);
  await s.controller.idle();
  expect(s.ids()).toEqual(['c0']);
  expect(s.controller.state().canUndo).toBe(false);
});

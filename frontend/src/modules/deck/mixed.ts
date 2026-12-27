// Na przemian: każde konto ma własny kontroler talii (bez zmian), tutaj tylko przeplatamy ich karty.
// Dla jednego konta to zwykłe przekazywanie.
import type { Action, Card, DeckStats, Refusal } from '../../api/types';
import type { DeckController, DeckState, Filters } from './controller';

export function createMixedDeck(
  accountIds: string[],
  create: (accountId: string, onChange: () => void) => DeckController,
  onChange: (state: DeckState) => void,
) {
  /** zdjęcie → konto; także dla kart, które właśnie odlatują */
  const owners = new Map<string, string>();
  /** kolejność decyzji między kontami, dla „Cofnij” */
  let log: { accountId: string; assetId: string }[] = [];
  /** konto, którego karta leży na wierzchu */
  let turn = 0;
  let topId: string | undefined;

  const parts = accountIds.map((id) => ({ id, deck: create(id, () => onChange(state())) }));
  const next = (i: number) => (i + 1) % parts.length;

  function compose(states: DeckState[]): Card[] {
    // karta z wierzchu zniknęła sama (odmowa, usunięta poza aplikacją): kolej na następne konto,
    // bo to jego karta leżała pod spodem
    if (topId !== undefined && !states[turn].cards.some((c) => c.id === topId)) turn = next(turn);
    // konto bez kart (jeszcze się wczytuje albo skończyło) oddaje kolejkę
    for (let k = 0; k < parts.length && !states[turn].cards.length; k++) turn = next(turn);
    const cards: Card[] = [];
    const longest = Math.max(...states.map((s) => s.cards.length));
    for (let depth = 0; depth < longest; depth++) {
      for (let k = 0; k < parts.length; k++) {
        const i = (turn + k) % parts.length;
        const card = states[i].cards[depth];
        if (!card) continue;
        owners.set(card.id, parts[i].id);
        cards.push(card);
      }
    }
    topId = cards[0]?.id;
    return cards;
  }

  function sum(states: DeckState[]): DeckStats | null {
    // połowa liczb wprowadzałaby w błąd: czekamy na wszystkie konta, które jeszcze się wczytują
    if (states.some((s) => !s.stats && s.status === 'loading')) return null;
    const known = states.flatMap((s) => (s.stats ? [s.stats] : []));
    if (!known.length) return null;
    return known.reduce((a, b) => ({
      total: a.total + b.total, reviewed: a.reviewed + b.reviewed, remaining: a.remaining + b.remaining,
    }));
  }

  function state(): DeckState {
    const states = parts.map((p) => p.deck.state());
    const cards = compose(states);
    const has = (status: DeckState['status']) => states.some((s) => s.status === status);
    return {
      cards,
      status: cards.length ? 'ready' : has('loading') ? 'loading' : has('error') ? 'error' : has('expired') ? 'expired' : 'empty',
      error: states.find((s) => s.error)?.error ?? null,
      stats: sum(states),
      canUndo: states.some((s) => s.canUndo),
      trashBlocked: states.some((s) => s.trashBlocked),
      skipped: states.reduce((n, s) => n + s.skipped, 0),
    };
  }

  const partOf = (assetId: string) => parts.find((p) => p.id === owners.get(assetId));
  const unlog = (assetId: string) => (log = log.filter((e) => e.assetId !== assetId));

  /** ruch użytkownika na karcie z wierzchu: kolej przechodzi na następne konto */
  function move<T>(to: number, act: () => T | null): T | null {
    const previous = { turn, topId };
    turn = to;
    topId = undefined;
    const result = act();
    if (result === null) ({ turn, topId } = previous);
    onChange(state());
    return result;
  }

  return {
    accountOf: (assetId: string) => owners.get(assetId) ?? accountIds[0],
    state,
    unlog,
    start: () => parts.forEach((p) => p.deck.start()),
    decide(action: Action, id?: string): Card | null {
      const part = parts[turn];
      const card = move(next(turn), () => part.deck.decide(action, id));
      if (!card) return null;
      unlog(card.id);
      log.push({ accountId: part.id, assetId: card.id });
      // konto, któremu nie udało się wczytać zdjęć, próbuje ponownie
      for (const p of parts) if (p !== part && p.deck.state().status === 'error') p.deck.retry();
      return card;
    },
    skip(id: string) {
      const part = parts[turn];
      if (part.deck.state().cards[0]?.id !== id) return;
      move(next(turn), () => (part.deck.skip(id), true));
    },
    undo(): Card | null {
      const can = (i: number) => i >= 0 && parts[i].deck.state().canUndo;
      let index = -1;
      while (log.length && index < 0) {
        const i = parts.findIndex((p) => p.id === log[log.length - 1].accountId);
        if (can(i)) index = i;
        else log.pop();
      }
      // decyzje z poprzednich sesji nie mają wspólnej kolejności
      for (let k = 0; index < 0 && k < parts.length; k++) if (can((turn + k) % parts.length)) index = (turn + k) % parts.length;
      if (index < 0) return null;
      const card = move(index, () => parts[index].deck.undo());
      if (card) unlog(card.id);
      return card;
    },
    drop(id: string) {
      unlog(id);
      partOf(id)?.deck.drop(id);
    },
    revert(accountId: string, assetId: string) {
      unlog(assetId);
      parts.find((p) => p.id === accountId)?.deck.revert(assetId);
    },
    refuse(accountId: string, assetId: string, reason: Refusal) {
      unlog(assetId);
      parts.find((p) => p.id === accountId)?.deck.refuse(assetId, reason);
    },
    verify: () => Promise.all(parts.map((p) => p.deck.verify())),
    setTrashBlocked: (blocked: boolean) => parts.forEach((p) => p.deck.setTrashBlocked(blocked)),
    retry: (again = false) => parts.forEach((p) => p.deck.retry(again)),
    setFilters: (filters: Filters) => parts.forEach((p) => p.deck.setFilters(filters)),
    idle: () => Promise.all(parts.map((p) => p.deck.idle())),
    destroy: () => parts.forEach((p) => p.deck.destroy()),
  };
}

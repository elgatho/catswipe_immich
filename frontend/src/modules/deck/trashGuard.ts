// Kiedy wolno usunąć kartę z wierzchu: zdjęcie musiało się pojawić, a po zmianie karty
// musi minąć chwila (drugie stuknięcie nie może usunąć następnego zdjęcia).

/** karta, która sama wróciła na pustą talię: dłużej, bo mógł trwać ruch palca do „Do kosza” */
export const RETURNED_HOLD_MS = 1500;

/** obejmuje odlot poprzedniej karty (300 ms) */
export const TRASH_COOLDOWN_MS = 350;

export type TrashCheck = 'ok' | 'loading' | 'busy';

export function createTrashGuard(now: () => number = () => performance.now()) {
  const painted = new Set<string>();
  let top: string | undefined;
  let changedAt = -Infinity;
  return {
    setPainted(id: string, value: boolean) {
      if (value) painted.add(id);
      else painted.delete(id);
    },
    setTop(id: string | undefined, holdMs = 0) {
      if (id === top) return;
      top = id;
      changedAt = now() + holdMs;
    },
    painted: (id: string | undefined) => id !== undefined && painted.has(id),
    check(id: string): TrashCheck {
      if (!painted.has(id)) return 'loading';
      return id === top && now() - changedAt >= TRASH_COOLDOWN_MS ? 'ok' : 'busy';
    },
    /** za ile ms `check` karty z wierzchu da 'ok'; null = nie wiadomo (nie na wierzchu lub zdjęcia nie widać) */
    readyIn(id: string): number | null {
      if (id !== top || !painted.has(id)) return null;
      return Math.max(0, TRASH_COOLDOWN_MS - (now() - changedAt));
    },
  };
}

// Krótkie komunikaty całej aplikacji; gdzie się pokażą, decyduje `ToastHost`. Dwa miejsca, które
// się nie nadpisują: `deck` (skutek swipe'a, ma właściciela) i `app` (konta, ustawienia).
export interface Toast {
  id: number;
  tone: 'info' | 'error' | 'trash';
  text: string;
  ms: number;
  action?: { label: string; run: () => void };
  /** kto pokazał – żeby mógł zdjąć tylko swój komunikat */
  owner?: string;
}

export const toasts = $state({ app: null as Toast | null, deck: null as Toast | null });
const timers: { app?: ReturnType<typeof setTimeout>; deck?: ReturnType<typeof setTimeout> } = {};
let id = 0;

export function toast(text: string, ms = 3000, extra: Partial<Pick<Toast, 'tone' | 'action' | 'owner'>> = {}): void {
  const slot = extra.owner === undefined ? 'app' : 'deck';
  clearTimeout(timers[slot]);
  toasts[slot] = { tone: 'info', ...extra, id: ++id, text, ms };
  timers[slot] = setTimeout(() => (toasts[slot] = null), ms);
}

/** bez `owner` zdejmuje wszystko; z `owner` tylko komunikat talii tego właściciela */
export function clearToast(owner?: string): void {
  if (owner !== undefined && toasts.deck?.owner !== owner) return;
  clearTimeout(timers.deck);
  toasts.deck = null;
  if (owner !== undefined) return;
  clearTimeout(timers.app);
  toasts.app = null;
}

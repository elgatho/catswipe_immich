// Ustawienia zapamiętywane na urządzeniu (bez danych wrażliwych).
export interface Filters { videos: boolean; favorites: boolean }
type Store = Pick<Storage, 'getItem' | 'setItem'>;

const ACTIVE = 'catswipe.account';
const FILTERS = 'catswipe.filters';
const MIX = 'catswipe.mix';

function store(): Store | null {
  try { return localStorage; } catch { return null; }
}

/** Domyślnie same zdjęcia, bez filmów i ulubionych. */
export function loadFilters(s: Store | null = store()): Filters {
  try {
    const v = JSON.parse(s?.getItem(FILTERS) ?? 'null') as Partial<Filters> | null;
    return { videos: v?.videos === true, favorites: v?.favorites === true };
  } catch {
    return { videos: false, favorites: false };
  }
}

export function saveFilters(filters: Filters, s: Store | null = store()): void {
  try { s?.setItem(FILTERS, JSON.stringify(filters)); } catch { /* pamięć niedostępna */ }
}

export function loadActive(s: Store | null = store()): string | null {
  try { return s?.getItem(ACTIVE) ?? null; } catch { return null; }
}

export function saveActive(id: string, s: Store | null = store()): void {
  try { s?.setItem(ACTIVE, id); } catch { /* jw. */ }
}

/** Przy kilku kontach domyślnie zdjęcia idą na przemian. */
export function loadMix(s: Store | null = store()): boolean {
  try { return s?.getItem(MIX) !== '0'; } catch { return true; }
}

export function saveMix(on: boolean, s: Store | null = store()): void {
  try { s?.setItem(MIX, on ? '1' : '0'); } catch { /* jw. */ }
}

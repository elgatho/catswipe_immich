import { target } from './target.ts';

export interface MockAsset {
  id: string;
  ownerId: string;
  type: 'IMAGE' | 'VIDEO';
  visibility: 'timeline' | 'archive' | 'hidden';
  isFavorite: boolean;
  isTrashed: boolean;
}
export interface MockState {
  log: { method: string; path: string; userId: string | null; body: any }[];
  assets: MockAsset[];
  users: { id: string; name: string; email: string }[];
}

export const USERS = {
  anna: { name: 'Anna', email: 'anna@example.com', password: 'anna-pass' },
  jan: { name: 'Jan', email: 'jan@example.com', password: 'jan-pass' },
} as const;
export interface User { name: string; email: string; password: string }

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${target.mockUrl}/__mock/${path}`, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`mock ${path}: ${res.status}`);
  return (await res.json()) as T;
}

export const mock = {
  /** Nowy `seed` = nowi użytkownicy i zasoby, więc decyzje z poprzednich testów nie przeszkadzają. */
  reset: (assetsPerUser = 120) => call('reset', { seed: `${Date.now()}-${Math.random()}`, assetsPerUser }),
  state: () => call<MockState>('state'),
  assets: () => call<MockAsset[]>('assets'),
  config: (patch: { trashEnabled?: boolean; down?: boolean; latencyMs?: number; rejectDelete?: boolean }) => call('config', patch),
  expire: () => call('expire', {}),
  /** Trwałe usunięcie poza aplikacją (np. w interfejsie Immich). */
  remove: (ids: string[]) => call('remove', { ids }),
  /** Zmiana flag poza aplikacją (np. ulubione, archiwum, kosz w interfejsie Immich). */
  patch: (ids: string[], flags: { visibility?: MockAsset['visibility']; isFavorite?: boolean; isTrashed?: boolean }) => call('patch', { ids, ...flags }),
  async trashedIds(): Promise<string[]> {
    return (await this.state()).assets.map((a) => a.id).sort();
  },
  async trashCalls() {
    return (await this.state()).log.filter((l) => l.method === 'DELETE' && l.path.startsWith('/api/assets'));
  },
};

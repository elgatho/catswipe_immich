// Zawieszone żądanie musi się skończyć błędem `network`, a nie wisieć bez końca.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, ApiFailure, TIMEOUT_MS } from './client';

/** fetch, który nie odpowiada; kończy go tylko sygnał */
function hang() {
  const limits: number[] = [];
  const real = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => (limits.push(ms), real(5)));
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(init.signal!.reason));
  }));
  return limits;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('limity czasu', () => {
  test.each([
    ['accounts', () => api.accounts(), TIMEOUT_MS.default],
    ['decide', () => api.decide('a', 'x', 'trash', false), TIMEOUT_MS.decide],
    ['deck', () => api.deck('a', { count: 1, exclude: [], videos: false, favorites: false }), TIMEOUT_MS.deck],
  ] as const)('%s: zawieszone żądanie to błąd network', async (_name, run, limit) => {
    const limits = hang();
    await expect(run()).rejects.toEqual(new ApiFailure('network'));
    expect(limits).toEqual([limit]);
  });

  test('zawieszona treść odpowiedzi i 504 od proxy to też network', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: () => Promise.reject(new DOMException('t', 'TimeoutError')) }));
    await expect(api.accounts()).rejects.toMatchObject({ code: 'network' });
    vi.stubGlobal('fetch', async () => new Response('gateway', { status: 504 }));
    await expect(api.accounts()).rejects.toMatchObject({ code: 'network', status: 504 });
  });
});

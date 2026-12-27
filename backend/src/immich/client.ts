import { AppError } from '../errors.js';

export interface ImmichUser { userId: string; name: string; email: string; token: string }

/** Kolumnowa odpowiedź GET /timeline/bucket (tylko używane pola). */
export interface Bucket {
  id: string[];
  ownerId: string[];
  isImage: boolean[];
  isFavorite: boolean[];
  isTrashed: boolean[];
  fileCreatedAt: string[];
  localOffsetHours?: number[];
  city: (string | null)[];
  country: (string | null)[];
  ratio: number[];
}

/** Immich odrzucił token sesji. */
export class ImmichAuthError extends Error {}

/** Pola GET /assets/:id używane przez Catswipe (poza identyfikatorami mogą nie przyjść). */
export interface AssetInfo {
  id: string;
  ownerId: string;
  originalFileName: string;
  type?: 'IMAGE' | 'VIDEO' | 'AUDIO' | 'OTHER';
  visibility?: string;
  isTrashed?: boolean;
  isFavorite?: boolean;
  fileCreatedAt?: string;
  localDateTime?: string;
  width?: number | null;
  height?: number | null;
  exifInfo?: {
    city?: string | null;
    country?: string | null;
    exifImageWidth?: number | null;
    exifImageHeight?: number | null;
    orientation?: string | null;
  } | null;
}

export class ImmichClient {
  constructor(private readonly baseUrl: string, private readonly timeoutMs = 20_000) {}

  /** Surowe żądanie; `stream: true` wyłącza limit czasu po nagłówkach (wideo). */
  private async request(path: string, init: RequestInit & { token?: string; stream?: boolean } = {}): Promise<Response> {
    const { token, stream, headers, ...rest } = init;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/api${path}`, {
        ...rest,
        signal: abort.signal,
        redirect: 'follow',
        headers: {
          ...(rest.body ? { 'content-type': 'application/json' } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(headers as Record<string, string> | undefined),
        },
      });
    } catch {
      clearTimeout(timer);
      throw new AppError('immich_unreachable');
    }
    if (!stream) {
      // bufor w całości, aby limit czasu obejmował także treść
      try {
        const body = res.status === 204 ? null : await res.arrayBuffer();
        res = new Response(body, { status: res.status, headers: res.headers });
      } catch {
        throw new AppError('immich_unreachable');
      } finally {
        clearTimeout(timer);
      }
    } else clearTimeout(timer);
    if (res.status === 401 && token) {
      await res.body?.cancel().catch(() => {});
      throw new ImmichAuthError('Immich session expired');
    }
    return res;
  }

  private async json<T>(path: string, init: Parameters<ImmichClient['request']>[1] = {}): Promise<T> {
    const res = await this.request(path, init);
    if (!res.ok) throw new AppError('immich_unreachable', `Immich ${path.split('?')[0]}: HTTP ${res.status}`, res.status);
    return (await res.json()) as T;
  }

  async login(email: string, password: string): Promise<ImmichUser> {
    const res = await this.request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    if (res.status === 401 || res.status === 400) throw new AppError('invalid_credentials');
    if (!res.ok) throw new AppError('immich_unreachable', `Immich login: HTTP ${res.status}`, res.status);
    const b = (await res.json()) as { accessToken: string; userId: string; name: string | null; userEmail: string };
    return { userId: b.userId, name: b.name || b.userEmail, email: b.userEmail, token: b.accessToken };
  }

  async logout(token: string): Promise<void> {
    await this.request('/auth/logout', { method: 'POST', token });
  }

  async ping(): Promise<boolean> {
    try { return (await this.request('/server/ping')).ok; } catch { return false; }
  }

  /** Tanie sprawdzenie sesji: rzuca ImmichAuthError, gdy token wygasł. */
  async checkSession(token: string): Promise<void> {
    await this.request('/users/me', { token });
  }

  async trashEnabled(): Promise<boolean> {
    return (await this.json<{ trash: boolean }>('/server/features')).trash === true;
  }

  /** Buckety osi czasu wyłącznie zalogowanego użytkownika (bez withPartners). */
  async listBuckets(token: string): Promise<string[]> {
    const r = await this.json<{ timeBucket: string }[]>('/timeline/buckets?visibility=timeline&isTrashed=false', { token });
    return r.map((b) => b.timeBucket);
  }

  async getBucket(token: string, timeBucket: string): Promise<Bucket> {
    const q = new URLSearchParams({ timeBucket, visibility: 'timeline', isTrashed: 'false' });
    return this.json<Bucket>(`/timeline/bucket?${q}`, { token });
  }

  getAsset(token: string, id: string): Promise<AssetInfo> {
    return this.json<AssetInfo>(`/assets/${encodeURIComponent(id)}`, { token });
  }

  /** Zawsze do kosza: force jest na stałe false. */
  async trash(token: string, ids: string[]): Promise<void> {
    const res = await this.request('/assets', { method: 'DELETE', token, body: JSON.stringify({ ids, force: false }) });
    if (!res.ok) throw new AppError('immich_unreachable', `Immich delete: HTTP ${res.status}`, res.status);
  }

  async restore(token: string, ids: string[]): Promise<void> {
    const res = await this.request('/trash/restore/assets', { method: 'POST', token, body: JSON.stringify({ ids }) });
    if (!res.ok) throw new AppError('immich_unreachable', `Immich restore: HTTP ${res.status}`, res.status);
  }

  thumbnail(token: string, id: string): Promise<Response> {
    return this.request(`/assets/${encodeURIComponent(id)}/thumbnail?size=preview`, { token, stream: true });
  }

  video(token: string, id: string, range?: string): Promise<Response> {
    return this.request(`/assets/${encodeURIComponent(id)}/video/playback`, {
      token, stream: true, headers: range ? { range } : {},
    });
  }
}

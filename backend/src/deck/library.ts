// Indeks własnej osi czasu użytkownika Immich, trzymany w pamięci z TTL.
import type { ImmichClient, Bucket } from '../immich/client.js';
import type { AccountSession } from '../types.js';

/** 20 000 zdjęć to ok. 90 bucketów; przy 6 naraz i 150 ms opóźnienia pierwsza talia przekraczała 3 s */
const BUCKET_CONCURRENCY = 16;

export interface Entry {
  id: string;
  type: 'image' | 'video';
  isFavorite: boolean;
  takenAt: string;
  city: string | null;
  country: string | null;
  ratio: number;
  fileName?: string; // dociągane dopiero dla wylosowanych kart
}

export interface Index {
  assets: Map<string, Entry>;
  builtAt: number;
  seq: number;
}

export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i]);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Czas lokalny zdjęcia zapisany jako ISO (z „Z”, jak localDateTime w Immich). */
function localTime(utc: string, offsetHours: number): string {
  const t = Date.parse(/(Z|[+-]\d\d(:?\d\d)?)$/.test(utc) ? utc : `${utc}Z`);
  return Number.isNaN(t) ? utc : new Date(t + offsetHours * 3_600_000).toISOString();
}

function addBucket(assets: Map<string, Entry>, b: Bucket, ownerId: string): void {
  for (let i = 0; i < b.id.length; i++) {
    // druga linia obrony: nigdy cudze (partner) i nigdy z kosza
    if (b.ownerId[i] !== ownerId || b.isTrashed[i]) continue;
    const ratio = b.ratio[i];
    assets.set(b.id[i], {
      id: b.id[i],
      type: b.isImage[i] ? 'image' : 'video',
      isFavorite: b.isFavorite[i] === true,
      takenAt: localTime(b.fileCreatedAt[i], b.localOffsetHours?.[i] ?? 0),
      city: b.city[i] ?? null,
      country: b.country[i] ?? null,
      ratio: Number.isFinite(ratio) && ratio > 0 ? ratio : 1,
    });
  }
}

export class Library {
  private readonly cache = new Map<string, Index>(); // immichUserId -> indeks
  private readonly generation = new Map<string, number>(); // rośnie przy invalidate()
  // klucz zawiera token, aby wygasła sesja jednego konta nie obciążyła drugiego
  private readonly inflight = new Map<string, { seq: number; promise: Promise<Index> }>();
  private seq = 0;

  constructor(private readonly immich: ImmichClient, private readonly ttlMs: number, private readonly now: () => number) {}

  /** Indeks z pamięci, także przeterminowany; undefined po invalidate(). */
  peek(userId: string): Index | undefined {
    return this.cache.get(userId);
  }

  /** Świeży (w ramach TTL) indeks. */
  get(account: AccountSession): Promise<Index> {
    const hit = this.cache.get(account.immichUserId);
    if (hit && this.now() - hit.builtAt < this.ttlMs) return Promise.resolve(hit);
    return this.load(account, 0);
  }

  /** Numer bieżącej chwili do użycia z `load`. */
  mark(): number {
    return this.seq;
  }

  /** Buduje indeks; dołącza do trwającej budowy tylko, jeśli zaczęła się po `after`. */
  load(account: AccountSession, after: number): Promise<Index> {
    const key = `${account.immichUserId}\0${account.token}`;
    const running = this.inflight.get(key);
    if (running && running.seq > after) return running.promise;
    const seq = ++this.seq;
    const promise = this.build(account, seq).finally(() => {
      if (this.inflight.get(key)?.seq === seq) this.inflight.delete(key);
    });
    this.inflight.set(key, { seq, promise });
    return promise;
  }

  invalidate(userId: string): void {
    this.cache.delete(userId);
    this.generation.set(userId, (this.generation.get(userId) ?? 0) + 1);
    for (const key of this.inflight.keys()) if (key.startsWith(`${userId}\0`)) this.inflight.delete(key);
  }

  private async build({ immichUserId, token }: AccountSession, seq: number): Promise<Index> {
    const generation = this.generation.get(immichUserId) ?? 0;
    const builtAt = this.now();
    const assets = new Map<string, Entry>();
    const buckets = await this.immich.listBuckets(token);
    await mapLimit(buckets, BUCKET_CONCURRENCY, async (timeBucket) => {
      addBucket(assets, await this.immich.getBucket(token, timeBucket), immichUserId);
    });
    const previous = this.cache.get(immichUserId);
    // zachowaj pobrane już nazwy plików
    if (previous) for (const [id, e] of previous.assets) {
      const fresh = assets.get(id);
      if (fresh) fresh.fileName = e.fileName;
    }
    const index: Index = { assets, builtAt, seq };
    if ((this.generation.get(immichUserId) ?? 0) === generation && (previous?.seq ?? 0) < seq) {
      this.cache.set(immichUserId, index);
    }
    return index;
  }
}

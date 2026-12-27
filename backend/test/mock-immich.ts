// Atrapa Immich (tylko endpointy używane przez Catswipe). Start: `npm run mock`.
// Konta: anna@example.com / anna-pass, jan@example.com / jan-pass (nawzajem są partnerami).
import fs from 'node:fs';
import http from 'node:http';
import { randomUUID, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

export interface MockAsset {
  id: string;
  ownerId: string;
  type: 'IMAGE' | 'VIDEO';
  visibility: 'timeline' | 'archive' | 'hidden';
  isFavorite: boolean;
  isTrashed: boolean;
  fileCreatedAt: string;
  originalFileName: string;
  city: string | null;
  country: string | null;
  ratio: number;
}

export interface MockOptions { assetsPerUser?: number }

const PLACES: [string | null, string | null][] = [
  ['Kraków', 'Polska'], ['Zakopane', 'Polska'], ['Gdańsk', 'Polska'], ['Roma', 'Italia'], ['Split', 'Hrvatska'], [null, null],
];
const RATIOS = [1.5, 0.6667, 1.3333, 0.75, 1.7778, 0.5625, 1];

const uuid = (seed: string) => {
  const h = createHash('sha1').update(seed).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

function makeAssets(userId: string, key: string, n: number): MockAsset[] {
  return Array.from({ length: n }, (_, i) => {
    const video = i % 11 === 5;
    const [city, country] = PLACES[i % PLACES.length];
    const date = new Date(Date.UTC(2026, 10, 20) - i * (n > 1000 ? 2 : 37) * 3_600_000 * 1.7);
    return {
      id: uuid(`${key}:${i}`),
      ownerId: userId,
      type: video ? 'VIDEO' : 'IMAGE',
      visibility: i % 17 === 3 ? 'archive' : i % 23 === 7 ? 'hidden' : 'timeline',
      isFavorite: i % 9 === 4,
      isTrashed: false,
      fileCreatedAt: date.toISOString(),
      originalFileName: video ? `VID_${1000 + i}.mp4` : `IMG_${1000 + i}.jpg`,
      city, country,
      ratio: video ? 1.7778 : RATIOS[i % RATIOS.length],
    } satisfies MockAsset;
  });
}

const imageCache = new Map<string, Promise<Buffer>>();
function image(asset: MockAsset): Promise<Buffer> {
  const seed = parseInt(asset.id.slice(0, 6), 16);
  const variant = seed % 24;
  const key = `${variant}:${asset.ratio}`;
  let cached = imageCache.get(key);
  if (!cached) {
    const long = 1440;
    const w = asset.ratio >= 1 ? long : Math.round(long * asset.ratio);
    const h = asset.ratio >= 1 ? Math.round(long / asset.ratio) : long;
    const hue = (variant * 47) % 360;
    const ridge = (base: number, amp: number, k: number) =>
      `M0 ${h} L0 ${h * base} ` +
      Array.from({ length: 9 }, (_, i) => `L${(w * i) / 8} ${h * (base - amp * Math.abs(Math.sin(i * k + variant)))}`).join(' ') +
      ` L${w} ${h} Z`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
      <defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="hsl(${hue},55%,32%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360},75%,72%)"/>
      </linearGradient></defs>
      <rect width="${w}" height="${h}" fill="url(#s)"/>
      <circle cx="${w * (0.2 + (variant % 7) / 10)}" cy="${h * 0.3}" r="${Math.min(w, h) * 0.09}" fill="hsl(45,95%,78%)"/>
      <path d="${ridge(0.72, 0.22, 1.7)}" fill="hsl(${(hue + 190) % 360},30%,34%)"/>
      <path d="${ridge(0.86, 0.16, 2.3)}" fill="hsl(${(hue + 210) % 360},35%,20%)"/>
    </svg>`;
    cached = sharp(Buffer.from(svg)).jpeg({ quality: 82 }).toBuffer();
    imageCache.set(key, cached);
  }
  return cached;
}

export function createMockImmich(options: MockOptions = {}) {
  const perUser = options.assetsPerUser ?? 120;
  const users = [
    { id: uuid('anna'), name: 'Anna', email: 'anna@example.com', password: 'anna-pass' },
    { id: uuid('jan'), name: 'Jan', email: 'jan@example.com', password: 'jan-pass' },
  ];
  let assets = new Map<string, MockAsset>();
  let count = perUser;
  const tokens = new Map<string, string>(); // token -> userId
  const state = { trashEnabled: true, down: false, latencyMs: 0, rejectDelete: false };
  /** dziennik zapisów do asercji w testach */
  let log: { method: string; path: string; userId: string | null; body: unknown }[] = [];

  /** `seed` zmienia identyfikatory użytkowników i zasobów (czysty start dla testów E2E). */
  const reset = ({ seed = '', assetsPerUser = perUser }: { seed?: string; assetsPerUser?: number } = {}) => {
    count = assetsPerUser;
    for (const u of users) u.id = uuid(`${u.name.toLowerCase()}${seed}`);
    assets = new Map(users.flatMap((u) => makeAssets(u.id, u.email + seed, count)).map((a) => [a.id, a]));
    tokens.clear();
    log = [];
    Object.assign(state, { trashEnabled: true, down: false, latencyMs: 0, rejectDelete: false });
  };
  reset();

  const videoFile = new URL('./fixtures/clip.webm', import.meta.url);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://mock');
    const send = (code: number, body?: unknown) => {
      if (body === undefined) return void res.writeHead(code).end();
      res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    };
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
    const path = url.pathname;

    // sterowanie atrapą (testy E2E)
    if (path === '/__mock/state') {
      return send(200, { ...state, log, assets: [...assets.values()].filter((a) => a.isTrashed), users: users.map(({ password, ...u }) => u) });
    }
    if (path === '/__mock/reset') { reset(body); return send(200, {}); }
    if (path === '/__mock/assets') return send(200, [...assets.values()]);
    if (path === '/__mock/config') { Object.assign(state, body); return send(200, state); }
    // usunięcie poza aplikacją (na stałe)
    if (path === '/__mock/remove') { for (const id of body.ids) assets.delete(id); return send(200, {}); }
    // zmiana stanu poza aplikacją: ulubione, archiwum, ukrycie, kosz
    if (path === '/__mock/patch') {
      const { ids, visibility, isFavorite, isTrashed } = body;
      const patch = Object.fromEntries(Object.entries({ visibility, isFavorite, isTrashed }).filter(([, v]) => v !== undefined));
      for (const id of ids as string[]) Object.assign(assets.get(id) ?? {}, patch);
      return send(200, {});
    }
    if (path === '/__mock/expire') { tokens.clear(); return send(200, {}); }

    if (state.down) return void req.socket.destroy();
    if (state.latencyMs) await new Promise((r) => setTimeout(r, state.latencyMs));

    const token = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
    const userId = tokens.get(token) ?? null;
    if (req.method !== 'GET' && path !== '/api/auth/login') log.push({ method: req.method!, path: path + url.search, userId, body });

    if (path === '/api/server/ping') return send(200, { res: 'pong' });
    if (path === '/api/server/features') return send(200, { trash: state.trashEnabled, passwordLogin: true });
    if (path === '/api/auth/login') {
      const u = users.find((x) => x.email === body?.email && x.password === body?.password);
      if (!u) return send(401, { message: 'Incorrect email or password' });
      const t = randomUUID();
      tokens.set(t, u.id);
      return send(201, { accessToken: t, userId: u.id, name: u.name, userEmail: u.email });
    }
    if (!userId) return send(401, { message: 'Invalid user token' });
    if (path === '/api/auth/logout') { tokens.delete(token); return send(200, { successful: true }); }
    if (path === '/api/users/me') return send(200, { id: userId });

    const partnerIds = users.filter((u) => u.id !== userId).map((u) => u.id);
    const visible = () => {
      const withPartners = url.searchParams.get('withPartners') === 'true';
      const visibility = url.searchParams.get('visibility');
      const trashed = url.searchParams.get('isTrashed') === 'true';
      return [...assets.values()].filter((a) =>
        (a.ownerId === userId || (withPartners && partnerIds.includes(a.ownerId))) &&
        (visibility ? a.visibility === visibility : a.visibility !== 'hidden') &&
        a.isTrashed === trashed);
    };
    const bucketOf = (a: MockAsset) => `${a.fileCreatedAt.slice(0, 7)}-01`;

    if (path === '/api/timeline/buckets') {
      const counts = new Map<string, number>();
      for (const a of visible()) counts.set(bucketOf(a), (counts.get(bucketOf(a)) ?? 0) + 1);
      return send(200, [...counts].map(([timeBucket, count]) => ({ timeBucket, count })));
    }
    if (path === '/api/timeline/bucket') {
      const list = visible().filter((a) => bucketOf(a) === url.searchParams.get('timeBucket'));
      return send(200, {
        id: list.map((a) => a.id),
        ownerId: list.map((a) => a.ownerId),
        isImage: list.map((a) => a.type === 'IMAGE'),
        isFavorite: list.map((a) => a.isFavorite),
        isTrashed: list.map((a) => a.isTrashed),
        fileCreatedAt: list.map((a) => a.fileCreatedAt),
        localOffsetHours: list.map(() => 1),
        city: list.map((a) => a.city),
        country: list.map((a) => a.country),
        ratio: list.map((a) => a.ratio),
      });
    }

    if (path === '/api/assets' && req.method === 'DELETE') {
      const ids: string[] = body.ids;
      // jak Immich z partnerem: cudzych zasobów nie wolno usuwać
      if (state.rejectDelete || ids.some((id) => assets.get(id)?.ownerId !== userId)) return send(400, { message: 'Not found or no asset.delete access' });
      for (const id of ids) {
        if (body.force || !state.trashEnabled) assets.delete(id);
        else assets.get(id)!.isTrashed = true;
      }
      return send(204);
    }
    if (path === '/api/trash/restore/assets') {
      for (const id of body.ids as string[]) {
        const a = assets.get(id);
        if (a?.ownerId === userId) a.isTrashed = false;
      }
      return send(200, { count: body.ids.length });
    }

    const m = path.match(/^\/api\/assets\/([^/]+)(\/thumbnail|\/video\/playback)?$/);
    const asset = m && assets.get(m[1]);
    if (asset && (asset.ownerId === userId || partnerIds.includes(asset.ownerId))) {
      if (!m[2]) {
        const { city, country, ratio, ...rest } = asset;
        const local = new Date(Date.parse(asset.fileCreatedAt) + 3_600_000).toISOString();
        return send(200, {
          ...rest, localDateTime: local, width: Math.round(ratio * 10_000), height: 10_000,
          exifInfo: { city, country },
        });
      }
      if (m[2] === '/thumbnail') {
        const jpg = await image(asset);
        return void res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': jpg.length }).end(jpg);
      }
      const data = fs.readFileSync(videoFile);
      const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
      if (range) {
        const start = range[1] ? Number(range[1]) : data.length - Number(range[2]);
        const end = range[1] && range[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1;
        return void res.writeHead(206, {
          'content-type': 'video/webm', 'accept-ranges': 'bytes',
          'content-range': `bytes ${start}-${end}/${data.length}`, 'content-length': end - start + 1,
        }).end(data.subarray(start, end + 1));
      }
      return void res.writeHead(200, { 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-length': data.length }).end(data);
    }
    send(404, { message: 'Not found' });
  });

  return {
    server,
    users,
    state,
    reset,
    get assets() { return assets; },
    get log() { return log; },
    expireAll: () => tokens.clear(),
    async listen(port = 0, host = '127.0.0.1'): Promise<string> {
      await new Promise<void>((r) => server.listen(port, host, r));
      return `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${(server.address() as { port: number }).port}`;
    },
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mock = createMockImmich({ assetsPerUser: Number(process.env.MOCK_ASSETS ?? 120) });
  const url = await mock.listen(Number(process.env.MOCK_PORT ?? 2283), process.env.MOCK_HOST ?? '127.0.0.1');
  console.log(`mock Immich: ${url}  (anna@example.com/anna-pass, jan@example.com/jan-pass)`);
}

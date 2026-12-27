import { Readable } from 'node:stream';
import type { FastifyReply } from 'fastify';
import { AppError } from '../errors.js';
import type { RouteRegistrar } from '../types.js';

const FORWARDED = ['content-type', 'content-length', 'content-range', 'accept-ranges'] as const;
const SINGLE_RANGE = /^bytes=(\d+-\d*|-\d+)$/;

/** Przekazuje strumień z Immich; żadne inne nagłówki (ciasteczka, cache) nie przechodzą. */
async function relay(reply: FastifyReply, upstream: Response) {
  const { status } = upstream;
  if (status !== 200 && status !== 206 && status !== 416) {
    await upstream.body?.cancel().catch(() => {});
    // Immich odpowiada 400 na brakujący zasób
    throw new AppError(status === 400 || status === 404 ? 'not_found' : 'immich_unreachable');
  }
  // fetch sam rozpakowuje odpowiedź, więc długość skompresowana byłaby błędna
  const encoded = upstream.headers.has('content-encoding');
  reply.code(status).header('cache-control', 'private, max-age=3600');
  for (const name of FORWARDED) {
    const value = upstream.headers.get(name);
    if (value === null || (encoded && name === 'content-length')) continue;
    if (status === 416 && name !== 'content-range' && name !== 'accept-ranges') continue;
    reply.header(name, value);
  }
  if (status === 416 || !upstream.body) {
    await upstream.body?.cancel().catch(() => {});
    return reply.send();
  }
  return reply.send(Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream));
}

/** GET /api/accounts/:id/assets/:assetId/preview oraz /video (z Range) */
export const registerMediaRoutes: RouteRegistrar = (app, { accounts, deck, immich }) => {
  type Route = { Params: { id: string; assetId: string } };
  const route = (kind: 'preview' | 'video') => {
    // bez HEAD: nie ma po co pobierać pliku z Immich, żeby go wyrzucić
    app.get<Route>(`/api/accounts/:id/assets/:assetId/${kind}`, { exposeHeadRoute: false }, async (req, reply) => {
      const account = accounts.resolve(req, req.params.id);
      const { assetId } = req.params;
      // karta pyta o status drugi raz po nieudanym <img>: ma dostać to samo 404, nie 403
      if (deck.isGone(account.immichUserId, assetId)) throw new AppError('not_found');
      if (!(await deck.owns(account, assetId))) throw new AppError('forbidden');
      if (kind === 'preview') {
        try {
          return await relay(reply, await immich.thumbnail(account.token, assetId));
        } catch (e) {
          if (!(e instanceof AppError) || e.code !== 'not_found') throw e;
          if (await deck.dropIfGone(account, assetId)) throw e;
          throw new AppError('immich_unreachable');
        }
      }
      const range = req.headers.range;
      return relay(reply, await immich.video(account.token, assetId, range && SINGLE_RANGE.test(range) ? range : undefined));
    });
  };
  route('preview');
  route('video');
};

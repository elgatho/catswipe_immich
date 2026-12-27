import type { FastifyRequest } from 'fastify';
import { AppError } from '../errors.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** Ciało musi być obiektem przesłanym jako application/json. */
export function jsonBody(request: FastifyRequest): Record<string, unknown> {
  const type = request.headers['content-type']?.split(';')[0].trim().toLowerCase();
  const body = request.body;
  if (type !== 'application/json' || typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AppError('bad_request');
  }
  return body as Record<string, unknown>;
}

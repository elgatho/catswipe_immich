import type { ErrorCode, Refusal } from '../../shared/api.js';

const STATUS: Record<ErrorCode, number> = {
  bad_request: 400, invalid_credentials: 401, account_expired: 409, not_found: 404, forbidden: 403,
  trash_disabled: 409, asset_changed: 409, immich_unreachable: 502, rate_limited: 429, internal: 500,
};

export class AppError extends Error {
  readonly statusCode: number;
  constructor(readonly code: ErrorCode, message: string = code, readonly upstreamStatus?: number, readonly reason?: Refusal) {
    super(message);
    this.statusCode = STATUS[code];
  }
}

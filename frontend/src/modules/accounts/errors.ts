import { ApiFailure } from '../../api/client';

const KNOWN = ['invalid_credentials', 'rate_limited', 'immich_unreachable', 'network', 'account_expired'];

/** Klucz tłumaczenia dla błędu API. */
export function errorKey(error: unknown): string {
  const code = error instanceof ApiFailure ? error.code : '';
  return KNOWN.includes(code) ? `app.err.${code}` : 'app.err.generic';
}

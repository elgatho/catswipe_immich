import { t } from '../../i18n/index.svelte';
import type { FailureCode } from './controller';

const KNOWN = ['network', 'immich_unreachable', 'trash_disabled', 'rate_limited', 'account_expired'];

export function errorText(code: FailureCode): string {
  return t(`deck.error.${KNOWN.includes(code) ? code : 'other'}`);
}

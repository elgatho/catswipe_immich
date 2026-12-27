import type { Account } from '../../api/types';

// jasne tła z ciemnym tekstem – kontrast AA dla każdego z nich
export const COLORS = ['#8b9cff', '#34d399', '#fbbf24', '#f9a8d4', '#67e8f9', '#fdba74', '#c4b5fd'];

/** Kolor z `userKey`; przy kolizji następny wolny. Wcześniejsze konta na liście zachowują swój. */
export function avatarColors(accounts: readonly Pick<Account, 'id' | 'userKey'>[]): Map<string, string> {
  const taken = new Set<number>();
  return new Map(accounts.map(({ id, userKey }) => {
    let i = [...userKey].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 0) % COLORS.length;
    if (taken.size < COLORS.length) while (taken.has(i)) i = (i + 1) % COLORS.length;
    taken.add(i);
    return [id, COLORS[i]];
  }));
}

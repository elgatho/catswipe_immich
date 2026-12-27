// Komunikaty, które zostają, aż użytkownik je zamknie albo sprawa się wyjaśni.
// Trzymamy klucz, nie tekst – zmiana języka działa od razu.
export interface Notice {
  /** jeden komunikat na znacznik; kolejny go zastępuje */
  tag: string;
  accountId: string;
  key: string;
  count: number;
  /** nazwa pliku, którego dotyczy */
  name?: string;
}

export const notices = $state({ items: [] as Notice[] });

export function showNotice(notice: Notice): void {
  notices.items = [...notices.items.filter((n) => n.tag !== notice.tag), notice];
}

export function clearNotice(tag: string): void {
  notices.items = notices.items.filter((n) => n.tag !== tag);
}

export function clearAccountNotices(accountId: string): void {
  notices.items = notices.items.filter((n) => n.accountId !== accountId);
}

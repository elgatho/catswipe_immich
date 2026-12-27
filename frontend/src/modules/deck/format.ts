import type { Card } from '../../api/types';

/** `takenAt` to czas lokalny zdjęcia – bierzemy samą datę, bez przeliczania stref. */
export function formatDate(takenAt: string, locale: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(takenAt);
  if (!m) return '';
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return new Intl.DateTimeFormat(locale === 'pl' ? 'pl-PL' : 'en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(date);
}

export function formatPlace(card: Pick<Card, 'city' | 'country'>): string {
  return [card.city, card.country].filter(Boolean).join(', ');
}

/** Nazwa pliku do komunikatu: początek i koniec, żeby dało się rozpoznać zdjęcie. */
export function shortName(name: string, max = 22): string {
  return name.length <= max ? name : `${name.slice(0, max - 10)}…${name.slice(-9)}`;
}

import { expect, test, vi } from 'vitest';
import { boxBlur } from './blur';
import { formatDate, formatPlace, shortName } from './format';
import { createPreloader } from './preload';

test('data bez przesunięcia strefy, po polsku i angielsku', () => {
  expect(formatDate('2026-10-12T23:59:00.000Z', 'pl')).toBe('12 października 2026');
  expect(formatDate('2026-01-01T00:10:00', 'en')).toBe('1 January 2026');
  expect(formatDate('', 'pl')).toBe('');
});

test('miejsce pomija braki', () => {
  expect(formatPlace({ city: 'Kraków', country: 'Polska' })).toBe('Kraków, Polska');
  expect(formatPlace({ city: null, country: null })).toBe('');
});

test('rozmycie uśrednia sąsiadów', () => {
  const data = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
  boxBlur(data, 3, 1, 1, 1);
  expect(data[4]).toBe(85);
});

test('wstępne ładowanie nie pobiera dwa razy i zwalnia stare', () => {
  const make = vi.fn(() => ({ decode: () => Promise.resolve() }) as unknown as HTMLImageElement);
  const p = createPreloader(make);
  p.set(['a', 'b']);
  p.set(['b', 'c']);
  expect(make).toHaveBeenCalledTimes(3);
  expect(p.size()).toBe(2);
});

test('długa nazwa pliku jest skracana w środku, z zachowaniem końcówki', () => {
  expect(shortName('IMG_1.jpg')).toBe('IMG_1.jpg');
  const short = shortName('PXL_20260101_123456789.MOTION.jpg');
  expect(short.length).toBeLessThanOrEqual(22);
  expect(short.startsWith('PXL_2026')).toBe(true);
  expect(short.endsWith('MOTION.jpg'.slice(-9))).toBe(true);
});

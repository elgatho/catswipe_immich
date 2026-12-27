import { expect, test } from 'vitest';
import { loadActive, loadFilters, saveActive, saveFilters } from './prefs';

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

test('domyślnie bez filmów i ulubionych, także przy uszkodzonym zapisie', () => {
  const off = { videos: false, favorites: false };
  expect(loadFilters(memory())).toEqual(off);
  expect(loadFilters(memory({ 'catswipe.filters': '{zepsute' }))).toEqual(off);
  expect(loadFilters(memory({ 'catswipe.filters': '{"videos":"yes"}' }))).toEqual(off);
  expect(loadFilters(null)).toEqual(off);
});

test('filtry i ostatnie konto są pamiętane', () => {
  const s = memory();
  saveFilters({ videos: true, favorites: false }, s);
  saveActive('acc-2', s);
  expect(loadFilters(s)).toEqual({ videos: true, favorites: false });
  expect(loadActive(s)).toBe('acc-2');
});

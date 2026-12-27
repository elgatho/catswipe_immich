import { expect, test } from 'vitest';
import { deck } from './deck';
import { app } from './app';

test.each([['deck', deck], ['app', app]])('słownik %s ma te same klucze w PL i EN', (_n, d) => {
  expect(Object.keys(d.pl).sort()).toEqual(Object.keys(d.en).sort());
});

test('EN używa jednej pisowni: favorite', () => {
  expect(Object.values({ ...deck.en, ...app.en }).filter((v) => /favourite/i.test(v))).toEqual([]);
});

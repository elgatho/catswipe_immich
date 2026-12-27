import { describe, expect, test } from 'vitest';
import { createTrashGuard, RETURNED_HOLD_MS, TRASH_COOLDOWN_MS } from './trashGuard';

function setup() {
  let time = 1000;
  const guard = createTrashGuard(() => time);
  return { guard, wait: (ms: number) => (time += ms) };
}

describe('blokada usuwania', () => {
  test('nie wolno usunąć zdjęcia, które się nie pojawiło (wolne lub nieudane)', () => {
    const { guard, wait } = setup();
    guard.setTop('a');
    wait(10_000);
    expect(guard.check('a')).toBe('loading');
    guard.setPainted('a', true);
    expect(guard.check('a')).toBe('ok');
    guard.setPainted('a', false); // ponowne wczytywanie albo błąd
    expect(guard.check('a')).toBe('loading');
  });

  test('drugie stuknięcie zaraz po zmianie karty jest ignorowane', () => {
    const { guard, wait } = setup();
    guard.setPainted('a', true);
    guard.setPainted('b', true);
    guard.setTop('a');
    wait(TRASH_COOLDOWN_MS);
    expect(guard.check('a')).toBe('ok');
    guard.setTop('b');
    wait(150);
    expect(guard.check('b')).toBe('busy');
    wait(TRASH_COOLDOWN_MS - 150);
    expect(guard.check('b')).toBe('ok');
  });

  test('ta sama karta na wierzchu nie odnawia blokady', () => {
    const { guard, wait } = setup();
    guard.setPainted('a', true);
    guard.setTop('a');
    wait(TRASH_COOLDOWN_MS);
    guard.setTop('a');
    expect(guard.check('a')).toBe('ok');
  });
});

test('readyIn: ile jeszcze do przyjęcia usunięcia', () => {
  const { guard, wait } = setup();
  guard.setTop('a');
  expect(guard.readyIn('a')).toBeNull();
  guard.setPainted('a', true);
  wait(100);
  expect(guard.readyIn('a')).toBe(TRASH_COOLDOWN_MS - 100);
  wait(1000);
  expect(guard.readyIn('a')).toBe(0);
  expect(guard.readyIn('b')).toBeNull();
});

test('karta, która sama wróciła na wierzch, jest dłużej chroniona', () => {
  const { guard, wait } = setup();
  guard.setPainted('a', true);
  guard.setTop('a', RETURNED_HOLD_MS);
  wait(900);
  expect(guard.check('a')).toBe('busy');
  wait(RETURNED_HOLD_MS - 900 + TRASH_COOLDOWN_MS);
  expect(guard.check('a')).toBe('ok');
});

import { expect, test } from 'vitest';
import { shiftInside } from './stamp';

const screen = { left: 0, right: 360 };

test('pieczątka w obszarze zostaje na miejscu', () => {
  expect(shiftInside(40, 200, screen)).toBe(0);
});

test('pieczątka za prawą lub lewą krawędzią wraca do środka z marginesem', () => {
  expect(shiftInside(282, 462, screen)).toBe(-110);
  expect(shiftInside(-90, 90, screen)).toBe(98);
});

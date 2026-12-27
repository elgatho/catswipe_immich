import { expect, test } from 'vitest';
import { isKeyboardNavigation } from './modality';

test('nawigacja klawiaturą włącza obwódkę, pisanie i same modyfikatory nie', () => {
  expect(isKeyboardNavigation('Tab', false)).toBe(true);
  expect(isKeyboardNavigation('Tab', true)).toBe(true);
  expect(isKeyboardNavigation('ArrowLeft', false)).toBe(true);
  expect(isKeyboardNavigation('a', true)).toBe(false);
  expect(isKeyboardNavigation('Enter', true)).toBe(false);
  expect(isKeyboardNavigation('Shift', false)).toBe(false);
});

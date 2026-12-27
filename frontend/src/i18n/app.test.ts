import { expect, test } from 'vitest';
import { app } from './app';

test('wygasła sesja: poprawne zdanie o „Cofnij”', () => {
  expect(app.pl['app.expiredPending']).toContain('Potem możesz je przywrócić przyciskiem „Cofnij”.');
  expect(app.en['app.expiredPending']).toContain('You can then restore them with “Undo”.');
});

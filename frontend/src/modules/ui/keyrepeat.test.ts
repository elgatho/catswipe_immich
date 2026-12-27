import { describe, expect, test, vi } from 'vitest';
import { blockRepeat } from './keyrepeat';

function press(key: string, repeat: boolean, tag = 'button') {
  const preventDefault = vi.fn();
  const target = { closest: (selector: string) => (selector.split(', ').includes(tag) ? {} : null) };
  blockRepeat({ key, repeat, target, preventDefault } as unknown as KeyboardEvent);
  return preventDefault.mock.calls.length > 0;
}

describe('przytrzymany klawisz', () => {
  test('powtórzenia Enter i spacji na przycisku nie klikają', () => {
    expect(press('Enter', true)).toBe(true);
    expect(press(' ', true)).toBe(true);
    expect(press('Enter', true, 'input')).toBe(true);
  });
  test('pierwsze naciśnięcie i pisanie działają', () => {
    expect(press('Enter', false)).toBe(false);
    expect(press('Tab', true)).toBe(false);
    expect(press(' ', true, 'input')).toBe(false);
    expect(press('Enter', true, 'textarea')).toBe(false);
  });
});

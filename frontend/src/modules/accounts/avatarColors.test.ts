import { describe, expect, test } from 'vitest';
import { COLORS, avatarColors } from './avatarColors';

const account = (id: string, userKey: string) => ({ id, userKey });

describe('kolory awatarów', () => {
  test('zależą od userKey, nie od id konta', () => {
    expect(avatarColors([account('a', 'k1')]).get('a')).toBe(avatarColors([account('b', 'k1')]).get('b'));
  });
  test('konta na jednym urządzeniu nie dzielą koloru, dopóki starcza palety', () => {
    const list = COLORS.map((_, i) => account(`id${i}`, 'same'));
    expect(new Set(avatarColors(list).values()).size).toBe(COLORS.length);
    expect(avatarColors([...list, account('x', 'same')]).size).toBe(COLORS.length + 1);
  });
  test('dodanie konta nie zmienia kolorów wcześniejszych', () => {
    const two = [account('a', 'u1'), account('b', 'u2')];
    const three = avatarColors([...two, account('c', 'u1')]);
    for (const [id, color] of avatarColors(two)) expect(three.get(id)).toBe(color);
  });
});

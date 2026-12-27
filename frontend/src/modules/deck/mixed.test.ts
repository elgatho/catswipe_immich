import { describe, expect, it } from 'vitest';
import type { Card } from '../../api/types';
import { createDeckController, type DeckApi } from './controller';
import { createMixedDeck } from './mixed';

const card = (id: string) => ({ id, type: 'image', isFavorite: false, fileName: `${id}.jpg`, ratio: 1 }) as Card;

async function setup(libraries: Record<string, string[]>) {
  const sent: string[] = [];
  const api: DeckApi = {
    deck: async (a, req) => {
      const cards = libraries[a].filter((id) => !req.exclude.includes(id)).map(card);
      return { cards, stats: { total: libraries[a].length, reviewed: 0, remaining: libraries[a].length } };
    },
    decide: async (a, id, action) => { sent.push(`${a}:${action}:${id}`); return { assetId: id, action, undoMs: 5000 }; },
    check: async () => ({ stale: [] }),
    undo: async (a, id) => { sent.push(`${a}:undo:${id}`); return { restore: 'none' } as never; },
    status: async () => ({ state: 'pending' }) as never,
    history: async () => ({ items: [] }),
  };
  const deck = createMixedDeck(Object.keys(libraries), (accountId, onChange) => createDeckController({
    api, accountId, filters: { videos: false, favorites: false }, onChange,
  }), () => {});
  deck.start();
  await deck.idle();
  const top = () => deck.state().cards[0]?.id;
  return { deck, sent, top };
}

describe('tryb na przemian', () => {
  it('bierze karty raz z jednego, raz z drugiego konta i wysyła decyzję do właściciela', async () => {
    const { deck, sent, top } = await setup({ a: ['a1', 'a2', 'a3'], b: ['b1'] });
    expect(deck.state().stats?.total).toBe(4);
    const seen: string[] = [];
    while (top()) {
      seen.push(top()!);
      deck.decide('trash', top());
    }
    await deck.idle();
    expect(seen).toEqual(['a1', 'b1', 'a2', 'a3']);
    expect(sent).toEqual(['a:trash:a1', 'b:trash:b1', 'a:trash:a2', 'a:trash:a3']);
    expect(deck.state().status).toBe('empty');
  });

  it('cofa w kolejności decyzji i wraca kolejka właściciela', async () => {
    const { deck, sent, top } = await setup({ a: ['a1', 'a2'], b: ['b1', 'b2'] });
    deck.decide('keep', 'a1');
    deck.decide('keep', 'b1');
    expect(deck.undo()?.id).toBe('b1');
    expect(top()).toBe('b1');
    expect(deck.undo()?.id).toBe('a1');
    expect(top()).toBe('a1');
    expect(deck.state().cards[1].id).toBe('b1');
    await deck.idle();
    expect(sent.filter((s) => s.includes('undo')).sort()).toEqual(['a:undo:a1', 'b:undo:b1']);
  });

  it('po zniknięciu karty z wierzchu pokazuje tę, która leżała pod spodem', async () => {
    const { deck, top } = await setup({ a: ['a1', 'a2'], b: ['b1', 'b2'] });
    expect(deck.state().cards[1].id).toBe('b1');
    deck.drop('a1');
    expect(top()).toBe('b1');
  });

  it('odmówiony kosz nie zmienia kolejki, pominięcie zmienia', async () => {
    const { deck, top } = await setup({ a: ['a1', 'a2'], b: ['b1'] });
    deck.setTrashBlocked(true);
    expect(deck.decide('trash', 'a1')).toBeNull();
    expect(top()).toBe('a1');
    deck.skip('a1');
    expect(top()).toBe('b1');
  });
});

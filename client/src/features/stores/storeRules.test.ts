import { describe, expect, it } from 'vitest';
import type { StoreSummary } from '../../types/api';
import {
  cartHoldsOtherStore,
  foldText,
  groupByArea,
  homeSections,
  searchStores,
} from './storeRules';

const s = (id: string, area: string | null) => ({ id, area }) as StoreSummary;

describe('groupByArea', () => {
  it('keeps the server order per area and puts stores without one last', () => {
    const groups = groupByArea([s('a', null), s('b', 'North'), s('c', 'South'), s('d', 'North')]);
    expect(groups.map((g) => [g.area, g.stores.map((x) => x.id)])).toEqual([
      ['North', ['b', 'd']],
      ['South', ['c']],
      [null, ['a']],
    ]);
  });

  it('returns nothing for no stores', () => {
    expect(groupByArea([])).toEqual([]);
  });
});

describe('cartHoldsOtherStore', () => {
  const lines = [{ menuItemId: 'x' }];
  it('is false for an empty cart, whatever store it last named', () => {
    expect(cartHoldsOtherStore({ lines: [], storeId: 'a' }, 'b')).toBe(false);
  });
  it("is false for this store's cart and true for another's", () => {
    expect(cartHoldsOtherStore({ lines, storeId: 'a' }, 'a')).toBe(false);
    expect(cartHoldsOtherStore({ lines, storeId: 'a' }, 'b')).toBe(true);
  });
});

describe('searchStores', () => {
  const row = (name: string, area: string | null, brand: string, tags: string[] = []) =>
    ({
      id: name,
      name,
      area,
      brand: { id: brand, name: brand, slug: brand },
      tags,
    }) as StoreSummary;
  const stores = [
    row('Café Nila', 'North Gate', 'Nila', ['south-indian']),
    row('Quick Bites', 'Library', 'Campus Foods', ['rolls']),
    row('Nila Express', null, 'Nila'),
  ];
  const labels = new Map([
    ['south-indian', 'South Indian'],
    ['rolls', 'Rolls'],
  ]);
  const names = (query: string) => searchStores(stores, query, labels).map((m) => m.store.name);

  it('ignores case and accents, however the accent is written', () => {
    expect(names('CAFE')).toEqual(['Café Nila']);
    expect(names('cafe\u0301')).toEqual(['Café Nila']);
    expect(foldText('Crème')).toBe('creme');
  });

  it('needs every word, in any order and any field, and keeps the list order', () => {
    expect(names('gate cafe')).toEqual(['Café Nila']);
    expect(names('nila')).toEqual(['Café Nila', 'Nila Express']);
    expect(names('nila library')).toEqual([]);
  });

  it('matches a cuisine label and a brand; only spaces match everything', () => {
    expect(names('south indian')).toEqual(['Café Nila']);
    expect(names('campus foods')).toEqual(['Quick Bites']);
    expect(names('   ')).toHaveLength(3);
  });

  it('gives merged ranges of the name and area as the text is written', () => {
    const [match] = searchStores(stores, 'cafe fe north', labels);
    expect(match!.highlight).toEqual({ name: [[0, 4]], area: [[0, 5]] });
    const decomposed = [row('Cafe\u0301 X', null, 'b')];
    const [other] = searchStores(decomposed, 'cafe', labels);
    expect(decomposed[0]!.name.slice(...other!.highlight.name[0]!)).toBe('Cafe\u0301');
  });
});

describe('homeSections', () => {
  const at = (id: string, area: string | null, isOpen = true) =>
    ({ id, area, isOpen }) as StoreSummary;
  const stores = [at('a', 'North'), at('b', 'South'), at('c', null), at('d', 'North', false)];
  const shape = (favouriteIds: string[]) =>
    homeSections(stores, favouriteIds).map((section) => [
      section.kind === 'mine' ? 'mine' : section.area,
      section.stores.map((store) => store.id),
    ]);

  it('lists My restaurants first, in their order, with no store drawn twice', () => {
    expect(shape(['c', 'a', 'c'])).toEqual([
      ['mine', ['c', 'a']],
      ['South', ['b']],
      ['North', ['d']],
    ]);
  });

  it('sinks a closed favourite and skips one the public list does not hold', () => {
    expect(shape(['d', 'gone', 'b'])[0]).toEqual(['mine', ['b', 'd']]);
    expect(shape(['gone'])).toEqual(shape([]));
  });
});

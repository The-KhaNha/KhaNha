import { describe, expect, it } from 'vitest';
import type { StoreSummary } from '../../types/api';
import {
  distanceKm,
  formatDistance,
  rankStores,
  reasonLine,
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

  it('covers the whole source character when a match ends inside what it folds to', () => {
    // U+095E folds to two characters (the letter and its nukta).
    const [match] = searchStores([row('\u095E\u0942\u0921', null, 'b')], '\u092B', labels);
    expect(match!.highlight.name).toEqual([[0, 1]]);
  });

  it('highlights against the same folded text the filter matches, final sigma included', () => {
    const [match] = searchStores([row('ΓΥΡΟΣ', null, 'b')], 'γυρος', labels);
    expect(match!.highlight.name).toEqual([[0, 5]]);
  });
});

describe('homeSections', () => {
  const at = (id: string, area: string | null, isOpen = true) =>
    ({ id, area, isOpen }) as StoreSummary;
  const stores = [at('a', 'North'), at('b', 'South'), at('c', null), at('d', 'North', false)];
  const shape = (favouriteIds: string[]) =>
    homeSections(stores, favouriteIds).map((section) => [
      section.kind === 'area' ? section.area : section.kind,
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

describe('distanceKm', () => {
  it('matches known distances to within half a percent', () => {
    const cases: [[number, number], [number, number], number][] = [
      [[28.6139, 77.209], [19.076, 72.8777], 1148], // New Delhi – Mumbai
      [[12.9716, 77.5946], [13.0827, 80.2707], 290], // Bengaluru – Chennai
      [[51.5074, -0.1278], [48.8566, 2.3522], 344], // London – Paris
    ];
    for (const [[aLat, aLng], [bLat, bLng], km] of cases)
      expect(
        Math.abs(distanceKm({ lat: aLat, lng: aLng }, { lat: bLat, lng: bLng }) - km) / km,
      ).toBeLessThan(0.005);
    expect(distanceKm({ lat: 1, lng: 1 }, { lat: 1, lng: 1 })).toBe(0);
  });
});

describe('formatDistance', () => {
  it('shows 100 m steps under a kilometre and one decimal above, never 0 m', () => {
    expect(formatDistance(0.01)).toBe('100 m');
    expect(formatDistance(0.44)).toBe('400 m');
    expect(formatDistance(0.96)).toBe('1.0 km');
    expect(formatDistance(3.26)).toBe('3.3 km');
  });
});

describe('rankStores and Near you', () => {
  const here = { lat: 12.97, lng: 77.59 };
  const weights = { distance: 50, rating: 30, popularity: 20 };
  // About 111 m per 0.001 degree of latitude.
  const store = (id: string, north: number | null, over: Partial<StoreSummary> = {}) =>
    ({
      id,
      name: id,
      area: null,
      isOpen: true,
      nextChangeAt: null,
      rating: null,
      popularity: 0,
      location: north === null ? null : { lat: here.lat + north, lng: here.lng },
      ...over,
    }) as StoreSummary;
  const near = { position: here, radiusKm: 5, weights };
  const ids = (list: { id: string }[]) => list.map((s) => s.id);

  it('ranks closer higher when all else is equal, and leaves out stores with no location or out of reach', () => {
    expect(
      ids(
        rankStores(
          [store('far', 0.03), store('none', null), store('near', 0.001), store('out', 0.5)],
          near,
        ),
      ),
    ).toEqual(['near', 'far']);
  });

  it('never puts a closed store above an open one, and orders closed ones by when they open', () => {
    const later = store('later', 0.001, { isOpen: false, nextChangeAt: '2027-01-02T10:00:00Z' });
    const sooner = store('sooner', 0.001, { isOpen: false, nextChangeAt: '2027-01-02T08:00:00Z' });
    expect(ids(rankStores([later, store('open', 0.04), sooner], near))).toEqual([
      'open',
      'sooner',
      'later',
    ]);
  });

  it('holds over generated lists: no closed above open, stable on a second call, nothing outside the radius', () => {
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let run = 0; run < 100; run += 1) {
      const list = Array.from({ length: 1 + (run % 12) }, (_, i) =>
        store(`s${i}`, rand() < 0.2 ? null : rand() * 0.08, {
          isOpen: rand() < 0.7,
          rating: rand() < 0.5 ? { value: 1 + rand() * 4, count: 10 } : null,
          popularity: Math.floor(rand() * 4) as 0 | 1 | 2 | 3,
        }),
      );
      const ranked = rankStores(list, near);
      expect(ids(rankStores(list, near))).toEqual(ids(ranked));
      const firstClosed = ranked.findIndex((s) => !s.isOpen);
      if (firstClosed >= 0) expect(ranked.slice(firstClosed).every((s) => !s.isOpen)).toBe(true);
      expect(ranked.every((s) => s.distanceKm <= near.radiusKm)).toBe(true);
      const sections = homeSections(list, [list[0]!.id], near);
      const all = sections.flatMap((section) => ids(section.stores));
      expect(new Set(all).size).toBe(all.length);
      expect(all.length).toBe(list.length);
    }
  });

  it('puts Near you between My restaurants and the areas', () => {
    const list = [
      store('mine', 0.001),
      store('close', 0.002),
      store('away', null, { area: 'North' }),
    ];
    expect(homeSections(list, ['mine'], near).map((section) => section.kind)).toEqual([
      'mine',
      'near',
      'area',
    ]);
  });

  it('says how far, and "Popular near you" for the top third only', () => {
    const [top] = rankStores([store('a', 0.004, { popularity: 3 })], near);
    expect(reasonLine(top!)).toBe('Popular near you · 400 m away');
    const [other] = rankStores([store('b', 0.02, { popularity: 2 })], near);
    expect(reasonLine(other!)).toBe('2.2 km away');
  });
});

import { describe, expect, it } from 'vitest';
import type { ManagedMenuItem } from '../../types/api';
import { categoryNames, filterItems } from './menuRules';

const item = (id: string, category: string) => ({ id, name: id, category }) as ManagedMenuItem;

describe('menuRules with items that have no category', () => {
  it('lists named categories only: "none" is not a filter chip', () => {
    expect(
      categoryNames([item('a', 'Hot'), item('b', ''), item('c', 'Hot'), item('d', 'Cold')]),
    ).toEqual(['Hot', 'Cold']);
  });

  it('shows every item when no category is chosen, even one with a blank category', () => {
    expect(filterItems([item('a', ''), item('b', 'Hot')], '', null)).toHaveLength(2);
  });

  it('falls back to every item when the chosen category no longer exists', () => {
    expect(filterItems([item('a', ''), item('b', 'Hot')], '', 'Cold')).toHaveLength(2);
  });
});

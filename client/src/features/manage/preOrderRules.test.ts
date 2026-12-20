import { describe, expect, it } from 'vitest';
import { interpolate } from '../../lib/i18n';
import {
  PRE_ORDER_LIMITS,
  choiceMissing,
  draftFromWindow,
  draftProblem,
  draftToBody,
  emptyDraft,
  preOrderSentence,
  timesProblem,
  type PreOrderDraft,
} from './preOrderRules';

const names = { a: 'Ramen', b: 'Gyoza', c: 'Tea' };
const ramen = (over: Partial<PreOrderDraft> = {}): PreOrderDraft => ({
  ...emptyDraft(),
  name: 'Ramen night',
  items: [{ menuItemId: 'a', maxQty: '', fixedOptionIds: [] }],
  repeat: true,
  weekdays: [5],
  opensNow: false,
  opensDaysBefore: 3,
  opensAt: '09:00',
  cutoffDaysBefore: 0,
  cutoffAt: '17:00',
  allowModifiers: true,
  ...over,
});
const say = (d: PreOrderDraft) => preOrderSentence(d, names, interpolate);

describe('preOrderSentence', () => {
  it('says what a weekly pre-order looks like to a customer', () => {
    expect(say(ramen({ maxOrders: '40' }))).toBe(
      'Customers can order Ramen from Tuesday 09:00 until Friday 17:00 and collect it on Friday between 19:30 and 20:30. ' +
        'It repeats every week on Friday. Up to 40 orders.',
    );
  });

  it('says "right away" for a one-off that opens now, and counts from the date', () => {
    // 2026-12-19 is a Saturday.
    expect(say(ramen({ repeat: false, opensNow: true, onceOn: '2026-12-19', weekdays: [] }))).toBe(
      'Customers can order Ramen right away until Saturday 17:00 and collect it on Saturday between 19:30 and 20:30.',
    );
  });

  it('names a limited item and the choices customers lose with options off', () => {
    const d = ramen({
      allowModifiers: false,
      items: [
        { menuItemId: 'a', maxQty: '40', fixedOptionIds: [] },
        { menuItemId: 'b', maxQty: '', fixedOptionIds: [] },
        { menuItemId: 'c', maxQty: '', fixedOptionIds: [] },
      ],
    });
    expect(say(d)).toContain('order Ramen, Gyoza and 1 more from');
    expect(say(d)).toContain('Up to 40 of Ramen. Customers cannot choose item options.');
  });

  it('crosses to the previous week for an opening day before Monday', () => {
    expect(say(ramen({ weekdays: [1], opensDaysBefore: 2 }))).toContain('from Saturday 09:00');
  });

  it('is empty until there is an item and a day', () => {
    expect(say(emptyDraft())).toBe('');
  });
});

describe('draftProblem', () => {
  it('accepts the ramen example and refuses a missing name, item, day or an out-of-range limit', () => {
    expect(draftProblem(ramen())).toBeNull();
    expect(draftProblem(ramen({ name: ' ' }))?.key).toMatch(/name/);
    expect(draftProblem(ramen({ items: [] }))?.key).toMatch(/item/);
    expect(draftProblem(ramen({ weekdays: [] }))?.key).toMatch(/days/);
    expect(draftProblem(ramen({ repeat: false, onceOn: '' }))?.key).toMatch(/date/);
    expect(draftProblem(ramen({ maxOrders: '0' }))?.key).toMatch(/limit/);
    expect(
      draftProblem(ramen({ maxOrders: String(PRE_ORDER_LIMITS.maxOrders + 1) })),
    ).not.toBeNull();
    expect(draftProblem(ramen({ name: 'x'.repeat(PRE_ORDER_LIMITS.nameMax + 1) }))).not.toBeNull();
    const many = Array.from({ length: PRE_ORDER_LIMITS.fixedChoices + 1 }, (_, n) => `o${n}`);
    expect(
      draftProblem(
        ramen({
          allowModifiers: false,
          items: [{ menuItemId: 'a', maxQty: '', fixedOptionIds: many }],
        }),
      ),
    ).toMatchObject({ vars: { max: PRE_ORDER_LIMITS.fixedChoices } });
    // Counted as the API counts (UTF-16 units): 21 emoji are 42 units, over a 40 limit.
    expect(
      draftProblem(ramen({ name: '🍜'.repeat(PRE_ORDER_LIMITS.nameMax / 2 + 1) })),
    ).not.toBeNull();
  });

  it('keeps the times in the order the server checks', () => {
    const t = { opensDaysBefore: 3, opensAt: '09:00', cutoffDaysBefore: 0, cutoffAt: '17:00' };
    expect(timesProblem({ ...t, pickupFrom: '20:00', pickupUntil: '19:00' })?.key).toMatch(/end/);
    expect(timesProblem({ ...t, pickupFrom: '16:00', pickupUntil: '17:00' })?.key).toMatch(/close/);
    expect(
      timesProblem({
        ...t,
        cutoffDaysBefore: 3,
        cutoffAt: '08:00',
        pickupFrom: '19:00',
        pickupUntil: '20:00',
      })?.key,
    ).toMatch(/open/);
    expect(timesProblem({ ...t, pickupFrom: '19:00', pickupUntil: '20:00' })).toBeNull();
  });
});

describe('draftToBody and draftFromWindow', () => {
  it('sends null for a one-off that opens now and drops fixed choices when options are on', () => {
    const body = draftToBody(
      ramen({
        repeat: false,
        opensNow: true,
        onceOn: '2026-12-19',
        weekdays: [],
        items: [{ menuItemId: 'a', maxQty: '40', fixedOptionIds: ['o1'] }],
      }),
    );
    expect(body).toMatchObject({
      repeatWeekdays: [],
      onceOn: '2026-12-19',
      opensAt: null,
      maxOrders: null,
      items: [{ menuItemId: 'a', maxQty: 40, fixedOptionIds: [] }],
    });
  });

  it('round-trips a saved pre-order', () => {
    const d = ramen({ maxOrders: '40', allowModifiers: false });
    const w = { id: 'w', runs: [], ...draftToBody(d) };
    expect(draftFromWindow(w)).toEqual(d);
  });
});

describe('choiceMissing', () => {
  const group = {
    id: 'g',
    name: 'Broth',
    minSelect: 1,
    maxSelect: 1,
    options: [{ id: 'o1', name: 'Miso', priceDelta: 0, isDefault: false, isAvailable: true }],
  };
  it('wants a fixed choice for a required group only while options are off', () => {
    const d = ramen({ allowModifiers: false });
    expect(choiceMissing(d, () => [group])).toBe(true);
    expect(
      choiceMissing(
        { ...d, items: [{ menuItemId: 'a', maxQty: '', fixedOptionIds: ['o1'] }] },
        () => [group],
      ),
    ).toBe(false);
    expect(choiceMissing({ ...d, allowModifiers: true }, () => [group])).toBe(false);
  });
  it('refuses more fixed choices than a group allows', () => {
    const two = {
      ...group,
      options: [...group.options, { ...group.options[0]!, id: 'o2', name: 'Shoyu' }],
    };
    const d = ramen({
      allowModifiers: false,
      items: [{ menuItemId: 'a', maxQty: '', fixedOptionIds: ['o1', 'o2'] }],
    });
    expect(choiceMissing(d, () => [two])).toBe(true);
    expect(choiceMissing(d, () => [{ ...two, maxSelect: 2 }])).toBe(false);
    expect(
      choiceMissing({ ...d, items: [{ ...d.items[0]!, fixedOptionIds: [] }] }, () => [
        { ...two, minSelect: 0 },
      ]),
    ).toBe(false);
  });
});

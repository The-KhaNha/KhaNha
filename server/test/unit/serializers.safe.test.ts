import { env } from '../../src/utils/env';
import { describe, expect, it } from 'vitest';
import { effectivePolicy } from '../../src/domain/cancellation';
import {
  isPurchasable,
  toAdminStoreDto,
  toAdminViewOrderDto,
  toMenuItemDto,
  toOrderDetailDto,
  toOrderDto,
  toStoreDto,
  toUserDto,
  type ProfileWithStanding,
  type OrderWithDetails,
  type StoreWithBrand,
} from '../../src/utils/serializers';
import type { AdminViewOrderDto } from '../../src/types/api';
import type { Json, Tables } from '../../src/types/database';
import type { OrderStatus } from '../../src/types/enums';
import { pickupCode } from '../../src/utils/pickupCode';

function profile(overrides: Partial<ProfileWithStanding> = {}): ProfileWithStanding {
  return {
    memberships: [],
    brands: [],
    id: 'user-1',
    name: 'Ann',
    email: 'ann@example.test',
    email_verified_at: null,
    phone: '9876543210',
    role: 'CUSTOMER',
    created_at: '2026-09-25 10:00:00.123+00',
    phone_verified_at: null,
    sessions_revoked_at: null,
    whatsapp_id: null,
    whatsapp_opt_in_at: null,
    deleted_at: null,
    ...overrides,
  };
}

function store(overrides: Partial<StoreWithBrand> = {}): StoreWithBrand {
  return {
    id: 'store-1',
    slug: 'campus-cafe',
    brand_id: 'brand-1',
    brand: { id: 'brand-1', name: 'Campus Cafe', slug: 'campus-cafe' },
    policies: [],
    status: 'ACTIVE',
    timezone: 'Asia/Kolkata',
    token_prefix: 'A',
    area: 'Main Campus',
    address_line: null,
    contact_phone: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    name: 'Campus Cafe',
    tagline: 'Coffee • Snacks • Quick Bites',
    description: 'Quick bites, coffee and snacks.',
    image_url: '/images/cafe-cover.jpg',
    tags: [],
    latitude: null,
    longitude: null,
    is_open: true,
    prep_time_min_minutes: 10,
    prep_time_max_minutes: 15,
    max_quantity_per_item: 10,
    low_stock_threshold: 5,
    staff_order_list_limit: 100,
    last_order_minutes_before_close: 0,
    staff_can_edit_stock: true,
    whatsapp_phone_number_id: null,
    whatsapp_number: null,
    whatsapp_status: 'OFF',
    whatsapp_shared: false,
    allow_order_notes: true,
    support_whatsapp_number: null,
    whatsapp_inbox_enabled: true,
    accepting_orders: true,
    paused_until: null,
    commission_bps: null,
    acceptance_mode: 'LIMITED_ITEMS',
    acceptance_timeout_seconds: 300,
    sla_buffer_minutes: 10,
    pickup_window_minutes: 30,
    status_reason: null,
    status_changed_at: null,
    status_changed_by: null,
    pause_reason: null,
    paused_by: null,
    is_template: false,
    eta_base_minutes: 15,
    eta_extra_item_minutes: 1,
    eta_parallel_orders: 2,
    eta_queue_minutes: 3,
    eta_buffer_minutes: 3,
    eta_max_minutes: 90,
    prep_group_minutes: 5,
    banner_auto_off: [],
    ...overrides,
  };
}

function menuItem(overrides: Partial<Tables<'menu_items'>> = {}): Tables<'menu_items'> {
  return {
    id: 'item-1',
    store_id: 'store-1',
    created_at: null,
    category: 'Coffee',
    name: 'Cold Coffee',
    description: 'Creamy chilled coffee',
    price_paise: 12000,
    image_url: '/images/cold-coffee.jpg',
    is_available: true,
    is_popular: true,
    sort_order: 1,
    stock_quantity: null,
    template_item_id: null,
    archived_at: null,
    diet: 'VEG',
    image_variants: null,
    prep_offset_minutes: 0,
    ...overrides,
  };
}

function orderWithDetails(overrides: Partial<OrderWithDetails> = {}): OrderWithDetails {
  return {
    id: 'order-1',
    order_number: 1001,
    status: 'PLACED',
    payment_status: 'PAID',
    total_paise: 24000,
    customer_name: 'Ann',
    customer_phone: '9876543210',
    note: null,
    estimated_ready_at: '2026-09-25 10:15:00.000+00',
    created_at: '2026-09-25 10:00:00.000+00',
    updated_at: '2026-09-25 10:00:00.000+00',
    user_id: 'user-1',
    store_id: 'store-1',
    store_name: 'Campus Cafe',
    hold_expires_at: null,
    acceptance_deadline: null,
    status_reason: null,
    promised_ready_at: null,
    sla_breached_at: null,
    ready_at: null,
    pickup_deadline: null,
    pickup_token: null,
    store: { slug: 'campus-cafe', brand_id: 'brand-1' },
    payment: null,
    refunds: [],
    order_items: [
      {
        id: 'oi-1',
        line_number: 1,
        menu_item_id: 'item-1',
        name: 'Cold Coffee',
        unit_price_paise: 12000,
        quantity: 2,
        line_total_paise: 24000,
        image_url: '/images/cold-coffee.jpg',
        base_unit_price_paise: null,
        order_item_modifiers: [],
        requested_modifier_option_ids: [],
        note: null,
      },
    ],
    ...overrides,
  } as OrderWithDetails;
}

describe('toUserDto', () => {
  it('maps a profile row to the DTO, converting the timestamp to ISO 8601', () => {
    expect(toUserDto(profile())).toEqual({
      id: 'user-1',
      name: 'Ann',
      email: 'ann@example.test',
      emailVerified: false,
      phone: '9876543210',
      role: 'CUSTOMER',
      createdAt: new Date('2026-09-25 10:00:00.123+00').toISOString(),
      memberships: [],
      ownedBrands: [],
      phoneVerified: false,
      whatsapp: { linked: false, updates: false },
    });
  });

  it('says whether a WhatsApp chat is linked and its updates are on, never the chat itself (P7-B.3a)', () => {
    const at = '2026-12-19T10:00:00Z';
    const dto = toUserDto(
      profile({ whatsapp_id: 'IN.1', whatsapp_opt_in_at: at, phone_verified_at: at }),
    );
    expect(dto).toMatchObject({ phoneVerified: true, whatsapp: { linked: true, updates: true } });
    expect(JSON.stringify(dto)).not.toContain('IN.1');
    expect(toUserDto(profile({ whatsapp_id: 'IN.1' })).whatsapp).toEqual({
      linked: true,
      updates: false,
    });
  });

  it('maps the embedded memberships and owned brands', () => {
    const dto = toUserDto(
      profile({
        memberships: [
          {
            role: 'MANAGER',
            store: { id: 's-1', slug: 'north', name: 'North', staff_can_edit_stock: false },
          },
        ],
        brands: [{ id: 'b-1', name: 'Brew', slug: 'brew' }],
      }),
    );
    expect(dto.memberships).toEqual([
      {
        storeId: 's-1',
        storeSlug: 'north',
        storeName: 'North',
        role: 'MANAGER',
        staffCanEditStock: false,
      },
    ]);
    expect(dto.ownedBrands).toEqual([{ id: 'b-1', name: 'Brew', slug: 'brew' }]);
  });

  it('passes through a null phone', () => {
    expect(toUserDto(profile({ phone: null })).phone).toBeNull();
    expect(toUserDto(profile({ email_verified_at: '2026-12-19 10:00:00+00' })).emailVerified).toBe(
      true,
    );
  });
});

const open = {
  isOpen: true,
  openState: 'OPEN',
  nextChangeAt: null,
  openLabel: null,
} as const;

const policy = effectivePolicy(null, 0, 1);

describe('toStoreDto', () => {
  it('maps snake_case store fields to camelCase', () => {
    expect(
      toStoreDto(store(), open, policy, { low: 12, high: 15 }, { value: 4.3, count: 12 }),
    ).toEqual({
      id: 'store-1',
      slug: 'campus-cafe',
      name: 'Campus Cafe',
      brand: { id: 'brand-1', name: 'Campus Cafe', slug: 'campus-cafe' },
      area: 'Main Campus',
      address: null,
      tagline: 'Coffee • Snacks • Quick Bites',
      description: 'Quick bites, coffee and snacks.',
      imageUrl: '/images/cafe-cover.jpg',
      ...open,
      // The wait, not the stored prep_time columns: an older client shows the honest range too.
      prepTimeMinMinutes: 12,
      prepTimeMaxMinutes: 15,
      etaMinutes: { low: 12, high: 15 },
      pickupWindowMinutes: 30,
      cancellationPolicy: policy,
      whatsapp: null,
      allowOrderNotes: true,
      rating: { value: 4.3, count: 12 },
      timezone: 'Asia/Kolkata',
    });
  });

  it("shows the café's WhatsApp number only while it is LIVE (P7-B.3a)", () => {
    const eta = { low: 12, high: 15 };
    const numbered = { whatsapp_phone_number_id: '1065', whatsapp_number: '919876543210' };
    expect(
      toStoreDto(store({ ...numbered, whatsapp_status: 'LIVE' }), open, policy, eta, null).whatsapp,
    ).toEqual({
      number: '919876543210',
      chatUrl: 'https://wa.me/919876543210',
      shared: false,
    });
    expect(
      toStoreDto(store({ ...numbered, whatsapp_status: 'PENDING' }), open, policy, eta, null)
        .whatsapp,
    ).toBeNull();
  });

  // The platform number as the deployment set it: the local placeholder here; the suite also runs on staging, whose may
  // be unset (then a shared café answers on no number, which answeringNumber's own tests pin).
  it.skipIf(!env.WHATSAPP_PLATFORM_NUMBER)(
    'answers on the shared KhaNha number for a café on it without a LIVE number, its link naming the café (P16)',
    () => {
      const platform = env.WHATSAPP_PLATFORM_NUMBER ?? '';
      const eta = { low: 12, high: 15 };
      const shared = toStoreDto(
        store({ whatsapp_shared: true, whatsapp_status: 'OFF' }),
        open,
        policy,
        eta,
        null,
      ).whatsapp;
      expect(shared).toEqual({
        number: platform,
        chatUrl: `https://wa.me/${platform}?text=${encodeURIComponent('Campus Cafe (campus-cafe)')}`,
        shared: true,
      });
      // The café's own LIVE number wins.
      expect(
        toStoreDto(
          store({
            whatsapp_shared: true,
            whatsapp_status: 'LIVE',
            whatsapp_phone_number_id: '1065',
            whatsapp_number: '919876543210',
          }),
          open,
          policy,
          eta,
          null,
        ).whatsapp?.shared,
      ).toBe(false);
    },
  );

  it('passes through a null image', () => {
    expect(
      toStoreDto(store({ image_url: null }), open, policy, { low: 12, high: 15 }, null).imageUrl,
    ).toBeNull();
  });
});

describe('isPurchasable', () => {
  it('is false when switched off, regardless of stock', () => {
    expect(isPurchasable({ is_available: false, stock_quantity: null })).toBe(false);
    expect(isPurchasable({ is_available: false, stock_quantity: 5 })).toBe(false);
  });

  it('is true when available with untracked (null) stock', () => {
    expect(isPurchasable({ is_available: true, stock_quantity: null })).toBe(true);
  });

  it('is true only while tracked stock is above zero', () => {
    expect(isPurchasable({ is_available: true, stock_quantity: 1 })).toBe(true);
    expect(isPurchasable({ is_available: true, stock_quantity: 0 })).toBe(false);
  });
});

describe('toMenuItemDto', () => {
  it('maps fields and derives isAvailable from isPurchasable', () => {
    const dto = toMenuItemDto(menuItem({ is_available: true, stock_quantity: 0 }));
    expect(dto).toEqual({
      id: 'item-1',
      category: 'Coffee',
      name: 'Cold Coffee',
      description: 'Creamy chilled coffee',
      price: 120,
      imageUrl: '/images/cold-coffee.jpg',
      imageSrcSet: null,
      modifierGroupIds: [],
      diet: 'VEG',
      isAvailable: false,
      isPopular: true,
      sortOrder: 1,
      stockQuantity: 0,
      preorder: null,
      likedPercent: null,
    });
  });

  it('reports untracked stock as null', () => {
    expect(toMenuItemDto(menuItem()).stockQuantity).toBeNull();
  });

  it("offers an uploaded photo's variants as a srcset", () => {
    const key = (w: number) => `stores/s/variants/abc-${w}.webp`;
    const dto = toMenuItemDto(
      menuItem({
        image_variants: [
          { width: 400, height: 300, key: key(400) },
          { width: 900, height: 675, key: key(900) },
        ],
      }),
    );
    expect(dto.imageSrcSet).toBe(`/media/${key(400)} 400w, /media/${key(900)} 900w`);
  });
});

describe('toOrderDto', () => {
  it('carries acceptanceDeadline only while the order waits for the store, and the reason it was rejected', () => {
    const deadline = '2026-09-25 10:05:00.000+00';
    const waiting = toOrderDto(
      orderWithDetails({ status: 'AWAITING_ACCEPTANCE', acceptance_deadline: deadline }),
    );
    expect(waiting.acceptanceDeadline).toBe(new Date(deadline).toISOString());
    const rejected = toOrderDto(
      orderWithDetails({
        status: 'REJECTED',
        acceptance_deadline: deadline,
        status_reason: 'TOO_BUSY',
      }),
    );
    expect([rejected.acceptanceDeadline, rejected.statusReason]).toEqual([null, 'TOO_BUSY']);
  });

  it('an order no longer waiting for payment has no holdExpiresAt, though the row keeps when its hold ended', () => {
    const dto = toOrderDto(
      orderWithDetails({
        status: 'ABANDONED',
        payment_status: 'PENDING',
        hold_expires_at: '2026-09-25 10:10:00.000+00',
      }),
    );
    expect(dto.holdExpiresAt).toBeNull();
  });

  it('carries the pickup code only for the owner, only while READY or EXPIRED, never by default', () => {
    const id = '7a1c9f6e-1b2d-4c3e-8f40-5a6b7c8d9e0f';
    const code = pickupCode(id);
    const pickup = (status: OrderStatus, forOwner?: boolean) =>
      toOrderDto(orderWithDetails({ id, status, pickup_token: 'A-017' }), forOwner).pickup;
    expect(pickup('READY')).toEqual({ token: 'A-017', code: null, qrPayload: null });
    expect(pickup('PREPARING', true)).toEqual({ token: 'A-017', code: null, qrPayload: null });
    for (const status of ['READY', 'EXPIRED'] as const)
      expect(pickup(status, true)).toEqual({
        token: 'A-017',
        code,
        qrPayload: code && `fp1:${id}:${code}`,
      });
    expect(toOrderDto(orderWithDetails()).pickup).toBeNull();
  });

  it('an unpaid checkout carries when its hold ends (ISO 8601) and its payment', () => {
    const dto = toOrderDto(
      orderWithDetails({
        status: 'PENDING_PAYMENT',
        payment_status: 'PENDING',
        hold_expires_at: '2026-09-25 10:10:00.000+00',
        payment: { state: 'CREATED', provider: 'fake', gateway_order_id: 'fake_1' },
      }),
    );
    expect(dto.holdExpiresAt).toBe(new Date('2026-09-25 10:10:00.000+00').toISOString());
    expect(dto.payment).toEqual({ state: 'CREATED', provider: 'fake' });
  });

  it('carries each refund in paise, with its state, reason, the provider reference and ISO 8601 times', () => {
    const dto = toOrderDto(
      orderWithDetails({
        status: 'REJECTED',
        refunds: [
          {
            amount_paise: 24000,
            state: 'PROCESSED',
            reason: 'LATE_PAYMENT',
            gateway_refund_id: 'rf_1',
            created_at: '2026-09-25 10:05:00.000+00',
            processed_at: '2026-09-25 10:06:00.000+00',
          },
          {
            amount_paise: 100,
            state: 'REQUESTED',
            reason: 'STORE_CANCELLED',
            gateway_refund_id: null,
            created_at: '2026-09-25 10:07:00.000+00',
            processed_at: null,
          },
        ],
      }),
    );
    expect(dto.refunds).toEqual([
      {
        amountPaise: 24000,
        state: 'PROCESSED',
        reason: 'LATE_PAYMENT',
        reference: 'rf_1',
        requestedAt: new Date('2026-09-25 10:05:00.000+00').toISOString(),
        processedAt: new Date('2026-09-25 10:06:00.000+00').toISOString(),
      },
      {
        amountPaise: 100,
        state: 'REQUESTED',
        reason: 'STORE_CANCELLED',
        reference: null,
        requestedAt: new Date('2026-09-25 10:07:00.000+00').toISOString(),
        processedAt: null,
      },
    ]);
  });

  it('maps order, store snapshot, and lines with their photo snapshot, converting every timestamp', () => {
    const dto = toOrderDto(orderWithDetails());
    expect(dto).toEqual({
      id: 'order-1',
      orderNumber: 1001,
      status: 'PLACED',
      paymentStatus: 'PAID',
      total: 240,
      customerName: 'Ann',
      hasPhone: true,
      note: null,
      estimatedReadyAt: new Date('2026-09-25 10:15:00.000+00').toISOString(),
      createdAt: new Date('2026-09-25 10:00:00.000+00').toISOString(),
      updatedAt: new Date('2026-09-25 10:00:00.000+00').toISOString(),
      store: { id: 'store-1', name: 'Campus Cafe', slug: 'campus-cafe' },
      holdExpiresAt: null,
      acceptanceDeadline: null,
      statusReason: null,
      promisedReadyAt: null,
      slaBreachedAt: null,
      readyAt: null,
      pickupDeadline: null,
      preorder: null,
      payment: null,
      refunds: [],
      pickup: null,
      items: [
        {
          id: 'oi-1',
          menuItemId: 'item-1',
          name: 'Cold Coffee',
          unitPrice: 120,
          quantity: 2,
          lineTotal: 240,
          imageUrl: '/images/cold-coffee.jpg',
          baseUnitPrice: null,
          modifiers: [],
          note: null,
        },
      ],
    });
  });

  it('passes through a null note; no payload carries the phone, only whether there is one (P6 PR 5)', () => {
    const dto = toOrderDto(orderWithDetails({ note: null, customer_phone: null }));
    expect(dto.note).toBeNull();
    expect(dto).not.toHaveProperty('customerPhone');
    expect(toOrderDto(orderWithDetails())).not.toHaveProperty('customerPhone');
    expect(dto.hasPhone).toBe(false);
  });

  it('keeps lines in the order returned by the query (cart order)', () => {
    const dto = toOrderDto(
      orderWithDetails({
        order_items: [
          {
            id: 'oi-2',
            line_number: 2,
            menu_item_id: 'item-2',
            name: 'Espresso',
            category: 'Coffee',
            unit_price_paise: 9000,
            quantity: 1,
            line_total_paise: 9000,
            image_url: '/images/espresso.jpg',
            base_unit_price_paise: null,
            order_item_modifiers: [],
            requested_modifier_option_ids: [],
            note: null,
          },
          {
            id: 'oi-1',
            line_number: 1,
            menu_item_id: 'item-1',
            name: 'Cold Coffee',
            category: 'Coffee',
            unit_price_paise: 12000,
            quantity: 2,
            line_total_paise: 24000,
            image_url: '/images/cold-coffee.jpg',
            base_unit_price_paise: null,
            order_item_modifiers: [],
            requested_modifier_option_ids: [],
            note: null,
          },
        ] as OrderWithDetails['order_items'],
      }),
    );
    expect(dto.items.map((item) => item.name)).toEqual(['Espresso', 'Cold Coffee']);
  });
});

describe('toOrderDetailDto', () => {
  const event = (type: string, actor: Json) => ({
    type,
    actor,
    occurred_at: '2026-09-25 10:01:00.000+00',
  });
  const user = (id: string) => ({ type: 'USER', id, role: 'STAFF' });
  const byOf = (events: ReturnType<typeof event>[], forOwner: boolean, names: [string, string][]) =>
    toOrderDetailDto(
      orderWithDetails(),
      { events, memberNames: new Map(names) },
      forOwner,
    ).timeline.map((entry) => entry.by);

  it.each<[string, Json]>([
    ['null', null],
    ['an array', []],
    ['a job', { type: 'JOB' }],
    ['a user without an id', { type: 'USER' }],
    ['a user with a numeric id', { type: 'USER', id: 7 }],
  ])('names an actor that is %s as the system, for both audiences', (_label, actor) => {
    const events = [event('order.placed', actor)];
    expect(byOf(events, true, [])).toEqual(['system']);
    expect(byOf(events, false, [])).toEqual(['system']);
  });

  it("falls back to 'staff' for a member the store has no name for", () => {
    expect(byOf([event('order.preparing', user('m-1'))], false, [])).toEqual(['staff']);
  });

  it("never gives the owner a member's name, even when the map holds one", () => {
    const dto = toOrderDetailDto(
      orderWithDetails(),
      {
        events: [event('order.placed', user('user-1')), event('order.ready', user('m-1'))],
        memberNames: new Map([['m-1', 'Asha']]),
      },
      true,
    );
    expect(dto.timeline.map((entry) => entry.by)).toEqual(['you', 'store']);
    expect(JSON.stringify(dto)).not.toContain('Asha');
  });

  it('strips the order. prefix and converts the time to ISO 8601', () => {
    const [entry] = toOrderDetailDto(
      orderWithDetails(),
      { events: [event('order.cancelled', user('user-1'))], memberNames: new Map() },
      false,
    ).timeline;
    expect(entry).toEqual({ type: 'cancelled', at: '2026-09-25T10:01:00.000Z', by: 'customer' });
  });
});

// D8: an admin's support view never says anything about the customer's number, by type and by value.
type PhoneKeys = Extract<keyof AdminViewOrderDto, `${string}${'phone' | 'Phone'}${string}`>;
const noPhoneKey: [PhoneKeys] extends [never] ? true : false = true;

describe('toAdminViewOrderDto', () => {
  it('is the board order without hasPhone, its prep kept, and no key or value names a phone', () => {
    const order = orderWithDetails({ customer_phone: '9876543210' });
    const dto = toAdminViewOrderDto({ ...order, prep: null });
    expect(noPhoneKey).toBe(true);
    const { hasPhone: _hasPhone, ...board } = toOrderDto(order);
    expect(dto).toEqual({ ...board, prep: null });
    expect(Object.keys(dto).filter((key) => /phone/i.test(key))).toEqual([]);
    expect(JSON.stringify(dto)).not.toContain('9876543210');
  });
});

describe('toAdminStoreDto', () => {
  it('carries the brand, the status with its reason, and the checklist', () => {
    expect(
      toAdminStoreDto(
        {
          id: 's1',
          name: 'North',
          slug: 'north',
          status: 'SUSPENDED',
          status_reason: 'Health inspection',
          status_changed_at: '2026-12-25 10:00:00+00',
          brand: { id: 'b1', name: 'Brew' },
        },
        ['hours'],
      ),
    ).toEqual({
      id: 's1',
      name: 'North',
      slug: 'north',
      brand: { id: 'b1', name: 'Brew' },
      status: 'SUSPENDED',
      statusReason: 'Health inspection',
      statusChangedAt: '2026-12-25T10:00:00.000Z',
      missing: ['hours'],
    });
  });
});

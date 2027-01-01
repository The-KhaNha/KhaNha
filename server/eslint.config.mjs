import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Table ownership (docs/TESTING.md "Table ownership"): a store-scoped table is queried with `.from()` only in the files
// that own it, so its store filter and its 404-not-403 rule live in one place and every other module calls that
// service. A new store-scoped table gets a row here; an empty list means no file may query it directly yet.
const TABLE_OWNERS = {
  orders: [
    'src/services/order.service.ts',
    'src/services/eta.service.ts',
    'src/services/pickup.service.ts',
    'src/services/notification.service.ts',
    // Pre-orders (P7-B.5): the places a run has left, its lane, its prep list.
    'src/services/preorder.service.ts',
    'src/utils/serializers.ts',
  ],
  // Placing an order reads the cart's items and checks a line (split from order.service.ts).
  order_items: ['src/services/order.service.ts', 'src/services/orderPlacement.service.ts'],
  complaints: ['src/services/complaint.service.ts'],
  store_reviews: ['src/services/review.service.ts'],
  // A person's own list (P12.3).
  favourite_stores: ['src/services/favourite.service.ts'],
  item_ratings: ['src/services/review.service.ts'],
  rating_aggregates: ['src/services/review.service.ts'],
  // The analytics read API (P7.1); the rollups' other tables are read through its SQL functions.
  analytics_store_daily: ['src/services/analytics.service.ts'],
  media_uploads: ['src/services/media.service.ts'],
  menu_item_costs: [],
  modifier_option_costs: [],
  store_expenses: ['src/services/cost.service.ts'],
  menu_items: [
    'src/services/menu.service.ts',
    'src/services/order.service.ts',
    'src/services/orderPlacement.service.ts',
  ],
  store_memberships: ['src/services/team.service.ts'],
  store_invites: ['src/services/team.service.ts'],
  stock_movements: ['src/services/stock.service.ts'],
  modifier_groups: ['src/services/modifier.service.ts'],
  modifier_options: ['src/services/modifier.service.ts'],
  menu_item_modifier_groups: ['src/services/modifier.service.ts'],
  order_item_modifiers: ['src/services/order.service.ts'],
  // An order's timeline (P6.4); the outbox writes it, through emit_event.
  domain_events: ['src/services/order.service.ts'],
  // A user's own rows (P6.3), written only by create_notification.
  notifications: ['src/services/notification.service.ts', 'src/services/push.service.ts'],
  // Written only by next_pickup_token (place_order); nothing reads it but the tests.
  store_token_counters: [],
};

const ownerFiles = [...new Set(Object.values(TABLE_OWNERS).flat())];
const forbidTables = (file) => [
  'error',
  ...Object.entries(TABLE_OWNERS)
    .filter(([, owners]) => !owners.includes(file))
    .map(([table, owners]) => ({
      // The second form is a no-substitution template literal, `.from(\`orders\`)`, which has no `.value`.
      selector: `CallExpression[callee.property.name='from'][arguments.0.value='${table}'], CallExpression[callee.property.name='from'][arguments.0.type='TemplateLiteral'][arguments.0.expressions.length=0][arguments.0.quasis.0.value.cooked='${table}']`,
      message: `\`${table}\` is store-scoped: query it only in ${owners.join(', ') || 'its future owning service'} and call that from here.`,
    })),
];

// A test that checks only a 404 status (or a supertest `.expect(4xx)`, which checks nothing else) still passes when the
// route under test is deleted or renamed: the catch-all (middleware/errorHandler.ts notFoundHandler) answers 404 too.
const WEAK_ERROR_STATUS = [
  {
    selector:
      "CallExpression[callee.property.name=/^(toBe|toEqual|toStrictEqual)$/][arguments.0.type='Literal'][arguments.0.value=404]",
    message:
      'A bare 404 check also passes for a missing route (the catch-all answers 404). Use expectError(res, 404, code) from test/setup/helpers.ts.',
  },
  {
    selector:
      "CallExpression[callee.property.name='expect'][arguments.0.type='Literal'][arguments.0.value>=400]",
    message:
      'Supertest `.expect(4xx)` checks only the status, so a deleted route still passes. Use expectError(res, status, code) from test/setup/helpers.ts.',
  },
  {
    // `Date.now() - started`: a duration on the wall clock, which can step backwards mid-test (WSL, NTP); a
    // readiness test once measured -748 ms. `Date.now() - 48 * HOUR` (a timestamp in the past) is fine.
    selector:
      "BinaryExpression[operator='-'][left.callee.object.name='Date'][left.callee.property.name='now'][right.type=/^(Identifier|MemberExpression)$/]",
    message:
      'Measure a duration with performance.now(): the wall clock can step backwards mid-test.',
  },
];

export default tseslint.config(
  { ignores: ['dist', 'src/types/database.ts'] },
  {
    files: ['**/*.ts'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended, prettier],
    languageOptions: { globals: globals.node },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': 'error',
      // Everything logs through the logger (see docs/LOGGING.md).
      'no-console': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
  { files: ['src/**/*.ts'], rules: { 'no-restricted-syntax': forbidTables(null) } },
  {
    files: ['test/**/*.ts'],
    ignores: ['test/setup/helpers.ts'],
    rules: { 'no-restricted-syntax': ['error', ...WEAK_ERROR_STATUS] },
  },
  ...ownerFiles.map((file) => ({
    files: [file],
    rules: { 'no-restricted-syntax': forbidTables(file) },
  })),
);

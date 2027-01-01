// Local and staging (`pnpm run seed`): an idempotent demo reset. Wipes all orders, then refreshes the brands, their stores,
// their menus and the test accounts. The store, menu items and test accounts keep their ids across re-seeds, so a
// browser that is already signed in or has a saved cart keeps working.
//
// Production (`pnpm run seed --production`): first-time setup only. Creates the store and menu while production
// has no store yet, and nothing else: no wipes, and no test accounts with well-known passwords.
import { resolve } from 'node:path';
import { requireMediaStore, seedPhotos } from './media-migration';
import { env } from '../src/utils/env';
import { logger } from '../src/utils/logger';
import { supabaseAdmin as db } from '../src/utils/supabase';
import type { Tables, TablesInsert } from '../src/types/database';
import {
  BRANDS,
  DEMO_ACCOUNTS,
  isJourneyAccount,
  type SeedBrand,
  type SeedMenuItem,
} from './seed-data';

const ACCOUNTS = DEMO_ACCOUNTS.map(({ localPassword, stagingPassword, ...account }) => ({
  ...account,
  password: env.APP_ENV === 'staging' ? (env[stagingPassword] ?? '') : localPassword,
}));

/** A brand, found by slug so a re-seed keeps its id. */
async function upsertBrand(brand: SeedBrand, ownerIds: Map<string, string>): Promise<string> {
  const row = {
    name: brand.name,
    slug: brand.slug,
    description: brand.description,
    status: 'ACTIVE' as const,
    owner_id: ownerIds.get(brand.ownerEmail) ?? null,
  };
  const { data: saved } = await db
    .from('brands')
    .upsert(row, { onConflict: 'slug' })
    .select('id')
    .single()
    .throwOnError();
  return saved.id;
}

/** A later branch opens as a copy of the brand template, the way an owner opens one (P3.1); a re-seed keeps it. */
async function openBranchIfMissing(brandId: string, name: string, slug: string): Promise<void> {
  const { data: existing } = await db
    .from('stores')
    .select('id')
    .eq('slug', slug)
    .maybeSingle()
    .throwOnError();
  if (existing) return;
  await db
    .rpc('create_store_from_template', { p_brand_id: brandId, p_name: name, p_slug: slug })
    .throwOnError();
}

async function seedMenu(storeId: string, menu: SeedMenuItem[]): Promise<Tables<'menu_items'>[]> {
  // By name, not the whole table: PostgREST caps a response at 1000 rows, so a large menu would hide seeded items and
  // insert duplicates (server/test/api/menu-cap.test.ts).
  const names = menu.map((item) => item.name);
  const { data: current } = await db
    .from('menu_items')
    .select('id, name')
    .eq('store_id', storeId)
    .in('name', names)
    .throwOnError();
  const idByName = new Map(current.map((item) => [item.name, item.id]));

  const items: Tables<'menu_items'>[] = [];
  for (const [index, item] of menu.entries()) {
    const row = {
      store_id: storeId,
      category: item.category,
      name: item.name,
      description: item.description,
      price_paise: item.pricePaise,
      image_url: item.imageUrl,
      is_popular: item.isPopular ?? false,
      is_available: item.isAvailable ?? true,
      // Explicit null (not undefined) so re-seeding resets stock on items that used to be limited.
      stock_quantity: item.stockQuantity ?? null,
      sort_order: index + 1,
      // The demo menu is the one the café always had: never "New on the menu" on the banner (P7-B.4).
      created_at: null,
    };
    const id = idByName.get(item.name);
    const { data: saved } = id
      ? await db.from('menu_items').update(row).eq('id', id).select().single().throwOnError()
      : await db.from('menu_items').insert(row).select().single().throwOnError();
    items.push(saved);
  }

  // Everything else in the store goes: items dropped from the list and duplicates of seeded names (safe: orders were
  // wiped first). Filtered by the ids just saved, a short list whatever the menu's size; listing the stale ids instead
  // overflows the request URL on a large menu.
  await db
    .from('menu_items')
    .delete()
    .eq('store_id', storeId)
    .not('id', 'in', `(${items.map((item) => item.id).join(',')})`)
    .throwOnError();
  return items;
}

async function seedAccounts(): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const { password, role, ...account } of ACCOUNTS) {
    const { data: existing } = await db
      .from('profiles')
      .select('id')
      .eq('email', account.email)
      .maybeSingle()
      .throwOnError();
    const attributes = {
      email: account.email,
      password,
      email_confirm: true,
      user_metadata: { name: account.name, phone: account.phone },
    };
    const { data, error } = existing
      ? await db.auth.admin.updateUserById(existing.id, attributes)
      : await db.auth.admin.createUser(attributes);
    if (error)
      throw new Error(`Could not save the test account ${account.email}: ${error.message}`);

    // The profile trigger only runs on creation, and always makes a CUSTOMER.
    await db
      .from('profiles')
      .update({ name: account.name, phone: account.phone, role })
      .eq('id', data.user.id)
      .throwOnError();
    ids.set(account.email, data.user.id);
  }

  // Accounts registered while testing are removed so the project is back to the demo accounts.
  // The staging journeys' own accounts (docs/TESTING.md "Staging journeys") stay too: their passwords live only in GitHub.
  const keep = new Set(ACCOUNTS.map((account) => account.email));
  const { data: profiles } = await db.from('profiles').select('id, email').throwOnError();
  for (const profile of profiles.filter((p) => !keep.has(p.email) && !isJourneyAccount(p.email))) {
    const { error } = await db.auth.admin.deleteUser(profile.id); // cascades to the profile
    if (error) throw new Error(`Could not remove the account ${profile.email}: ${error.message}`);
  }
  return ids;
}

/** Each demo account's store membership; any other membership of a demo account (a test's) is removed. */
async function seedMemberships(accountIds: Map<string, string>): Promise<void> {
  // Only the demo slugs: an unfiltered read is capped at 1000 rows, so a demo store could be missing.
  const slugs = DEMO_ACCOUNTS.flatMap(({ store }) => (store ? [store.slug] : []));
  const { data: stores } = await db
    .from('stores')
    .select('id, slug')
    .in('slug', slugs)
    .throwOnError();
  const storeIds = new Map(stores.map((store) => [store.slug, store.id]));
  const rows: TablesInsert<'store_memberships'>[] = [];
  for (const { email, store } of DEMO_ACCOUNTS) {
    const userId = accountIds.get(email);
    if (!store || !userId) continue;
    const storeId = storeIds.get(store.slug);
    if (!storeId)
      throw new Error(`${email} works at ${store.slug}, which the seed does not create.`);
    rows.push({ user_id: userId, store_id: storeId, role: store.role });
  }
  // An unchanged row is no change, so a re-seed writes no audit rows for it.
  await db
    .from('store_memberships')
    .upsert(rows, { onConflict: 'user_id,store_id' })
    .throwOnError();
  // Deleted by predicate per account: a read of every membership would be capped by the Data API.
  const kept = new Map(rows.map((row) => [row.user_id, row.store_id]));
  for (const userId of accountIds.values()) {
    const stale = db.from('store_memberships').delete().eq('user_id', userId);
    const storeId = kept.get(userId);
    await (storeId ? stale.neq('store_id', storeId) : stale).throwOnError();
  }
}

function describeMenu(store: Tables<'stores'>, menuItems: Tables<'menu_items'>[]): string {
  const popular = menuItems.filter((item) => item.is_popular).length;
  const unavailable = menuItems.filter((item) => !item.is_available).length;
  const limited = menuItems.filter((item) => item.stock_quantity !== null);
  const stock = limited.map((item) => `${item.name} ${item.stock_quantity}`).join(', ');
  return `  Store     ${store.name} (${store.area}) — ${menuItems.length} menu items (${popular} popular, ${unavailable} unavailable)${stock ? `\n  Stock     ${stock}` : ''}`;
}

/**
 * Seeds brands with their stores and menus; `ownerIds` is empty in production, which has no demo accounts. A brand's
 * first store is its template's source; the template is made once, from that store's menu.
 */
async function seedBrands(brands: SeedBrand[], ownerIds: Map<string, string>): Promise<string[]> {
  const lines: string[] = [];
  for (const brand of brands) {
    const brandId = await upsertBrand(brand, ownerIds);
    for (const [index, { menu, ...fields }] of brand.stores.entries()) {
      if (index > 0) await openBranchIfMissing(brandId, fields.name, fields.slug);
      const { data: store } = await db
        .from('stores')
        .upsert({ ...fields, brand_id: brandId, status: 'ACTIVE' }, { onConflict: 'slug' })
        .select()
        .single()
        .throwOnError();
      lines.push(describeMenu(store, await seedMenu(store.id, menu)));
      if (index === 0)
        await db.rpc('ensure_brand_template', { p_brand_id: brandId }).throwOnError();
    }
  }
  return lines;
}

/** site_settings back to the demo defaults; also the tests' resetSiteSettings, for a suite that changes only it. */
export async function resetSiteSettings(): Promise<void> {
  await db
    .from('site_settings')
    .update({
      customer_order_history_limit: 20,
      max_lines_per_order: 30,
      order_poll_ms: 4000,
      orders_poll_ms: 8000,
      staff_board_poll_ms: 4000,
      client_error_sample_percent: 100,
      max_cancellation_fee_percent: 0,
      standard_cancel_minutes: 1,
      complaint_window_hours: 24,
      complaint_review_limit: 2,
      review_window_days: 7,
      rating_min_count: 5,
      rating_prior_mean: 4,
      rating_prior_weight: 10,
      hold_ttl_seconds: 600,
      default_commission_bps: 0,
      grievance_officer_name: '',
      grievance_officer_designation: '',
      grievance_officer_email: '',
      grievance_officer_phone: '',
      seller_legal_name: '',
      seller_address: '',
      support_email: '',
      min_client_version: '0.0.0',
      whatsapp_monthly_template_cap: 0,
      max_pending_checkouts: 5,
      discovery_radius_km: 5,
      store_rank_weight_distance: 50,
      store_rank_weight_rating: 30,
      store_rank_weight_popularity: 20,
      max_favourite_stores: 50,
      usuals_min_orders: 2,
      usuals_half_life_days: 30,
      updated_by: null,
    })
    .eq('id', true)
    .throwOnError();
}

/** The demo reset; the tests' resetDemoData runs it in-process (test/setup/helpers.ts). */
export async function seedDemo(): Promise<void> {
  // Checked before anything is wiped, so a missing secret or bucket never leaves staging half-reset.
  requireMediaStore();
  if (env.APP_ENV === 'staging') {
    const missing = DEMO_ACCOUNTS.map((a) => a.stagingPassword).filter((key) => !env[key]);
    if (missing.length > 0) {
      throw new Error(
        `Set ${missing.join(', ')} (12+ characters each) to seed staging: its demo accounts must not use the passwords published in README.md.`,
      );
    }
  }
  // Orders are demo data: wipe them so numbering starts from #1001 again.
  await db.rpc('reset_demo_orders').throwOnError();
  // Hand-made stock changes are demo data too, and their rows would block deleting an item dropped from the menu.
  await db.from('stock_movements').delete().gte('id', 0).throwOnError();

  const accountIds = await seedAccounts();
  const stores = await seedBrands(BRANDS, accountIds);
  await seedMemberships(accountIds);
  // Back to the defaults, so every demo reset (and every test run) starts from the same limits.
  await resetSiteSettings();

  // The menus name photos in scripts/seed-photos (seed-data.ts); they go to the media store as migrate:media moves them,
  // so a fresh database never shows /images/, which nothing serves.
  await seedPhotos(logger);

  // Never log emails or passwords, in any environment (CWE-532): logs can be centralized and read by more people
  // than the terminal that ran the seed. Demo logins are documented in README.md "Test accounts" instead.
  const accounts = ACCOUNTS.map((account) => account.role).join(', ');

  logger.info(`
Seeded KhaNha (${env.APP_ENV}: ${env.SUPABASE_URL})
${stores.join('\n')}
  Orders    next order number is #1001

Test accounts (${accounts}) — see README.md "Test accounts" for logins
`);
}

async function setUpProduction(): Promise<void> {
  requireMediaStore();
  const { data: existing } = await db
    .from('stores')
    .select('name')
    .limit(1)
    .maybeSingle()
    .throwOnError();
  if (existing) {
    logger.info(
      `Production already has ${existing.name}; nothing was changed. Edit the live menu in the Supabase dashboard.`,
    );
    return;
  }

  const stores = await seedBrands(BRANDS.slice(0, 1), new Map());
  await seedPhotos(logger);
  logger.info(`
Set up KhaNha (production: ${env.SUPABASE_URL})
${stores.join('\n')}

No accounts were created. To add a staff member: Supabase dashboard → Authentication → Add user (auto-confirm),
then in the SQL editor: insert into public.store_memberships (user_id, store_id, role) select id, '<store id>', 'STAFF'
from public.profiles where email = '<their email>';  -- or invite them from /manage once an owner or manager exists
`);
}

async function main(): Promise<void> {
  const productionFlag = process.argv.includes('--production');
  if (env.APP_ENV !== 'production') {
    if (productionFlag) throw new Error(`--production was passed but APP_ENV is ${env.APP_ENV}.`);
    return seedDemo();
  }
  if (!productionFlag) {
    throw new Error(
      'APP_ENV is production, and the demo seed wipes every order and account. ' +
        'For first-time setup of an empty production project run `pnpm run seed --production` instead.',
    );
  }
  return setUpProduction();
}

// Only as a script (`pnpm run seed`): imported, the module just exports the demo reset.
if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  main().catch((error: unknown) => {
    logger.error({ err: error }, 'Seed failed');
    process.exitCode = 1;
  });
}

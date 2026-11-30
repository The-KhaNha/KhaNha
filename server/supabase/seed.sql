-- Run by the Supabase CLI on a local database only (`supabase start` on a fresh one, `supabase db reset`), never by a
-- push to a hosted project. It marks this database as local, so the demo reset (reset_demo_orders, used by
-- `pnpm run seed` and the tests) may wipe it; production never gets the mark (docs/SCHEMA.md database_environment).
insert into public.database_environment (name) values ('local') on conflict do nothing;

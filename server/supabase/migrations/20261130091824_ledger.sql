-- P5 PR 03 (plans/P5_PAYMENTS.md "PR 03 — The ledger", roadmap P5.6): the double-entry ledger. Every rupee the
-- platform holds or owes is a balanced transaction of entries on accounts. post_journal is its only writer, called
-- from the money transitions in their own transaction (later PRs); nothing posts yet and no route reads it.
-- docs/PAYMENTS.md "The ledger" has the accounts and the posting rules.

create type public.ledger_account_type as enum (
  'GATEWAY_CLEARING',
  'CUSTOMER_FUNDS',
  'VENDOR_PAYABLE',
  'PLATFORM_REVENUE',
  'GATEWAY_FEES',
  'REFUNDS_PAYABLE'
);

create table public.ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  type public.ledger_account_type not null,
  store_id uuid references public.stores (id),
  unique nulls not distinct (type, store_id),
  -- A store's money is its VENDOR_PAYABLE; every other account is the platform's, exactly one of each.
  check ((type = 'VENDOR_PAYABLE') = (store_id is not null))
);
create index ledger_accounts_store_idx on public.ledger_accounts (store_id);

create table public.ledger_transactions (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind ~ '^[A-Z][A-Z_]{1,39}$'), -- PAYMENT_CONFIRMED, ORDER_SETTLED, REFUND_REQUESTED, ...
  order_id uuid references public.orders (id),
  external_ref text check (char_length(external_ref) between 1 and 200), -- the gateway's payment, refund or payout id
  idempotency_key text not null unique check (char_length(idempotency_key) between 1 and 200),
  occurred_at timestamptz not null default now()
);
create index ledger_transactions_order_idx on public.ledger_transactions (order_id);

create table public.ledger_entries (
  id bigint generated always as identity primary key,
  transaction_id uuid not null references public.ledger_transactions (id),
  account_id uuid not null references public.ledger_accounts (id),
  direction text not null check (direction in ('DEBIT', 'CREDIT')),
  amount_paise bigint not null check (amount_paise > 0)
);
create index ledger_entries_account_idx on public.ledger_entries (account_id);
create index ledger_entries_transaction_idx on public.ledger_entries (transaction_id);

-- The platform's five accounts exist from the start. Made on first use instead, two first postings that each create
-- accounts in opposite line order would deadlock, and one would be a customer's payment. A posting names one store,
-- so a store's VENDOR_PAYABLE, made on its first posting, cannot.
insert into public.ledger_accounts (type)
select t from unnest(enum_range(null::public.ledger_account_type)) as t where t <> 'VENDOR_PAYABLE';

-- Read-only to the API, like audit_log: post_journal (security definer) writes as the owner, so the secret key cannot
-- insert, edit or remove a posting, and the triggers below stop the owner editing or removing one too. A correction
-- is a new, reversing transaction.
alter table public.ledger_accounts enable row level security;
alter table public.ledger_transactions enable row level security;
alter table public.ledger_entries enable row level security;
revoke all on table public.ledger_accounts, public.ledger_transactions, public.ledger_entries
  from public, anon, authenticated, service_role;
grant select on table public.ledger_accounts, public.ledger_transactions, public.ledger_entries to service_role;

create function public.ledger_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% is append-only', tg_table_name;
end;
$$;

create trigger ledger_transactions_no_change
  before update or delete on public.ledger_transactions
  for each row execute function public.ledger_append_only();
create trigger ledger_transactions_no_truncate
  before truncate on public.ledger_transactions
  for each statement execute function public.ledger_append_only();
create trigger ledger_entries_no_change
  before update or delete on public.ledger_entries
  for each row execute function public.ledger_append_only();
create trigger ledger_entries_no_truncate
  before truncate on public.ledger_entries
  for each statement execute function public.ledger_append_only();
-- An account never changes either: moving a store's VENDOR_PAYABLE to another store would move its balance with no
-- posting. Accounts are added (post_journal) and wiped only with the whole ledger (the demo reset), so no truncate guard.
create trigger ledger_accounts_no_change
  before update or delete on public.ledger_accounts
  for each row execute function public.ledger_append_only();

revoke execute on function public.ledger_append_only() from public, anon, authenticated, service_role;

-- p_lines: [{ "account": "<ledger_account_type>", "storeId": "<uuid, VENDOR_PAYABLE only>", "direction": "DEBIT" |
-- "CREDIT", "amountPaise": <whole positive paise> }, ...]. Refusals are P0001: LEDGER_INVALID (a malformed argument or
-- line, an unknown account, store or order), LEDGER_UNBALANCED (debits and credits differ), LEDGER_KEY_REUSED (a key
-- already posted for another kind or order). Any refusal leaves nothing behind.
--
-- Idempotent by key: a repeat returns the first transaction's id and posts nothing. The unique key makes a concurrent
-- repeat wait for the first to commit, then find it.
create function public.post_journal(
  p_kind text,
  p_order_id uuid,
  p_lines jsonb,
  p_idempotency_key text,
  p_external_ref text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_existing public.ledger_transactions;
  v_line jsonb;
  v_type public.ledger_account_type;
  v_store_id uuid;
  v_account_id uuid;
  v_amount numeric;
  v_debits bigint := 0;
  v_credits bigint := 0;
begin
  if p_kind is null or p_kind !~ '^[A-Z][A-Z_]{1,39}$'
     or p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 200
     or char_length(p_external_ref) not between 1 and 200
     or jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception using message = 'LEDGER_INVALID', detail = jsonb_build_object('reason', 'arguments')::text;
  end if;
  -- Apart from the type check above: SQL does not promise to stop an OR early, and this one throws on a non-array.
  if jsonb_array_length(p_lines) < 2 then
    raise exception using message = 'LEDGER_INVALID', detail = jsonb_build_object('reason', 'arguments')::text;
  end if;
  -- One store per posting: a store's VENDOR_PAYABLE is made on its first posting, and two postings each making two
  -- stores' accounts in opposite order could deadlock.
  if (select count(distinct value->>'storeId') from jsonb_array_elements(p_lines)
       where value->>'account' = 'VENDOR_PAYABLE') > 1 then
    raise exception using message = 'LEDGER_INVALID', detail = jsonb_build_object('reason', 'stores')::text;
  end if;
  if p_order_id is not null and not exists (select 1 from public.orders where id = p_order_id) then
    raise exception using message = 'LEDGER_INVALID', detail = jsonb_build_object('reason', 'order')::text;
  end if;

  insert into public.ledger_transactions (kind, order_id, external_ref, idempotency_key)
  values (p_kind, p_order_id, p_external_ref, p_idempotency_key)
  on conflict (idempotency_key) do nothing
  returning id into v_id;
  if v_id is null then
    select * into v_existing from public.ledger_transactions where idempotency_key = p_idempotency_key;
    -- shortcut: a repeat is matched on kind and order, not line by line; compare the lines if a caller ever reuses a
    -- key with other amounts.
    if v_existing.kind is distinct from p_kind or v_existing.order_id is distinct from p_order_id then
      raise exception using message = 'LEDGER_KEY_REUSED',
        detail = jsonb_build_object('transactionId', v_existing.id)::text;
    end if;
    return v_existing.id;
  end if;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    if jsonb_typeof(v_line) is distinct from 'object'
       or not coalesce(v_line->>'account' = any (enum_range(null::public.ledger_account_type)::text[]), false)
       or not coalesce(v_line->>'direction' in ('DEBIT', 'CREDIT'), false)
       or jsonb_typeof(v_line->'amountPaise') is distinct from 'number' then
      raise exception using message = 'LEDGER_INVALID', detail = jsonb_build_object('reason', 'line', 'line', v_line)::text;
    end if;
    v_amount := (v_line->>'amountPaise')::numeric;
    -- At most ₹10 crore a line: far above any order, far below where a sum could overflow a bigint.
    if v_amount <> trunc(v_amount) or v_amount <= 0 or v_amount > 1000000000 then
      raise exception using message = 'LEDGER_INVALID', detail = jsonb_build_object('reason', 'amount', 'line', v_line)::text;
    end if;
    v_type := (v_line->>'account')::public.ledger_account_type;

    v_store_id := null;
    if v_type = 'VENDOR_PAYABLE' then
      if coalesce(v_line->>'storeId', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception using message = 'LEDGER_INVALID', detail = jsonb_build_object('reason', 'store', 'line', v_line)::text;
      end if;
      v_store_id := (v_line->>'storeId')::uuid;
      if not exists (select 1 from public.stores where id = v_store_id) then
        raise exception using message = 'LEDGER_INVALID', detail = jsonb_build_object('reason', 'store', 'line', v_line)::text;
      end if;
    elsif v_line ? 'storeId' then
      raise exception using message = 'LEDGER_INVALID', detail = jsonb_build_object('reason', 'store', 'line', v_line)::text;
    end if;

    -- A store's VENDOR_PAYABLE is made on its first posting; the platform's five exist already (see above).
    insert into public.ledger_accounts (type, store_id) values (v_type, v_store_id)
    on conflict (type, store_id) do nothing;
    select id into v_account_id from public.ledger_accounts
     where type = v_type and store_id is not distinct from v_store_id;

    insert into public.ledger_entries (transaction_id, account_id, direction, amount_paise)
    values (v_id, v_account_id, v_line->>'direction', v_amount::bigint);
    if v_line->>'direction' = 'DEBIT' then
      v_debits := v_debits + v_amount::bigint;
    else
      v_credits := v_credits + v_amount::bigint;
    end if;
  end loop;

  if v_debits <> v_credits then
    raise exception using message = 'LEDGER_UNBALANCED',
      detail = jsonb_build_object('debitPaise', v_debits, 'creditPaise', v_credits)::text;
  end if;
  return v_id;
end;
$$;

revoke execute on function public.post_journal(text, uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.post_journal(text, uuid, jsonb, text, text) to service_role;

-- Each account's totals, and its balance on its normal side: what clearing holds and fees cost (debit-normal), what
-- the platform owes or has earned (credit-normal). Materialised later only if it gets slow.
create view public.ledger_balances
with (security_invoker = true)
as
select
  a.id as account_id,
  a.type,
  a.store_id,
  coalesce(sum(e.amount_paise) filter (where e.direction = 'DEBIT'), 0)::bigint as debit_paise,
  coalesce(sum(e.amount_paise) filter (where e.direction = 'CREDIT'), 0)::bigint as credit_paise,
  (case when a.type in ('GATEWAY_CLEARING', 'GATEWAY_FEES') then 1 else -1 end)
    * coalesce(sum(case when e.direction = 'DEBIT' then e.amount_paise else -e.amount_paise end), 0)::bigint
    as balance_paise
from public.ledger_accounts a
left join public.ledger_entries e on e.account_id = a.id
group by a.id;

revoke all on table public.ledger_balances from public, anon, authenticated, service_role;
grant select on table public.ledger_balances to service_role;

-- What must always hold, one row per violation (none is healthy). The tests of every money function call it at the
-- end, and the reconciler runs it nightly (P5 PR 21).
--   UNBALANCED_TRANSACTION  debits ≠ credits, or fewer than two entries
--   NEGATIVE_BALANCE        CUSTOMER_FUNDS or REFUNDS_PAYABLE below zero: more paid out than was ever held
--   ORDER_FUNDS_MISMATCH    an order with postings holds the wrong amount for its state: all of its total while the
--                           kitchen still owes it, nothing once it is settled, refunded or never placed
create function public.ledger_integrity()
returns table (violation text, ref_id uuid, detail jsonb)
language sql
stable
set search_path = ''
as $$
  select 'UNBALANCED_TRANSACTION', t.id,
         jsonb_build_object('debitPaise', coalesce(sum(e.amount_paise) filter (where e.direction = 'DEBIT'), 0),
                            'creditPaise', coalesce(sum(e.amount_paise) filter (where e.direction = 'CREDIT'), 0),
                            'entries', count(e.id))
    from public.ledger_transactions t
    left join public.ledger_entries e on e.transaction_id = t.id
   group by t.id
  having count(e.id) < 2
      or coalesce(sum(e.amount_paise) filter (where e.direction = 'DEBIT'), 0)
         <> coalesce(sum(e.amount_paise) filter (where e.direction = 'CREDIT'), 0)
  union all
  select 'NEGATIVE_BALANCE', b.account_id, jsonb_build_object('type', b.type, 'balancePaise', b.balance_paise)
    from public.ledger_balances b
   where b.type in ('CUSTOMER_FUNDS', 'REFUNDS_PAYABLE') and b.balance_paise < 0
  union all
  select 'ORDER_FUNDS_MISMATCH', o.id,
         jsonb_build_object('status', o.status, 'heldPaise', h.held_paise, 'expectedPaise', x.expected_paise)
    from (
      select t.order_id,
             coalesce(sum(case e.direction when 'CREDIT' then e.amount_paise else -e.amount_paise end)
                      filter (where a.type = 'CUSTOMER_FUNDS'), 0) as held_paise
        from public.ledger_transactions t
        join public.ledger_entries e on e.transaction_id = t.id
        join public.ledger_accounts a on a.id = e.account_id
       where t.order_id is not null
       group by t.order_id
    ) h
    join public.orders o on o.id = h.order_id
    cross join lateral (
      select case when o.status in ('AWAITING_ACCEPTANCE', 'PLACED', 'PREPARING', 'READY') then o.total_paise else 0 end
               as expected_paise
    ) x
   where h.held_paise <> x.expected_paise;
$$;

revoke execute on function public.ledger_integrity() from public, anon, authenticated;
grant execute on function public.ledger_integrity() to service_role;

-- Which database this is, so a demo reset can refuse production (the user, 30 November 2026). Only the owner writes
-- it: supabase/seed.sql gives a local or CI database its row, staging gets its row by hand once
-- (docs/DEPLOYMENT.md), and production never has one. 'production' is not even a value it can hold.
create table public.database_environment (
  name text primary key check (name in ('local', 'staging'))
);
alter table public.database_environment enable row level security;
revoke all on table public.database_environment from public, anon, authenticated, service_role;
grant select on table public.database_environment to service_role;

-- The demo reset now wipes the ledger with the orders it points at (a truncate of orders is refused while anything
-- references them), and only where database_environment says this is not production: with the secret key alone,
-- nobody can wipe production's orders or its money. CREATE OR REPLACE keeps its grants (service_role only).
create or replace function public.reset_demo_orders()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.database_environment) then
    raise exception using message = 'DEMO_RESET_REFUSED',
      hint = 'This database is not marked local or staging (public.database_environment), so it is treated as production.';
  end if;
  -- The only way past the ledger's truncate guards: as their owner, inside this one transaction.
  alter table public.ledger_entries disable trigger ledger_entries_no_truncate;
  alter table public.ledger_transactions disable trigger ledger_transactions_no_truncate;
  truncate public.ledger_entries, public.ledger_transactions, public.ledger_accounts,
    public.order_item_modifiers, public.order_items, public.orders restart identity;
  insert into public.ledger_accounts (type)
  select t from unnest(enum_range(null::public.ledger_account_type)) as t where t <> 'VENDOR_PAYABLE';
  alter table public.ledger_entries enable trigger ledger_entries_no_truncate;
  alter table public.ledger_transactions enable trigger ledger_transactions_no_truncate;
end;
$$;

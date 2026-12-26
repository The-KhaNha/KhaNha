-- The prep list groups its notes: run_prep_list also answers note_groups, the lines' notes by trimmed text (case as
-- written) as [{note, quantity, tokens}], most quantity first; tokens are those orders' pickup tokens. `notes` stays
-- for the deployed client. A changed return type needs a drop; the grants are restated.
drop function public.run_prep_list(uuid, uuid, public.order_status[]);

create function public.run_prep_list(p_store_id uuid, p_run_id uuid, p_statuses public.order_status[])
returns table (menu_item_id uuid, name text, quantity integer, options jsonb, notes text[], note_groups jsonb)
language sql
stable
set search_path = ''
as $$
  with lines as (
    select oi.id, oi.menu_item_id, oi.name, oi.quantity, oi.note, o.id as order_id, o.pickup_token,
           nullif(btrim(oi.note, E' \t\r\n'), '') as trimmed
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
     where o.store_id = p_store_id and o.window_run_id = p_run_id and o.status = any (p_statuses)
  ),
  options as (
    select l.menu_item_id, m.group_name, m.option_name, sum(l.quantity)::integer as quantity
      from lines l
      join public.order_item_modifiers m on m.order_item_id = l.id
     group by l.menu_item_id, m.group_name, m.option_name
  ),
  noted as (
    select l.menu_item_id, l.trimmed, sum(l.quantity)::integer as quantity
      from lines l
     where l.trimmed is not null
     group by l.menu_item_id, l.trimmed
  ),
  -- Once per order, however many of its lines say it. A token repeats across business days: each order keeps its own.
  tokens as (
    select distinct l.menu_item_id, l.trimmed, l.order_id, l.pickup_token
      from lines l
     where l.trimmed is not null and l.pickup_token is not null
  )
  select l.menu_item_id,
         min(l.name),
         sum(l.quantity)::integer,
         coalesce((
           select jsonb_agg(jsonb_build_object('group', op.group_name, 'name', op.option_name, 'quantity', op.quantity))
             from options op
            where op.menu_item_id = l.menu_item_id
         ), '[]'::jsonb),
         coalesce(array_agg(l.note order by l.id) filter (where l.note is not null), '{}'),
         coalesce((
           select jsonb_agg(jsonb_build_object(
                    'note', n.trimmed,
                    'quantity', n.quantity,
                    -- By length first: A-999 comes before A-1000.
                    'tokens', coalesce((
                      select jsonb_agg(t.pickup_token order by length(t.pickup_token), t.pickup_token)
                        from tokens t
                       where t.menu_item_id = n.menu_item_id and t.trimmed = n.trimmed
                    ), '[]'::jsonb)
                  ) order by n.quantity desc, n.trimmed)
             from noted n
            where n.menu_item_id = l.menu_item_id
         ), '[]'::jsonb)
    from lines l
   group by l.menu_item_id;
$$;

revoke execute on function public.run_prep_list(uuid, uuid, public.order_status[]) from public, anon, authenticated;
grant execute on function public.run_prep_list(uuid, uuid, public.order_status[]) to service_role;

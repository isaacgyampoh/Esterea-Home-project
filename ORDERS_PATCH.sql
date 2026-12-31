-- ════════════════════════════════════════════════════════════════
-- ESTEREA — ORDERS & STOCK PATCH
-- 1. adjust_stock(): one atomic stock change, so two tills (or a till and
--    a restock) can never overwrite each other's numbers.
-- 2. Online orders are priced by the database, not the browser. The
--    browser's prices and total are ignored and recomputed from products,
--    promos and wholesale rules, and stock is checked before saving.
-- 3. The browser can no longer rewrite an order's items, total or
--    verification flag after it is placed.
-- 4. confirm_order_payment(): used by the Paystack webhook to mark an
--    order verified and take its items out of stock, exactly once.
--
-- RUN THIS *AFTER* deploying the matching app code (the storefront must
-- be sending product ids with each item). The app falls back to the old
-- behaviour while these functions are missing, so the order is:
--   1) push to main and let Vercel deploy
--   2) run this file
--   3) redeploy the webhook: supabase functions deploy paystack-webhook --no-verify-jwt
-- Safe to run more than once.
-- Run in: https://supabase.com/dashboard/project/tgdtjfquwbtvfsdnvvgm/sql/new
-- ════════════════════════════════════════════════════════════════

alter table products        add column if not exists variant_label text default '';
alter table products        add column if not exists variants jsonb default '[]';
alter table whatsapp_orders add column if not exists payment_verified boolean default false;
-- true once this order's items have left stock, so a cancellation knows
-- whether there is anything to put back
alter table whatsapp_orders add column if not exists stock_taken boolean default false;

-- ─── 1. Atomic stock change ───
-- p_variant null/'' = plain product; otherwise the named variant, and the
-- product's total quantity is recomputed from its variants.
-- Returns the product's new total quantity (null if the product is gone).
create or replace function adjust_stock(p_id uuid, p_variant text, p_delta int)
returns int
language plpgsql security definer set search_path = public as $$
declare v jsonb; newq int;
begin
  select coalesce(variants, '[]'::jsonb) into v from products where id = p_id for update;
  if not found then return null; end if;

  if coalesce(p_variant, '') = '' or jsonb_array_length(v) = 0 then
    update products set quantity = greatest(0, coalesce(quantity, 0) + p_delta)
    where id = p_id returning quantity into newq;
    return newq;
  end if;

  select coalesce(jsonb_agg(
           case when e->>'name' = p_variant
                then jsonb_set(e, '{quantity}', to_jsonb(greatest(0, coalesce(round((e->>'quantity')::numeric)::int, 0) + p_delta)))
                else e end
           order by ord), '[]'::jsonb)
    into v
    from jsonb_array_elements(v) with ordinality as t(e, ord);

  update products
     set variants = v,
         quantity = (select coalesce(sum(coalesce(round((e->>'quantity')::numeric)::int, 0)), 0) from jsonb_array_elements(v) e)
   where id = p_id
  returning quantity into newq;
  return newq;
end $$;

grant execute on function adjust_stock(uuid, text, int) to anon;

-- ─── 2. Price every online order in the database ───
-- Deliberately NOT security definer: current_user must be the caller's
-- role (anon for the storefront) for the check below to work.
create or replace function price_order()
returns trigger
language plpgsql set search_path = public as $$
declare
  it jsonb; p products%rowtype; q int; prod_qty int; stock int;
  unit numeric; promo_price numeric; priced jsonb := '[]'::jsonb; sub numeric := 0;
begin
  -- Only orders coming from the public storefront are repriced; anything
  -- written by the service role or from the SQL editor is trusted.
  if current_user not in ('anon', 'authenticated') then return new; end if;

  if new.items is null or jsonb_typeof(new.items) <> 'array' or jsonb_array_length(new.items) = 0 then
    raise exception 'Your cart is empty.';
  end if;

  for it in select * from jsonb_array_elements(new.items) loop
    if coalesce(it->>'id', '') = '' then
      raise exception 'Your cart is out of date. Please refresh the page and try again.';
    end if;
    q := coalesce(round((it->>'qty')::numeric)::int, 0);
    if q < 1 then raise exception 'Invalid quantity for %.', coalesce(it->>'name', 'an item'); end if;

    select * into p from products where id = (it->>'id')::uuid and coalesce(visible, true);
    if not found then
      raise exception '% is no longer available. Please remove it from your cart.', coalesce(it->>'name', 'An item');
    end if;

    -- stock: per variant when the product has variants
    if coalesce(it->>'variant', '') <> '' and jsonb_array_length(coalesce(p.variants, '[]'::jsonb)) > 0 then
      select coalesce(round((e->>'quantity')::numeric)::int, 0) into stock
        from jsonb_array_elements(p.variants) e where e->>'name' = it->>'variant' limit 1;
      if stock is null then raise exception '% (%) is no longer available.', p.name, it->>'variant'; end if;
    else
      stock := coalesce(p.quantity, 0);
    end if;
    if q > stock then
      raise exception 'Only % of % left in stock.', stock, p.name || coalesce(' (' || nullif(it->>'variant', '') || ')', '');
    end if;

    -- unit price: active promo, else list price; wholesale applies when the
    -- whole order holds at least the minimum of this product (any variants)
    select min(price) into promo_price from promos where product_id = p.id and end_date > now();
    unit := coalesce(promo_price, p.price, 0);
    select coalesce(sum(round((x->>'qty')::numeric)::int), 0) into prod_qty
      from jsonb_array_elements(new.items) x where x->>'id' = it->>'id';
    if coalesce(p.wholesale_price, 0) > 0 and coalesce(p.wholesale_min_qty, 0) > 0 and prod_qty >= p.wholesale_min_qty then
      unit := least(unit, p.wholesale_price);
    end if;

    priced := priced || jsonb_build_array(it || jsonb_build_object('price', unit, 'qty', q));
    sub := sub + unit * q;
  end loop;

  new.items            := priced;
  new.subtotal         := sub;
  new.delivery_fee     := 0;
  new.total            := sub;
  new.status           := 'Pending';
  new.paid_at          := null;
  new.payment_verified := false;
  new.stock_taken      := false;
  return new;
end $$;

drop trigger if exists price_order on whatsapp_orders;
create trigger price_order before insert on whatsapp_orders
  for each row execute function price_order();

-- ─── 3. Lock what was charged once the order exists ───
-- A column-level REVOKE has no effect while the table-level UPDATE grant
-- stands, which is why WEBHOOK_SETUP.sql's revoke never protected
-- payment_verified. A trigger does.
create or replace function guard_order_update()
returns trigger
language plpgsql as $$
begin
  if current_user not in ('anon', 'authenticated') then return new; end if;
  if new.items            is distinct from old.items
  or new.subtotal         is distinct from old.subtotal
  or new.delivery_fee     is distinct from old.delivery_fee
  or new.total            is distinct from old.total
  or new.paystack_ref     is distinct from old.paystack_ref
  or new.payment_verified is distinct from old.payment_verified
  or new.stock_taken      is distinct from old.stock_taken then
    raise exception 'Order amounts and payment verification cannot be changed.';
  end if;
  return new;
end $$;

drop trigger if exists guard_order_update on whatsapp_orders;
create trigger guard_order_update before update on whatsapp_orders
  for each row execute function guard_order_update();

-- ─── 4. Webhook: verify payment and take stock, exactly once ───
-- Returns: 'ok' | 'already' | 'unknown' | 'underpaid'
create or replace function confirm_order_payment(p_ref text, p_amount_minor bigint)
returns text
language plpgsql security definer set search_path = public as $$
declare o whatsapp_orders%rowtype; it jsonb;
begin
  select * into o from whatsapp_orders where paystack_ref = p_ref for update;
  if not found then return 'unknown'; end if;
  if coalesce(o.payment_verified, false) then return 'already'; end if;
  if p_amount_minor < round(coalesce(o.total, 0) * 100) then return 'underpaid'; end if;

  update whatsapp_orders
     set status = case when status in ('Completed', 'Cancelled') then status else 'Paid' end,
         paid_at = coalesce(paid_at, now()),
         payment_verified = true,
         stock_taken = true
   where id = o.id;

  for it in select * from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) loop
    if coalesce(it->>'id', '') <> '' then
      perform adjust_stock((it->>'id')::uuid, nullif(it->>'variant', ''), -coalesce(round((it->>'qty')::numeric)::int, 0));
    end if;
  end loop;
  return 'ok';
end $$;

-- Only the webhook (service role) may call this.
revoke all on function confirm_order_payment(text, bigint) from public, anon, authenticated;
grant execute on function confirm_order_payment(text, bigint) to service_role;

-- ─── Verify ───
--   select adjust_stock(id, null, 0) from products limit 1;  -- returns its quantity, unchanged
--   select tgname from pg_trigger where tgrelid = 'whatsapp_orders'::regclass and not tgisinternal;
--     -- expect: price_order, guard_order_update

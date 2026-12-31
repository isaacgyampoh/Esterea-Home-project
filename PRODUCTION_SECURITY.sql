-- ════════════════════════════════════════════════════════════════
-- ESTEREA — PRODUCTION SECURITY (supersedes SECURITY_PATCH.sql)
--
-- Before this, the public anon key that ships in every browser could read
-- and write every table: orders, customers, staff PINs, the admin password,
-- cost prices, stock. This file makes the database enforce access:
--
--   • Staff sign in through the pos-auth Edge Function, which checks the
--     password/PIN server-side and returns a real Supabase session whose
--     app_metadata (writable only by the service role) carries the role.
--   • The admin password and staff PINs are stored only as bcrypt hashes.
--   • Row level security: shoppers (anon) can read the public catalogue,
--     place orders and book services — nothing else. Admin tables need a
--     signed-in, active staff member; managers for catalogue/staff changes.
--   • Stock changes and POS sales go through functions that check the role,
--     and record_sale() is idempotent: a retried sale is never saved or
--     deducted twice.
--
-- Prerequisites: ORDERS_PATCH.sql (this file redefines some of its
-- functions) and the pos-auth function deployed. Safe to run again.
-- ════════════════════════════════════════════════════════════════

create extension if not exists pgcrypto with schema extensions;

-- ─── 0. Columns ───
alter table products add column if not exists barcode text;
create index if not exists products_barcode_idx on products (barcode) where barcode is not null and barcode <> '';
alter table staff    add column if not exists pin_hash text;

-- ─── 1. Who is calling ───
-- pos_staff_id / pos_role live in app_metadata, which only the service role
-- (the pos-auth function) can write. A staff member's role and active flag
-- are read live from the staff table, so deactivating someone takes effect
-- on their next request, not when their token expires.
create or replace function pos_role() returns text
language sql stable security definer set search_path = public as $$
  select case
    when auth.jwt() -> 'app_metadata' ->> 'pos_role' = 'Admin' then 'Admin'
    when auth.jwt() -> 'app_metadata' ->> 'pos_staff_id' is not null then
      (select s.role from staff s
        where s.id = (auth.jwt() -> 'app_metadata' ->> 'pos_staff_id')::uuid
          and coalesce(s.active, true))
    else null
  end
$$;
create or replace function is_staff()   returns boolean language sql stable as $$ select pos_role() is not null $$;
create or replace function is_manager() returns boolean language sql stable as $$ select coalesce(pos_role() in ('Admin', 'Owner', 'Manager'), false) $$;
-- true for requests from the public site or a signed-in user (not the SQL
-- editor or the service role) — used by triggers that must not trust them
create or replace function from_client() returns boolean language sql stable as $$
  select coalesce(auth.jwt() ->> 'role', '') in ('anon', 'authenticated')
$$;

-- ─── 2. Credentials: hashes only ───
insert into settings (key, value)
select 'admin_password_hash', extensions.crypt(value, extensions.gen_salt('bf', 10))
  from settings where key = 'admin_password' and value is not null and value <> ''
on conflict (key) do nothing;
delete from settings where key = 'admin_password';

update staff set pin_hash = extensions.crypt(pin, extensions.gen_salt('bf', 8)), pin = null
 where pin is not null and pin <> '';

-- The Staff page still writes `pin`; this hashes it on the way in and
-- refuses a PIN another active member already uses.
create or replace function hash_staff_pin() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if new.pin is not null and new.pin <> '' then
    if new.pin !~ '^\d{4,6}$' then raise exception 'PIN must be 4-6 digits'; end if;
    if exists (select 1 from staff s where s.id is distinct from new.id and s.pin_hash is not null
                 and s.pin_hash = crypt(new.pin, s.pin_hash)) then
      raise exception 'That PIN is already used by another staff member';
    end if;
    new.pin_hash := crypt(new.pin, gen_salt('bf', 8));
  end if;
  new.pin := null;
  return new;
end $$;
drop trigger if exists hash_staff_pin on staff;
create trigger hash_staff_pin before insert or update on staff for each row execute function hash_staff_pin();

alter table staff drop column if exists has_pin;
alter table staff add column has_pin boolean generated always as (pin_hash is not null) stored;

-- Called only by pos-auth (service role). Returns the matching identity.
create or replace function check_credential(cred text)
returns table (kind text, staff_id uuid, role text, name text)
language plpgsql security definer set search_path = public, extensions as $$
declare h text;
begin
  select value into h from settings where key = 'admin_password_hash';
  if h is not null and crypt(cred, h) = h then
    return query select 'admin'::text, null::uuid, 'Admin'::text, 'Admin'::text; return;
  end if;
  if cred ~ '^\d{4,6}$' then
    return query select 'staff'::text, s.id, coalesce(s.role, 'Cashier'), s.name from staff s
      where coalesce(s.active, true) and s.pin_hash is not null and s.pin_hash = crypt(cred, s.pin_hash) limit 1;
  end if;
end $$;
revoke all on function check_credential(text) from public, anon, authenticated;
grant execute on function check_credential(text) to service_role;

create or replace function set_admin_password(new_pw text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if pos_role() is distinct from 'Admin' then raise exception 'Only the admin can change the admin password' using errcode = '42501'; end if;
  if length(coalesce(new_pw, '')) < 10 then raise exception 'Use at least 10 characters'; end if;
  insert into settings (key, value) values ('admin_password_hash', crypt(new_pw, gen_salt('bf', 10)))
  on conflict (key) do update set value = excluded.value;
end $$;
revoke all on function set_admin_password(text) from public, anon;
grant execute on function set_admin_password(text) to authenticated;

create or replace function pin_taken(p text, excl uuid default null) returns boolean
language sql security definer set search_path = public, extensions as $$
  select is_manager() and exists (select 1 from staff s where s.pin_hash is not null
    and s.pin_hash = crypt(p, s.pin_hash) and (excl is null or s.id <> excl))
$$;
revoke all on function pin_taken(text, uuid) from public, anon;
grant execute on function pin_taken(text, uuid) to authenticated;

-- old login path from SECURITY_PATCH.sql: gone, sign-in is pos-auth only
drop function if exists verify_login(text);

-- ─── 3. Sign-in plumbing (service role only) ───
create table if not exists pos_identities (
  key text primary key,                -- 'admin' or 'staff:<uuid>'
  user_id uuid not null,
  email text not null,
  secret text not null,                -- random, never leaves the server
  created_at timestamptz default now()
);
create table if not exists login_attempts (
  id bigserial primary key,
  ip text,
  ok boolean not null,
  at timestamptz not null default now()
);
create index if not exists login_attempts_at_idx on login_attempts (at);
alter table pos_identities enable row level security;
alter table login_attempts enable row level security;
revoke all on pos_identities, login_attempts from anon, authenticated;

-- 10 failures per address per 15 minutes; 60 failures overall locks PIN
-- guessing for everyone until the window passes.
create or replace function pos_login_allowed(p_ip text) returns boolean
language sql security definer set search_path = public as $$
  select (select count(*) from login_attempts where not ok and ip = p_ip and at > now() - interval '15 minutes') < 10
     and (select count(*) from login_attempts where not ok and at > now() - interval '15 minutes') < 60
$$;
create or replace function pos_login_record(p_ip text, p_ok boolean) returns void
language sql security definer set search_path = public as $$
  delete from login_attempts where at < now() - interval '2 days';
  insert into login_attempts (ip, ok) values (p_ip, p_ok);
$$;
revoke all on function pos_login_allowed(text), pos_login_record(text, boolean) from public, anon, authenticated;
grant execute on function pos_login_allowed(text), pos_login_record(text, boolean) to service_role;

-- ─── 4. Stock: only staff, only through these ───
-- _adjust_stock is ORDERS_PATCH's adjust_stock body, callable only from
-- other functions; adjust_stock becomes a role-checked wrapper.
do $$ begin
  if exists (select 1 from pg_proc where proname = 'adjust_stock') and not exists (select 1 from pg_proc where proname = '_adjust_stock') then
    alter function adjust_stock(uuid, text, int) rename to _adjust_stock;
  end if;
end $$;
revoke all on function _adjust_stock(uuid, text, int) from public, anon, authenticated;

create or replace function adjust_stock(p_id uuid, p_variant text, p_delta int) returns int
language plpgsql security definer set search_path = public as $$
begin
  if not is_staff() then raise exception 'Sign in to change stock' using errcode = '42501'; end if;
  return _adjust_stock(p_id, p_variant, p_delta);
end $$;
revoke all on function adjust_stock(uuid, text, int) from public, anon;
grant execute on function adjust_stock(uuid, text, int) to authenticated;

-- confirm_order_payment (webhook) must use the internal version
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
         paid_at = coalesce(paid_at, now()), payment_verified = true, stock_taken = true
   where id = o.id;
  for it in select * from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) loop
    if coalesce(it->>'id', '') <> '' then
      perform _adjust_stock((it->>'id')::uuid, nullif(it->>'variant', ''), -coalesce(round((it->>'qty')::numeric)::int, 0));
    end if;
  end loop;
  return 'ok';
end $$;
revoke all on function confirm_order_payment(text, bigint) from public, anon, authenticated;
grant execute on function confirm_order_payment(text, bigint) to service_role;

-- ─── 5. POS sales: exactly once ───
-- The till generates the sale id before the first attempt and reuses it on
-- every retry, so a lost response or double tap can never save the sale or
-- take its stock twice. Insert and stock change are one transaction.
create or replace function record_sale(p_sale jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare new_id uuid; it jsonb;
begin
  if not is_staff() then raise exception 'Sign in to record a sale' using errcode = '42501'; end if;
  if coalesce(p_sale->>'id', '') = '' then raise exception 'Sale id missing'; end if;

  insert into sales (id, receipt_no, date, items, subtotal, discount, total, profit, payment,
                     customer_name, customer_phone, staff_id, staff_name, voided)
  values ((p_sale->>'id')::uuid, p_sale->>'receipt_no', coalesce((p_sale->>'date')::timestamptz, now()),
          coalesce(p_sale->'items', '[]'::jsonb), coalesce((p_sale->>'subtotal')::numeric, 0),
          coalesce((p_sale->>'discount')::numeric, 0), coalesce((p_sale->>'total')::numeric, 0),
          coalesce((p_sale->>'profit')::numeric, 0), coalesce(p_sale->>'payment', 'Cash'),
          p_sale->>'customer_name', p_sale->>'customer_phone', nullif(p_sale->>'staff_id', '')::uuid,
          p_sale->>'staff_name', false)
  on conflict (id) do nothing
  returning id into new_id;

  if new_id is null then return 'duplicate'; end if;
  for it in select * from jsonb_array_elements(coalesce(p_sale->'items', '[]'::jsonb)) loop
    if coalesce(it->>'id', '') <> '' then
      perform _adjust_stock((it->>'id')::uuid, nullif(it->>'variant', ''), -coalesce(round((it->>'qty')::numeric)::int, 0));
    end if;
  end loop;
  return 'created';
end $$;
revoke all on function record_sale(jsonb) from public, anon;
grant execute on function record_sale(jsonb) to authenticated;

create or replace function void_sale(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare its jsonb; it jsonb;
begin
  if not is_staff() then raise exception 'Sign in to void a sale' using errcode = '42501'; end if;
  update sales set voided = true where id = p_id and not coalesce(voided, false) returning items into its;
  if not found then return 'already'; end if;
  for it in select * from jsonb_array_elements(coalesce(its, '[]'::jsonb)) loop
    if coalesce(it->>'id', '') <> '' then
      perform _adjust_stock((it->>'id')::uuid, nullif(it->>'variant', ''), coalesce(round((it->>'qty')::numeric)::int, 0));
    end if;
  end loop;
  return 'voided';
end $$;
revoke all on function void_sale(uuid) from public, anon;
grant execute on function void_sale(uuid) to authenticated;

-- ─── 6. Online orders: priced and guarded by the database ───
-- Same rules as ORDERS_PATCH.sql, but security definer (so the public key
-- never needs to read cost prices) and keyed on the request's JWT role.
create or replace function price_order() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  it jsonb; p products%rowtype; q int; prod_qty int; stock int;
  unit numeric; promo_price numeric; priced jsonb := '[]'::jsonb; sub numeric := 0;
begin
  if not from_client() then return new; end if;
  if new.items is null or jsonb_typeof(new.items) <> 'array' or jsonb_array_length(new.items) = 0 then
    raise exception 'Your cart is empty.';
  end if;
  for it in select * from jsonb_array_elements(new.items) loop
    if coalesce(it->>'id', '') = '' then raise exception 'Your cart is out of date. Please refresh the page and try again.'; end if;
    q := coalesce(round((it->>'qty')::numeric)::int, 0);
    if q < 1 then raise exception 'Invalid quantity for %.', coalesce(it->>'name', 'an item'); end if;
    select * into p from products where id = (it->>'id')::uuid and coalesce(visible, true);
    if not found then raise exception '% is no longer available. Please remove it from your cart.', coalesce(it->>'name', 'An item'); end if;
    if coalesce(it->>'variant', '') <> '' and jsonb_array_length(coalesce(p.variants, '[]'::jsonb)) > 0 then
      select coalesce(round((e->>'quantity')::numeric)::int, 0) into stock
        from jsonb_array_elements(p.variants) e where e->>'name' = it->>'variant' limit 1;
      if stock is null then raise exception '% (%) is no longer available.', p.name, it->>'variant'; end if;
    else
      stock := coalesce(p.quantity, 0);
    end if;
    if q > stock then raise exception 'Only % of % left in stock.', stock, p.name || coalesce(' (' || nullif(it->>'variant', '') || ')', ''); end if;
    select min(price) into promo_price from promos where product_id = p.id and end_date > now();
    unit := coalesce(promo_price, p.price, 0);
    select coalesce(sum(round((x->>'qty')::numeric)::int), 0) into prod_qty
      from jsonb_array_elements(new.items) x where x->>'id' = it->>'id';
    if coalesce(p.wholesale_price, 0) > 0 and coalesce(p.wholesale_min_qty, 0) > 0 and prod_qty >= p.wholesale_min_qty then
      unit := least(unit, p.wholesale_price);
    end if;
    priced := priced || jsonb_build_array(jsonb_build_object('id', p.id, 'variant', nullif(it->>'variant', ''),
                'name', coalesce(it->>'name', p.name), 'price', unit, 'qty', q));
    sub := sub + unit * q;
  end loop;
  new.items := priced; new.subtotal := sub; new.delivery_fee := 0; new.total := sub;
  new.status := 'Pending'; new.paid_at := null; new.payment_verified := false; new.stock_taken := false;
  return new;
end $$;
drop trigger if exists price_order on whatsapp_orders;
create trigger price_order before insert on whatsapp_orders for each row execute function price_order();

create or replace function guard_order_update() returns trigger
language plpgsql as $$
begin
  if not from_client() then return new; end if;
  if new.items is distinct from old.items or new.subtotal is distinct from old.subtotal
  or new.delivery_fee is distinct from old.delivery_fee or new.total is distinct from old.total
  or new.paystack_ref is distinct from old.paystack_ref or new.payment_verified is distinct from old.payment_verified
  or new.stock_taken is distinct from old.stock_taken then
    raise exception 'Order amounts and payment verification cannot be changed.';
  end if;
  return new;
end $$;
drop trigger if exists guard_order_update on whatsapp_orders;
create trigger guard_order_update before update on whatsapp_orders for each row execute function guard_order_update();

-- What the shopper will be charged. Needs the order's Paystack reference,
-- which only the browser that placed it knows.
create or replace function order_quote(p_order_no text, p_ref text) returns numeric
language sql stable security definer set search_path = public as $$
  select total from whatsapp_orders where order_no = p_order_no and paystack_ref = p_ref
$$;
-- After the Paystack popup reports success. Unverified until the webhook
-- confirms it; only moves Pending → Paid, and only with the reference.
create or replace function client_mark_paid(p_order_no text, p_ref text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update whatsapp_orders set status = 'Paid', paid_at = coalesce(paid_at, now())
   where order_no = p_order_no and paystack_ref = p_ref and status = 'Pending';
  return found;
end $$;
-- Track Order: status of a phone number's recent orders, no address or notes
create or replace function track_orders(p_phone text)
returns table (order_no text, total numeric, status text, items jsonb, date timestamptz)
language sql stable security definer set search_path = public as $$
  select o.order_no, o.total, o.status,
         (select coalesce(jsonb_agg(jsonb_build_object('name', i->>'name', 'qty', i->'qty')), '[]'::jsonb)
            from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) i),
         coalesce(o.date, o.created_at)
    from whatsapp_orders o
   where length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) >= 9
     and o.customer_phone in (p_phone, '+' || p_phone)
   order by coalesce(o.date, o.created_at) desc limit 10
$$;
grant execute on function order_quote(text, text), client_mark_paid(text, text), track_orders(text) to anon, authenticated;

-- ─── 7. Row level security ───
do $$
declare r record;
begin
  for r in select tablename, policyname from pg_policies where schemaname = 'public' and tablename in
    ('products','promos','services','sales','whatsapp_orders','customers','expenses','refunds',
     'stock_adjustments','staff','settings','service_bookings')
  loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

alter table products          enable row level security;
alter table promos            enable row level security;
alter table services          enable row level security;
alter table sales             enable row level security;
alter table whatsapp_orders   enable row level security;
alter table customers         enable row level security;
alter table expenses          enable row level security;
alter table refunds           enable row level security;
alter table stock_adjustments enable row level security;
alter table staff             enable row level security;
alter table settings          enable row level security;
alter table service_bookings  enable row level security;

-- catalogue: everyone reads what is visible, staff read all, managers write
create policy "catalogue read"   on products for select using (coalesce(visible, true) or is_staff());
create policy "catalogue write"  on products for all    using (is_manager()) with check (is_manager());
create policy "promos read"      on promos   for select using (true);
create policy "promos write"     on promos   for all    using (is_manager()) with check (is_manager());
create policy "services read"    on services for select using (coalesce(visible, true) or is_staff());
create policy "services write"   on services for all    using (is_manager()) with check (is_manager());

-- shoppers may place an order and book a service; staff manage them
create policy "orders place"     on whatsapp_orders for insert with check (true);
create policy "orders staff"     on whatsapp_orders for select using (is_staff());
create policy "orders update"    on whatsapp_orders for update using (is_staff()) with check (is_staff());
create policy "orders delete"    on whatsapp_orders for delete using (is_manager());
create policy "bookings place"   on service_bookings for insert with check (coalesce(status, 'New') = 'New');
create policy "bookings staff"   on service_bookings for select using (is_staff());
create policy "bookings update"  on service_bookings for update using (is_staff()) with check (is_staff());
create policy "bookings delete"  on service_bookings for delete using (is_manager());

-- staff-only tables
create policy "sales staff"      on sales             for select using (is_staff());
create policy "sales insert"     on sales             for insert with check (is_staff());
create policy "sales update"     on sales             for update using (is_staff()) with check (is_staff());
create policy "customers staff"  on customers         for all    using (is_staff()) with check (is_staff());
create policy "refunds staff"    on refunds           for all    using (is_staff()) with check (is_staff());
create policy "adjust staff"     on stock_adjustments for all    using (is_staff()) with check (is_staff());
create policy "expenses manager" on expenses          for all    using (is_manager()) with check (is_manager());
create policy "staff list"       on staff             for select using (is_staff());
create policy "staff manage"     on staff             for all    using (is_manager()) with check (is_manager());
-- settings: no policies — reachable only through the functions above

-- Defence in depth: the public key has no table rights beyond the above
revoke all on sales, customers, expenses, refunds, stock_adjustments, staff, settings from anon;
revoke all on whatsapp_orders, service_bookings from anon;
grant insert on whatsapp_orders, service_bookings to anon;
revoke all on products from anon;
grant select (id, name, category, description, image, price, quantity, variant_label, variants,
              visible, wholesale_price, wholesale_min_qty, barcode, created_at) on products to anon;
-- a column revoke does nothing while the table-wide grant stands, so
-- replace the table-wide SELECT with the safe columns
revoke select on staff from authenticated;
grant select (id, name, role, phone, active, created_at, has_pin) on staff to authenticated;
grant execute on function generate_wa_order_no() to anon, authenticated;

-- backup tables from the dummy-data cleanup are never public
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename like 'backup\_%' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ─── Verify (run as the public key) ───
--   set local role anon; set local request.jwt.claims = '{"role":"anon"}';
--   select count(*) from sales;            -- ERROR: permission denied
--   select cost_price from products;       -- ERROR: permission denied
--   select id, name, price from products;  -- works

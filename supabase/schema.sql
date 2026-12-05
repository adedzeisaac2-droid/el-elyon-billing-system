-- =====================================================================
-- El-Elyon Learning Centre - Fees & Bills Portal
-- Supabase / PostgreSQL schema
-- ---------------------------------------------------------------------
-- Run this whole file once in the Supabase SQL Editor of a fresh project.
-- It creates every table, the balances view, helper functions (including
-- parent_login), Row Level Security policies, storage buckets and seed data.
-- It is written to be safely re-runnable (idempotent) where practical.
-- =====================================================================

create extension if not exists "pgcrypto";

-- =====================================================================
-- 1. TABLES
-- =====================================================================

-- Staff profiles. One row per Supabase Auth user, carrying the role.
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null default '',
  email       text,
  role        text not null check (role in ('admin', 'accountant', 'hr')),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);
-- Keeps older installs in sync.
alter table public.profiles add column if not exists email text;

-- Single-row configuration table (id is always 1).
create table if not exists public.school_settings (
  id                    int primary key default 1 check (id = 1),
  school_name           text not null default 'El-Elyon Learning Centre',
  address               text not null default 'Hwidiem, Asante Akim North, Ghana',
  phone                 text not null default '',
  motto                 text not null default '',
  logo_url              text,
  current_academic_year text not null default '2026/2027',
  current_term          text not null default 'Term 1' check (current_term in ('Term 1', 'Term 2', 'Term 3')),
  receipt_footer_text   text not null default 'Thank you for your payment.',
  currency_symbol       text not null default 'GH₵',
  allow_overpayment     boolean not null default false,
  next_receipt_number   integer not null default 1,
  created_at            timestamptz not null default now()
);

create table if not exists public.classes (
  id          serial primary key,
  name        text not null unique,
  sort_order  integer not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.fee_items (
  id            serial primary key,
  name          text not null,
  amount        numeric(12, 2) not null default 0 check (amount >= 0),
  term          text not null default 'Term 1',
  academic_year text not null default '2026/2027',
  class_id      integer references public.classes (id) on delete set null, -- null = all classes
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);
create index if not exists fee_items_lookup_idx on public.fee_items (academic_year, term, class_id);

create table if not exists public.parents (
  id             serial primary key,
  full_name      text not null,
  -- Stored as text on purpose so leading zeros are preserved.
  contact_number text not null unique,
  created_at     timestamptz not null default now()
);

create table if not exists public.students (
  id               serial primary key,
  first_name       text not null,
  last_name        text not null,
  class_id         integer references public.classes (id) on delete set null,
  photo_url        text,
  parent_id        integer references public.parents (id) on delete set null,
  admission_number text not null unique,
  date_enrolled    date not null default current_date,
  is_active        boolean not null default true,
  created_at       timestamptz not null default now()
);
create index if not exists students_class_idx  on public.students (class_id);
create index if not exists students_parent_idx on public.students (parent_id);
create index if not exists students_name_idx   on public.students (lower(last_name), lower(first_name));

create table if not exists public.bills (
  id            serial primary key,
  student_id    integer not null references public.students (id) on delete cascade,
  term          text not null,
  academic_year text not null,
  total_amount  numeric(12, 2) not null default 0 check (total_amount >= 0),
  created_at    timestamptz not null default now(),
  unique (student_id, term, academic_year)
);
create index if not exists bills_period_idx on public.bills (academic_year, term);

create table if not exists public.bill_items (
  id          serial primary key,
  bill_id     integer not null references public.bills (id) on delete cascade,
  fee_item_id integer references public.fee_items (id) on delete set null,
  description text not null,
  amount      numeric(12, 2) not null default 0 check (amount >= 0)
);
create index if not exists bill_items_bill_idx on public.bill_items (bill_id);

create table if not exists public.payments (
  id             serial primary key,
  student_id     integer not null references public.students (id) on delete cascade,
  bill_id        integer references public.bills (id) on delete set null,
  amount         numeric(12, 2) not null check (amount > 0),
  payment_date   date not null default current_date,
  payment_method text not null default 'cash' check (payment_method in ('cash', 'bank', 'momo_manual', 'other')),
  reference      text,
  recorded_by    uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now()
);
create index if not exists payments_student_idx on public.payments (student_id);
create index if not exists payments_date_idx    on public.payments (payment_date);
create index if not exists payments_method_idx  on public.payments (payment_method);

create table if not exists public.receipts (
  id             serial primary key,
  payment_id     integer not null unique references public.payments (id) on delete cascade,
  receipt_number text not null unique,
  issued_at      timestamptz not null default now(),
  issued_by      uuid references public.profiles (id) on delete set null
);
create index if not exists receipts_number_idx on public.receipts (receipt_number);

-- =====================================================================
-- 2. BALANCES VIEW
--    Every screen reads balances from here so the numbers always agree.
--    security_invoker = true makes the view respect the caller's RLS.
-- =====================================================================
create or replace view public.student_balances
with (security_invoker = true) as
select
  s.id                                            as student_id,
  s.admission_number,
  (s.first_name || ' ' || s.last_name)            as student_name,
  s.first_name,
  s.last_name,
  s.class_id,
  c.name                                          as class_name,
  s.photo_url,
  s.parent_id,
  s.is_active,
  coalesce(b.total_billed, 0)                     as total_billed,
  coalesce(p.total_paid, 0)                       as total_paid,
  coalesce(b.total_billed, 0) - coalesce(p.total_paid, 0) as balance
from public.students s
left join public.classes c on c.id = s.class_id
left join (
  select student_id, sum(total_amount) as total_billed
  from public.bills group by student_id
) b on b.student_id = s.id
left join (
  select student_id, sum(amount) as total_paid
  from public.payments group by student_id
) p on p.student_id = s.id;

-- =====================================================================
-- 3. HELPER FUNCTIONS
-- =====================================================================

-- Returns the role of the current user if their profile is active.
create or replace function public.current_role_name()
returns text
language sql stable security definer set search_path = public
as $$
  select role from public.profiles where id = auth.uid() and is_active = true;
$$;

create or replace function public.is_active_staff()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and is_active = true);
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((select role from public.profiles where id = auth.uid() and is_active = true) = 'admin', false);
$$;

create or replace function public.is_accountant_or_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((select role from public.profiles where id = auth.uid() and is_active = true) in ('admin', 'accountant'), false);
$$;

-- Suggests the next admission number, e.g. ELC-2026-0001.
create or replace function public.next_admission_number()
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_year text := to_char(now(), 'YYYY');
  v_seq  integer;
begin
  select coalesce(max(nullif(regexp_replace(admission_number, '^ELC-\d{4}-', ''), '')::int), 0) + 1
    into v_seq
  from public.students
  where admission_number ~ ('^ELC-' || v_year || '-\d+$');
  return 'ELC-' || v_year || '-' || lpad(v_seq::text, 4, '0');
end;
$$;

-- Automatically issues a receipt whenever a payment is inserted.
create or replace function public.create_receipt_for_payment()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_num     integer;
  v_receipt text;
begin
  update public.school_settings
     set next_receipt_number = next_receipt_number + 1
   where id = 1
  returning next_receipt_number - 1 into v_num;

  if v_num is null then
    v_num := 1;
  end if;

  v_receipt := 'RCP-' || to_char(now(), 'YYYY') || '-' || lpad(v_num::text, 6, '0');

  insert into public.receipts (payment_id, receipt_number, issued_by)
  values (new.id, v_receipt, new.recorded_by);

  return new;
end;
$$;

drop trigger if exists trg_create_receipt on public.payments;
create trigger trg_create_receipt
  after insert on public.payments
  for each row execute function public.create_receipt_for_payment();

-- Creates an accountant / HR / admin account from the frontend.
-- Runs as the function owner so it can write to the auth schema, but it first
-- verifies that the caller is an active administrator.
--
-- NOTE: writing to auth.users/auth.identities depends on the Supabase Auth
-- schema version. If this raises an error on your project, create the user
-- from Dashboard -> Authentication -> Users instead and then set the profile
-- row's role/is_active (the app's Users page will still list and manage it).
create or replace function public.admin_create_staff(
  p_email     text,
  p_password  text,
  p_full_name text,
  p_role      text
)
returns uuid
language plpgsql security definer set search_path = public, auth, extensions
as $$
declare
  v_id uuid := gen_random_uuid();
begin
  if not public.is_admin() then
    raise exception 'Only administrators may create staff accounts.';
  end if;
  if p_role not in ('admin', 'accountant', 'hr') then
    raise exception 'Invalid role.';
  end if;
  if length(coalesce(p_password, '')) < 6 then
    raise exception 'The password must be at least 6 characters.';
  end if;
  if exists (select 1 from auth.users where lower(email) = lower(p_email)) then
    raise exception 'An account with this email already exists.';
  end if;

  insert into auth.users (
    id, instance_id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data
  )
  values (
    v_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
    lower(p_email), crypt(p_password, gen_salt('bf')),
    now(), now(), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('full_name', p_full_name)
  );

  insert into auth.identities (
    id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
  )
  values (
    gen_random_uuid(), v_id,
    jsonb_build_object('sub', v_id::text, 'email', lower(p_email)),
    'email', lower(p_email), now(), now(), now()
  );

  insert into public.profiles (id, full_name, email, role, is_active)
  values (v_id, p_full_name, lower(p_email), p_role, true);

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- parent_login: the only entry point for parents.
-- SECURITY DEFINER so it can read data that RLS keeps away from "anon".
-- It verifies the ward's full name AND the parent contact number, then
-- returns ONLY that parent's wards (never the whole student list).
-- NOTE (security): a per-ward PIN or an SMS one-time code is recommended
-- later for stronger parent authentication.
-- ---------------------------------------------------------------------
create or replace function public.parent_login(ward_name text, contact text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_parent_id integer;
  v_wards     jsonb;
begin
  if ward_name is null or contact is null
     or length(trim(ward_name)) = 0 or length(trim(contact)) = 0 then
    return '[]'::jsonb;
  end if;

  select p.id into v_parent_id
  from public.parents p
  where p.contact_number = trim(contact)
  limit 1;

  if v_parent_id is null then
    return '[]'::jsonb;
  end if;

  -- The entered name must belong to one of this parent's wards.
  if not exists (
    select 1
    from public.students s
    where s.parent_id = v_parent_id
      and lower(trim(s.first_name || ' ' || s.last_name)) = lower(trim(ward_name))
  ) then
    return '[]'::jsonb;
  end if;

  select coalesce(jsonb_agg(ward order by ward ->> 'full_name'), '[]'::jsonb)
  into v_wards
  from (
    select jsonb_build_object(
      'id', s.id,
      'first_name', s.first_name,
      'last_name', s.last_name,
      'full_name', s.first_name || ' ' || s.last_name,
      'class_name', c.name,
      'admission_number', s.admission_number,
      'photo_url', s.photo_url,
      'is_active', s.is_active,
      'total_billed', coalesce(b.total_billed, 0),
      'total_paid', coalesce(pp.total_paid, 0),
      'balance', coalesce(b.total_billed, 0) - coalesce(pp.total_paid, 0),
      'payments', coalesce(hist.payments, '[]'::jsonb)
    ) as ward
    from public.students s
    left join public.classes c on c.id = s.class_id
    left join (
      select student_id, sum(total_amount) as total_billed
      from public.bills group by student_id
    ) b on b.student_id = s.id
    left join (
      select student_id, sum(amount) as total_paid
      from public.payments group by student_id
    ) pp on pp.student_id = s.id
    left join (
      select pay.student_id,
             jsonb_agg(
               jsonb_build_object(
                 'amount', pay.amount,
                 'payment_date', pay.payment_date,
                 'payment_method', pay.payment_method,
                 'reference', pay.reference,
                 'receipt_number', r.receipt_number,
                 'term', bl.term,
                 'academic_year', bl.academic_year
               )
               order by pay.payment_date desc, pay.id desc
             ) as payments
      from public.payments pay
      left join public.receipts r on r.payment_id = pay.id
      left join public.bills bl on bl.id = pay.bill_id
      group by pay.student_id
    ) hist on hist.student_id = s.id
    where s.parent_id = v_parent_id
      and s.is_active = true
  ) sub;

  return coalesce(v_wards, '[]'::jsonb);
end;
$$;

-- =====================================================================
-- 4. ROW LEVEL SECURITY
-- =====================================================================
alter table public.profiles        enable row level security;
alter table public.school_settings enable row level security;
alter table public.classes         enable row level security;
alter table public.fee_items       enable row level security;
alter table public.parents         enable row level security;
alter table public.students        enable row level security;
alter table public.bills           enable row level security;
alter table public.bill_items      enable row level security;
alter table public.payments        enable row level security;
alter table public.receipts        enable row level security;

-- ---- profiles ------------------------------------------------------
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());

drop policy if exists profiles_admin_write on public.profiles;
create policy profiles_admin_write on public.profiles
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---- school_settings ----------------------------------------------
drop policy if exists settings_read on public.school_settings;
create policy settings_read on public.school_settings
  for select to anon, authenticated using (true);

drop policy if exists settings_admin_write on public.school_settings;
create policy settings_admin_write on public.school_settings
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ---- classes -------------------------------------------------------
drop policy if exists classes_read on public.classes;
create policy classes_read on public.classes
  for select to authenticated using (public.is_active_staff());

drop policy if exists classes_admin_write on public.classes;
create policy classes_admin_write on public.classes
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---- fee_items -----------------------------------------------------
drop policy if exists fee_items_read on public.fee_items;
create policy fee_items_read on public.fee_items
  for select to authenticated using (public.is_active_staff());

drop policy if exists fee_items_admin_write on public.fee_items;
create policy fee_items_admin_write on public.fee_items
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---- parents -------------------------------------------------------
drop policy if exists parents_read on public.parents;
create policy parents_read on public.parents
  for select to authenticated using (public.is_active_staff());

drop policy if exists parents_admin_write on public.parents;
create policy parents_admin_write on public.parents
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---- students ------------------------------------------------------
drop policy if exists students_read on public.students;
create policy students_read on public.students
  for select to authenticated using (public.is_active_staff());

drop policy if exists students_admin_write on public.students;
create policy students_admin_write on public.students
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---- bills ---------------------------------------------------------
drop policy if exists bills_read on public.bills;
create policy bills_read on public.bills
  for select to authenticated using (public.is_active_staff());

drop policy if exists bills_admin_write on public.bills;
create policy bills_admin_write on public.bills
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---- bill_items ----------------------------------------------------
drop policy if exists bill_items_read on public.bill_items;
create policy bill_items_read on public.bill_items
  for select to authenticated using (public.is_active_staff());

drop policy if exists bill_items_admin_write on public.bill_items;
create policy bill_items_admin_write on public.bill_items
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---- payments ------------------------------------------------------
drop policy if exists payments_read on public.payments;
create policy payments_read on public.payments
  for select to authenticated using (public.is_active_staff());

drop policy if exists payments_insert on public.payments;
create policy payments_insert on public.payments
  for insert to authenticated with check (public.is_accountant_or_admin());

-- Accountants may NOT update or delete payments; only admins may correct them.
drop policy if exists payments_admin_update on public.payments;
create policy payments_admin_update on public.payments
  for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists payments_admin_delete on public.payments;
create policy payments_admin_delete on public.payments
  for delete to authenticated using (public.is_admin());

-- ---- receipts ------------------------------------------------------
drop policy if exists receipts_read on public.receipts;
create policy receipts_read on public.receipts
  for select to authenticated using (public.is_active_staff());

drop policy if exists receipts_insert on public.receipts;
create policy receipts_insert on public.receipts
  for insert to authenticated with check (public.is_accountant_or_admin());

drop policy if exists receipts_admin_write on public.receipts;
create policy receipts_admin_write on public.receipts
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- =====================================================================
-- 5. STORAGE BUCKETS
-- =====================================================================
insert into storage.buckets (id, name, public)
values ('student-photos', 'student-photos', true)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('school-assets', 'school-assets', true)
on conflict (id) do nothing;

drop policy if exists "public read media" on storage.objects;
create policy "public read media" on storage.objects
  for select to anon, authenticated
  using (bucket_id in ('student-photos', 'school-assets'));

drop policy if exists "admin insert media" on storage.objects;
create policy "admin insert media" on storage.objects
  for insert to authenticated
  with check (bucket_id in ('student-photos', 'school-assets') and public.is_admin());

drop policy if exists "admin update media" on storage.objects;
create policy "admin update media" on storage.objects
  for update to authenticated
  using (bucket_id in ('student-photos', 'school-assets') and public.is_admin());

drop policy if exists "admin delete media" on storage.objects;
create policy "admin delete media" on storage.objects
  for delete to authenticated
  using (bucket_id in ('student-photos', 'school-assets') and public.is_admin());

-- =====================================================================
-- 6. GRANTS (RLS still gates every row)
-- =====================================================================
grant usage on schema public to anon, authenticated;
grant select on public.school_settings to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.parent_login(text, text) to anon, authenticated;
grant execute on function public.next_admission_number() to authenticated;
grant execute on function public.admin_create_staff(text, text, text, text) to authenticated;

-- =====================================================================
-- 7. SEED DATA
-- =====================================================================
insert into public.classes (name, sort_order) values
  ('Nursery', 1), ('KG 1', 2), ('KG 2', 3),
  ('Basic 1', 4), ('Basic 2', 5), ('Basic 3', 6),
  ('Basic 4', 7), ('Basic 5', 8), ('Basic 6', 9)
on conflict (name) do nothing;

insert into public.school_settings (id, school_name, address, phone, motto, current_academic_year, current_term, receipt_footer_text, currency_symbol, allow_overpayment, next_receipt_number)
values (1, 'El-Elyon Learning Centre', 'Hwidiem, Asante Akim North, Ghana', '', 'Knowledge, Discipline, Service', '2026/2027', 'Term 1', 'Thank you for your payment.', 'GH₵', false, 1)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- Create the FIRST administrator (run after creating the auth user):
--
--   1. Supabase dashboard -> Authentication -> Users -> "Add user"
--      (email + password, tick "Auto Confirm User").
--   2. Copy the new user's UUID and run:
--
--      insert into public.profiles (id, full_name, role)
--      values ('PASTE-UUID-HERE', 'System Administrator', 'admin')
--      on conflict (id) do update set role = 'admin', is_active = true;
--
--   Optional shortcut: if you prefer SQL, the line below creates a login
--   with email admin@el-elyon.test and password ChangeMe123! .
--
--   insert into auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at, aud, role)
--   values (gen_random_uuid(), 'admin@el-elyon.test', crypt('ChangeMe123!', gen_salt('bf')), now(), now(), now(), 'authenticated', 'authenticated');
--   -- then link the generated id into public.profiles as shown above.
-- ---------------------------------------------------------------------

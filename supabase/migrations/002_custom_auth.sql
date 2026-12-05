-- =====================================================================
-- El-Elyon Learning Centre - 002_custom_auth_fixed.sql
-- Custom username/password login + session tokens + role-checked functions.
--
-- CHANGES IN THIS VERSION (compared with the first 002_custom_auth.sql)
--  * verify_session() returns jsonb. All admin/role checks now read it as jsonb.
--    Affected: set_staff_active, delete_staff, delete_student, delete_fee_item,
--    upsert_bill, delete_payment, admin_delete_storage_object,
--    list_bill_items, get_student_payments_total.
--  * payments.recorded_by and receipts.issued_by point at profiles, but staff now
--    live in staff_users. New columns recorded_by_staff_id and issued_by_staff_id
--    point at staff_users. Old columns and their foreign keys are kept.
--  * record_payment writes recorded_by_staff_id (recorded_by is left NULL).
--  * list_payments reads the recorder's name from recorded_by_staff_id.
--  * get_debtors filters by academic year and term by default.
--    Pass p_cumulative = true for the all-time balance.
--  * Old get_debtors signature is dropped (a function, not a table).
--
-- SAFETY
--  * No DROP TABLE, no TRUNCATE, no top-level DELETE.
--  * DELETE statements exist only inside functions that check the admin role.
--  * No anon delete policy on storage.objects.
--
-- PREREQUISITES (checked below; the script stops if these are missing)
--  * schema.sql has already been run.
--  * public.next_admission_number() exists.
--  * public.student_balances view exists.
--
-- SECURITY NOTE
--  The anon key is public. Anyone who has it can upload or replace files in the
--  school-assets and student-photos buckets, because storage cannot check our custom
--  session. Deletes are admin-only through admin_delete_storage_object().
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. PREREQUISITE CHECKS (stop before changing anything if missing)
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'next_admission_number'
  ) then
    raise exception 'Missing function public.next_admission_number(). Run schema.sql first.';
  end if;

  if not exists (
    select 1 from information_schema.views
    where table_schema = 'public' and table_name = 'student_balances'
  ) then
    raise exception 'Missing view public.student_balances. Run schema.sql first.';
  end if;
end $$;

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1. STAFF USERS, SESSIONS, NEW STAFF COLUMNS
-- ---------------------------------------------------------------------
create table if not exists public.staff_users (
  id            uuid primary key default gen_random_uuid(),
  username      text not null unique,
  full_name     text not null default '',
  role          text not null check (role in ('admin', 'accountant', 'hr')),
  password_hash text not null,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);

create table if not exists public.sessions (
  token      text primary key,
  user_id    uuid references public.staff_users(id) on delete cascade,
  role       text not null check (role in ('admin','accountant','hr','parent')),
  parent_id  integer references public.parents(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '12 hours')
);
create index if not exists sessions_user_idx on public.sessions(user_id);
create index if not exists sessions_parent_idx on public.sessions(parent_id);
create index if not exists sessions_expires_idx on public.sessions(expires_at);

-- Staff who recorded a payment or issued a receipt (old columns are kept).
alter table public.payments
  add column if not exists recorded_by_staff_id uuid references public.staff_users(id) on delete set null;
alter table public.receipts
  add column if not exists issued_by_staff_id uuid references public.staff_users(id) on delete set null;

-- One bill per student, term and year. upsert_bill relies on this.
create unique index if not exists bills_student_term_year_uidx
  on public.bills(student_id, term, academic_year);

alter table public.school_settings
  add column if not exists hero_photo_url text;

-- ---------------------------------------------------------------------
-- 2. SESSION HELPERS (verify_session returns jsonb)
-- ---------------------------------------------------------------------
create or replace function public.verify_session(p_token text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v record;
begin
  if p_token is null or length(trim(p_token)) = 0 then
    return null;
  end if;

  select s.user_id, s.role, s.parent_id, u.full_name, u.is_active
    into v
  from public.sessions s
  left join public.staff_users u on u.id = s.user_id
  where s.token = p_token and s.expires_at > now()
  limit 1;

  if not found then
    return null;
  end if;

  if v.role in ('admin','accountant','hr') then
    if v.user_id is null or v.is_active is not true then
      return null;
    end if;
    return jsonb_build_object(
      'user_id', v.user_id,
      'role', v.role,
      'full_name', v.full_name,
      'parent_id', null
    );
  end if;

  if v.role = 'parent' and v.parent_id is not null then
    return jsonb_build_object(
      'user_id', null,
      'role', 'parent',
      'full_name', null,
      'parent_id', v.parent_id
    );
  end if;

  return null;
end;
$$;

create or replace function public._require_role(p_token text, p_roles text[])
returns table(user_id uuid, role text, full_name text)
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
begin
  v := public.verify_session(p_token);
  if v is null or not ((v->>'role') = any(p_roles)) then
    raise exception 'Not authorized.';
  end if;
  return query select
    nullif(v->>'user_id','')::uuid,
    (v->>'role')::text,
    coalesce(v->>'full_name','')::text;
end;
$$;

create or replace function public._require_staff(p_token text)
returns table(user_id uuid, role text, full_name text)
language plpgsql security definer set search_path = public
as $$
begin
  return query select * from public._require_role(p_token, array['admin','accountant','hr']);
end;
$$;

-- ---------------------------------------------------------------------
-- 3. ONE-TIME ADMIN SETUP AND STAFF LOGIN
-- ---------------------------------------------------------------------
create or replace function public.staff_exists()
returns boolean
language sql security definer set search_path = public
as $$
  select exists (select 1 from public.staff_users);
$$;

create or replace function public.setup_admin(p_username text, p_password text, p_full_name text)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_user public.staff_users%rowtype;
  v_token text;
begin
  if exists (select 1 from public.staff_users) then
    raise exception 'Setup already completed.';
  end if;
  if length(trim(coalesce(p_username,''))) < 3 then
    raise exception 'Username must be at least 3 characters.';
  end if;
  if length(coalesce(p_password,'')) < 6 then
    raise exception 'Password must be at least 6 characters.';
  end if;

  insert into public.staff_users (username, full_name, role, password_hash, is_active)
  values (lower(trim(p_username)), trim(coalesce(p_full_name,'')), 'admin',
          crypt(p_password, gen_salt('bf')), true)
  returning * into v_user;

  v_token := encode(gen_random_bytes(32), 'hex');
  insert into public.sessions(token, user_id, role, expires_at)
  values (v_token, v_user.id, 'admin', now() + interval '12 hours');

  return jsonb_build_object('token', v_token, 'role', v_user.role,
    'full_name', v_user.full_name, 'user_id', v_user.id, 'username', v_user.username);
end;
$$;

create or replace function public.login_staff(p_username text, p_password text)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_user public.staff_users%rowtype;
  v_token text;
begin
  if p_username is null or p_password is null then
    raise exception 'Invalid username or password';
  end if;

  select * into v_user from public.staff_users
  where username = lower(trim(p_username)) limit 1;

  if not found or v_user.is_active is not true then
    raise exception 'Invalid username or password';
  end if;
  if v_user.password_hash <> crypt(p_password, v_user.password_hash) then
    raise exception 'Invalid username or password';
  end if;

  v_token := encode(gen_random_bytes(32), 'hex');
  insert into public.sessions(token, user_id, role, expires_at)
  values (v_token, v_user.id, v_user.role, now() + interval '12 hours');

  return jsonb_build_object('token', v_token, 'role', v_user.role,
    'full_name', v_user.full_name, 'user_id', v_user.id, 'username', v_user.username);
end;
$$;

create or replace function public.logout(p_token text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  update public.sessions set expires_at = now() where token = p_token;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. PARENT LOGIN AND PARENT DATA
-- ---------------------------------------------------------------------
create or replace function public._parent_wards_payload(p_parent_id integer)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_wards jsonb;
begin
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
               ) order by pay.payment_date desc, pay.id desc
             ) as payments
      from public.payments pay
      left join public.receipts r on r.payment_id = pay.id
      left join public.bills bl on bl.id = pay.bill_id
      group by pay.student_id
    ) hist on hist.student_id = s.id
    where s.parent_id = p_parent_id
      and s.is_active = true
  ) sub;

  return coalesce(v_wards, '[]'::jsonb);
end;
$$;

create or replace function public.login_parent(p_ward_name text, p_contact text)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_parent_id integer;
  v_token text;
begin
  if p_ward_name is null or p_contact is null
     or length(trim(p_ward_name)) = 0 or length(trim(p_contact)) = 0 then
    raise exception 'Name or contact number not found';
  end if;

  select p.id into v_parent_id
  from public.parents p
  where p.contact_number = trim(p_contact)
  limit 1;

  if v_parent_id is null then
    raise exception 'Name or contact number not found';
  end if;

  if not exists (
    select 1 from public.students s
    where s.parent_id = v_parent_id
      and lower(trim(s.first_name || ' ' || s.last_name)) = lower(trim(p_ward_name))
  ) then
    raise exception 'Name or contact number not found';
  end if;

  v_token := encode(gen_random_bytes(32), 'hex');
  insert into public.sessions(token, user_id, role, parent_id, expires_at)
  values (v_token, null, 'parent', v_parent_id, now() + interval '12 hours');

  return jsonb_build_object(
    'token', v_token,
    'role', 'parent',
    'parent_id', v_parent_id,
    'wards', public._parent_wards_payload(v_parent_id)
  );
end;
$$;

create or replace function public.get_my_wards(p_token text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') <> 'parent' then
    raise exception 'Not authorized.';
  end if;
  return jsonb_build_object('wards', public._parent_wards_payload((v->>'parent_id')::integer));
end;
$$;

-- ---------------------------------------------------------------------
-- 5. STAFF ACCOUNT MANAGEMENT (admin only)
-- ---------------------------------------------------------------------
create or replace function public.list_staff(p_token text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_rows jsonb;
begin
  perform 1 from public._require_role(p_token, array['admin']);
  select coalesce(jsonb_agg(row_to_json(t) order by t.created_at), '[]'::jsonb)
    into v_rows
  from (
    select id, username, full_name, role, is_active, created_at
    from public.staff_users order by created_at asc
  ) t;
  return v_rows;
end;
$$;

create or replace function public.create_staff(p_token text, p_username text, p_password text, p_full_name text, p_role text)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v_user public.staff_users%rowtype;
begin
  perform 1 from public._require_role(p_token, array['admin']);
  if p_role not in ('admin','accountant','hr') then
    raise exception 'Invalid role.';
  end if;
  if length(trim(coalesce(p_username,''))) < 3 then
    raise exception 'Username must be at least 3 characters.';
  end if;
  if length(coalesce(p_password,'')) < 6 then
    raise exception 'Password must be at least 6 characters.';
  end if;
  if exists (select 1 from public.staff_users where username = lower(trim(p_username))) then
    raise exception 'A user with this username already exists.';
  end if;

  insert into public.staff_users(username, full_name, role, password_hash, is_active)
  values (lower(trim(p_username)), trim(coalesce(p_full_name,'')), p_role,
          crypt(p_password, gen_salt('bf')), true)
  returning * into v_user;

  return jsonb_build_object('id', v_user.id, 'username', v_user.username, 'role', v_user.role);
end;
$$;

create or replace function public.update_staff(p_token text, p_user_id uuid, p_full_name text, p_role text, p_password text default null)
returns void
language plpgsql security definer set search_path = public, extensions
as $$
begin
  perform 1 from public._require_role(p_token, array['admin']);
  if p_role not in ('admin','accountant','hr') then
    raise exception 'Invalid role.';
  end if;
  if p_password is not null and length(p_password) > 0 and length(p_password) < 6 then
    raise exception 'Password must be at least 6 characters.';
  end if;
  if not exists (select 1 from public.staff_users where id = p_user_id) then
    raise exception 'User not found.';
  end if;
  if p_role <> 'admin' and (select role from public.staff_users where id = p_user_id) = 'admin' then
    if (select count(*) from public.staff_users where role='admin' and is_active=true and id <> p_user_id) = 0 then
      raise exception 'There must be at least one active administrator.';
    end if;
  end if;

  update public.staff_users
     set full_name = trim(coalesce(p_full_name,'')),
         role = p_role,
         password_hash = case
           when p_password is not null and length(p_password) >= 6 then crypt(p_password, gen_salt('bf'))
           else password_hash
         end
   where id = p_user_id;
end;
$$;

create or replace function public.set_staff_active(p_token text, p_user_id uuid, p_active boolean)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
  v_admin uuid;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') <> 'admin' then
    raise exception 'Not allowed';
  end if;
  v_admin := (v->>'user_id')::uuid;

  if v_admin = p_user_id and p_active = false then
    raise exception 'You cannot deactivate your own account.';
  end if;
  if p_active = false and (select role from public.staff_users where id = p_user_id) = 'admin' then
    if (select count(*) from public.staff_users where role='admin' and is_active=true and id <> p_user_id) = 0 then
      raise exception 'There must be at least one active administrator.';
    end if;
  end if;

  update public.staff_users set is_active = p_active where id = p_user_id;
  if p_active = false then
    delete from public.sessions where user_id = p_user_id;
  end if;
end;
$$;

create or replace function public.delete_staff(p_token text, p_user_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
  v_admin uuid;
  v_role text;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') <> 'admin' then
    raise exception 'Not allowed';
  end if;
  v_admin := (v->>'user_id')::uuid;

  if v_admin = p_user_id then
    raise exception 'You cannot delete your own account.';
  end if;
  select role into v_role from public.staff_users where id = p_user_id;
  if v_role = 'admin' then
    if (select count(*) from public.staff_users where role='admin' and id <> p_user_id) = 0 then
      raise exception 'There must be at least one active administrator.';
    end if;
  end if;
  delete from public.staff_users where id = p_user_id; -- sessions cascade
end;
$$;

-- ---------------------------------------------------------------------
-- 6. SETTINGS AND CLASSES
-- ---------------------------------------------------------------------
create or replace function public.get_public_settings()
returns jsonb
language sql security definer set search_path = public
as $$
  select to_jsonb(s) from public.school_settings s where id = 1;
$$;

create or replace function public.admin_save_settings(p_token text, p_patch jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_row public.school_settings%rowtype;
begin
  perform 1 from public._require_role(p_token, array['admin']);
  update public.school_settings set
    school_name = coalesce(p_patch->>'school_name', school_name),
    address = coalesce(p_patch->>'address', address),
    phone = coalesce(p_patch->>'phone', phone),
    motto = coalesce(p_patch->>'motto', motto),
    logo_url = case when p_patch ? 'logo_url' then nullif(p_patch->>'logo_url','') else logo_url end,
    hero_photo_url = case when p_patch ? 'hero_photo_url' then nullif(p_patch->>'hero_photo_url','') else hero_photo_url end,
    current_academic_year = coalesce(p_patch->>'current_academic_year', current_academic_year),
    current_term = coalesce(p_patch->>'current_term', current_term),
    receipt_footer_text = coalesce(p_patch->>'receipt_footer_text', receipt_footer_text),
    currency_symbol = coalesce(p_patch->>'currency_symbol', currency_symbol),
    allow_overpayment = coalesce((p_patch->>'allow_overpayment')::boolean, allow_overpayment)
  where id = 1
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.list_classes(p_token text, p_include_inactive boolean default false)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v jsonb;
begin
  perform 1 from public._require_staff(p_token);
  select coalesce(jsonb_agg(row_to_json(c) order by c.sort_order), '[]'::jsonb) into v
  from (select * from public.classes where (p_include_inactive or is_active=true) order by sort_order) c;
  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. STUDENTS
-- ---------------------------------------------------------------------
create or replace function public._upsert_parent(p_full_name text, p_contact text)
returns integer
language plpgsql security definer set search_path = public
as $$
declare v_id integer;
begin
  select id into v_id from public.parents where contact_number = trim(p_contact) limit 1;
  if v_id is null then
    insert into public.parents(full_name, contact_number)
    values (trim(p_full_name), trim(p_contact)) returning id into v_id;
  else
    update public.parents set full_name = trim(p_full_name) where id = v_id;
  end if;
  return v_id;
end;
$$;

create or replace function public.list_students(p_token text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v jsonb;
begin
  perform 1 from public._require_staff(p_token);
  select coalesce(jsonb_agg(row_to_json(t) order by t.last_name, t.first_name), '[]'::jsonb) into v
  from (
    select s.*, c.name as class_name, p.full_name as parent_name, p.contact_number as parent_contact
    from public.students s
    left join public.classes c on c.id = s.class_id
    left join public.parents p on p.id = s.parent_id
  ) t;
  return v;
end;
$$;

create or replace function public.get_student_detail(p_token text, p_student_id integer)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v jsonb;
begin
  perform 1 from public._require_staff(p_token);
  select to_jsonb(t) into v from (
    select s.*, c.name as class_name, p.full_name as parent_name, p.contact_number as parent_contact
    from public.students s
    left join public.classes c on c.id = s.class_id
    left join public.parents p on p.id = s.parent_id
    where s.id = p_student_id
  ) t;
  return v;
end;
$$;

create or replace function public.save_student(
  p_token text, p_student_id integer, p_first_name text, p_last_name text, p_class_id integer,
  p_admission_number text, p_date_enrolled date, p_parent_name text, p_parent_contact text,
  p_photo_url text, p_is_active boolean default true
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_parent_id integer;
  v_id integer;
begin
  perform 1 from public._require_role(p_token, array['admin']);
  if length(trim(coalesce(p_first_name,'')))=0 or length(trim(coalesce(p_last_name,'')))=0 then
    raise exception 'First and last name are required.';
  end if;
  if trim(coalesce(p_parent_contact,'')) = '' then
    raise exception 'Parent contact number is required.';
  end if;
  v_parent_id := public._upsert_parent(p_parent_name, p_parent_contact);

  if p_student_id is null then
    insert into public.students(first_name,last_name,class_id,parent_id,admission_number,date_enrolled,photo_url,is_active)
    values (trim(p_first_name), trim(p_last_name), p_class_id, v_parent_id, trim(p_admission_number),
            coalesce(p_date_enrolled,current_date), nullif(p_photo_url,''), coalesce(p_is_active,true))
    returning id into v_id;
  else
    update public.students set
      first_name=trim(p_first_name), last_name=trim(p_last_name), class_id=p_class_id,
      parent_id=v_parent_id, admission_number=trim(p_admission_number),
      date_enrolled=coalesce(p_date_enrolled,date_enrolled),
      photo_url = case when p_photo_url is null then photo_url when p_photo_url = '' then null else p_photo_url end,
      is_active=coalesce(p_is_active,is_active)
    where id = p_student_id;
    v_id := p_student_id;
  end if;
  return jsonb_build_object('id', v_id);
end;
$$;

create or replace function public.delete_student(p_token text, p_student_id integer)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') <> 'admin' then
    raise exception 'Not allowed';
  end if;
  delete from public.students where id = p_student_id; -- cascades bills, payments, receipts
end;
$$;

create or replace function public.set_student_active(p_token text, p_student_id integer, p_active boolean)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  perform 1 from public._require_role(p_token, array['admin']);
  update public.students set is_active = p_active where id = p_student_id;
end;
$$;

create or replace function public.get_next_admission_number(p_token text)
returns text
language plpgsql security definer set search_path = public
as $$
begin
  perform 1 from public._require_staff(p_token);
  return public.next_admission_number();
end;
$$;

create or replace function public.get_balances(p_token text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v jsonb;
begin
  perform 1 from public._require_staff(p_token);
  select coalesce(jsonb_agg(row_to_json(b) order by b.student_name), '[]'::jsonb) into v
  from (select * from public.student_balances) b;
  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- 8. FEE ITEMS
-- ---------------------------------------------------------------------
create or replace function public.list_fee_items(p_token text, p_academic_year text default null, p_term text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v jsonb;
begin
  perform 1 from public._require_staff(p_token);
  select coalesce(jsonb_agg(row_to_json(t) order by t.name), '[]'::jsonb) into v
  from (
    select f.*, c.name as class_name
    from public.fee_items f left join public.classes c on c.id = f.class_id
    where (p_academic_year is null or f.academic_year = p_academic_year)
      and (p_term is null or f.term = p_term)
  ) t;
  return v;
end;
$$;

create or replace function public.save_fee_item(p_token text, p_id integer, p_name text, p_amount numeric, p_term text, p_academic_year text, p_class_id integer, p_is_active boolean)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v_id integer;
begin
  perform 1 from public._require_role(p_token, array['admin']);
  if p_id is null then
    insert into public.fee_items(name,amount,term,academic_year,class_id,is_active)
    values (trim(p_name), coalesce(p_amount,0), p_term, p_academic_year, p_class_id, coalesce(p_is_active,true))
    returning id into v_id;
  else
    update public.fee_items
       set name=trim(p_name), amount=coalesce(p_amount,0), term=p_term,
           academic_year=p_academic_year, class_id=p_class_id, is_active=coalesce(p_is_active,true)
     where id=p_id;
    v_id := p_id;
  end if;
  return jsonb_build_object('id', v_id);
end;
$$;

create or replace function public.delete_fee_item(p_token text, p_id integer)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') <> 'admin' then
    raise exception 'Not allowed';
  end if;
  delete from public.fee_items where id = p_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. BILLS
-- ---------------------------------------------------------------------
create or replace function public.list_bills(p_token text, p_academic_year text, p_term text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v jsonb;
begin
  perform 1 from public._require_role(p_token, array['admin','accountant']);
  select coalesce(jsonb_agg(row_to_json(t) order by t.id), '[]'::jsonb) into v
  from (
    select b.*, s.first_name, s.last_name, s.admission_number, c.name as class_name
    from public.bills b
    join public.students s on s.id = b.student_id
    left join public.classes c on c.id = s.class_id
    where b.academic_year = p_academic_year and b.term = p_term
  ) t;
  return v;
end;
$$;

create or replace function public.upsert_bill(p_token text, p_student_id integer, p_term text, p_academic_year text, p_total numeric, p_items jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_bill_id integer;
  v jsonb;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') <> 'admin' then
    raise exception 'Not allowed';
  end if;

  insert into public.bills(student_id, term, academic_year, total_amount)
  values (p_student_id, p_term, p_academic_year, coalesce(p_total,0))
  on conflict (student_id, term, academic_year)
  do update set total_amount = excluded.total_amount
  returning id into v_bill_id;

  delete from public.bill_items where bill_id = v_bill_id;
  insert into public.bill_items(bill_id, fee_item_id, description, amount)
  select v_bill_id,
         (it->>'fee_item_id')::integer,
         coalesce(it->>'description','Fee'),
         coalesce((it->>'amount')::numeric,0)
  from jsonb_array_elements(coalesce(p_items,'[]'::jsonb)) as it;

  return jsonb_build_object('id', v_bill_id);
end;
$$;

create or replace function public.list_bill_items(p_token text, p_bill_id integer)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') not in ('admin','accountant') then
    raise exception 'Not allowed';
  end if;
  return coalesce(
    (select jsonb_agg(to_jsonb(bi) order by bi.id) from public.bill_items bi where bi.bill_id = p_bill_id),
    '[]'::jsonb);
end;
$$;

create or replace function public.get_student_payments_total(p_token text, p_student_id integer)
returns numeric
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') not in ('admin','accountant','hr') then
    raise exception 'Not allowed';
  end if;
  return coalesce((select sum(amount) from public.payments where student_id = p_student_id), 0);
end;
$$;

-- ---------------------------------------------------------------------
-- 10. PAYMENTS
-- ---------------------------------------------------------------------
create or replace function public.list_payments(p_token text, p_from date default null, p_to date default null, p_student_id integer default null, p_method text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v jsonb;
begin
  perform 1 from public._require_role(p_token, array['admin','accountant','hr']);
  select coalesce(jsonb_agg(row_to_json(t) order by t.payment_date desc, t.id desc), '[]'::jsonb) into v
  from (
    select pay.*, r.receipt_number,
           s.first_name, s.last_name, s.admission_number,
           c.name as class_name,
           u.full_name as recorded_by_name
    from public.payments pay
    left join public.receipts r on r.payment_id = pay.id
    left join public.students s on s.id = pay.student_id
    left join public.classes c on c.id = s.class_id
    left join public.staff_users u on u.id = pay.recorded_by_staff_id
    where (p_from is null or pay.payment_date >= p_from)
      and (p_to is null or pay.payment_date <= p_to)
      and (p_student_id is null or pay.student_id = p_student_id)
      and (p_method is null or p_method = '' or pay.payment_method = p_method)
  ) t;
  return v;
end;
$$;

create or replace function public.record_payment(
  p_token text, p_student_id integer, p_amount numeric, p_payment_date date,
  p_payment_method text, p_reference text, p_academic_year text, p_term text
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid;
  v_bill_id integer;
  v_payment_id integer;
  v_receipt text;
  v_balance numeric;
  v_allow boolean;
begin
  select user_id into v_user from public._require_role(p_token, array['admin','accountant']) limit 1;

  select allow_overpayment into v_allow from public.school_settings where id = 1;
  select balance into v_balance from public.student_balances where student_id = p_student_id;
  if v_balance is null then raise exception 'Student not found.'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Enter an amount greater than zero.'; end if;
  if coalesce(v_allow,false) = false and p_amount > v_balance then
    raise exception 'Amount exceeds the outstanding balance.';
  end if;

  select id into v_bill_id from public.bills
   where student_id = p_student_id and academic_year = p_academic_year and term = p_term
   limit 1;

  insert into public.payments(student_id, bill_id, amount, payment_date, payment_method, reference, recorded_by_staff_id)
  values (p_student_id, v_bill_id, p_amount, coalesce(p_payment_date, current_date),
          coalesce(p_payment_method,'cash'), nullif(p_reference,''), v_user)
  returning id into v_payment_id;

  select receipt_number into v_receipt from public.receipts where payment_id = v_payment_id;
  return jsonb_build_object('payment_id', v_payment_id, 'receipt_number', v_receipt);
end;
$$;

create or replace function public.delete_payment(p_token text, p_payment_id integer)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') <> 'admin' then
    raise exception 'Not allowed';
  end if;
  delete from public.payments where id = p_payment_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 11. DEBTORS
--   Default: owed for the given academic year and term.
--   p_cumulative = true: all-time balance from student_balances.
-- ---------------------------------------------------------------------
drop function if exists public.get_debtors(text, text, text, numeric);

create or replace function public.get_debtors(
  p_token text,
  p_academic_year text default null,
  p_term text default null,
  p_min_balance numeric default 0,
  p_cumulative boolean default false
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v jsonb;
begin
  perform 1 from public._require_role(p_token, array['admin','accountant','hr']);

  select coalesce(jsonb_agg(row_to_json(t) order by t.class_sort, t.last_name, t.first_name), '[]'::jsonb) into v
  from (
    select
      s.id as student_id,
      s.admission_number,
      s.first_name,
      s.last_name,
      (s.first_name || ' ' || s.last_name) as student_name,
      s.class_id,
      c.name as class_name,
      coalesce(c.sort_order, 999) as class_sort,
      p.full_name as parent_name,
      p.contact_number as parent_contact,
      case
        when coalesce(p_cumulative,false) then coalesce(sb.balance, 0)
        else coalesce(tb.billed, 0) - coalesce(tp.paid, 0)
      end as balance
    from public.students s
    left join public.classes c on c.id = s.class_id
    left join public.parents p on p.id = s.parent_id
    left join public.student_balances sb on sb.student_id = s.id
    left join (
      select student_id, sum(total_amount) as billed
      from public.bills
      where (p_academic_year is null or academic_year = p_academic_year)
        and (p_term is null or term = p_term)
      group by student_id
    ) tb on tb.student_id = s.id
    left join (
      select pay.student_id, sum(pay.amount) as paid
      from public.payments pay
      join public.bills bl on bl.id = pay.bill_id
      where (p_academic_year is null or bl.academic_year = p_academic_year)
        and (p_term is null or bl.term = p_term)
      group by pay.student_id
    ) tp on tp.student_id = s.id
    where s.is_active = true
  ) t
  where t.balance > coalesce(p_min_balance, 0);

  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- 12. STORAGE DELETE (admin only) AND OWN PASSWORD
-- ---------------------------------------------------------------------
create or replace function public.change_own_password(p_token text, p_old_password text, p_new_password text)
returns void
language plpgsql security definer set search_path = public, extensions
as $$
declare
  v jsonb;
  v_user public.staff_users%rowtype;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'user_id') is null then
    raise exception 'Not authorized.';
  end if;
  select * into v_user from public.staff_users where id = (v->>'user_id')::uuid;
  if not found or v_user.is_active is not true then
    raise exception 'Not authorized.';
  end if;
  if v_user.password_hash <> crypt(p_old_password, v_user.password_hash) then
    raise exception 'Current password is incorrect.';
  end if;
  if length(coalesce(p_new_password,'')) < 6 then
    raise exception 'Password must be at least 6 characters.';
  end if;
  update public.staff_users set password_hash = crypt(p_new_password, gen_salt('bf')) where id = v_user.id;
end;
$$;

create or replace function public.admin_delete_storage_object(p_token text, p_bucket text, p_object_path text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') <> 'admin' then
    raise exception 'Not allowed';
  end if;
  if p_bucket not in ('school-assets', 'student-photos') then
    raise exception 'Bucket not allowed';
  end if;
  delete from storage.objects where bucket_id = p_bucket and name = p_object_path;
end;
$$;

-- ---------------------------------------------------------------------
-- 13. RLS: deny direct table access. The app uses only the functions above.
-- ---------------------------------------------------------------------
do $$
declare r record;
begin
  for r in select tablename from pg_tables where schemaname = 'public'
           and tablename in ('staff_users','sessions','profiles','school_settings','classes','fee_items',
                             'parents','students','bills','bill_items','payments','receipts')
  loop
    execute format('alter table public.%I enable row level security', r.tablename);
    execute format('drop policy if exists deny_all_anon_%I on public.%I', r.tablename, r.tablename);
    execute format('create policy deny_all_anon_%I on public.%I for all to anon using (false) with check (false)', r.tablename, r.tablename);
    execute format('drop policy if exists deny_all_auth_%I on public.%I', r.tablename, r.tablename);
    execute format('create policy deny_all_auth_%I on public.%I for all to authenticated using (false) with check (false)', r.tablename, r.tablename);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 14. GRANTS (functions check the token and role internally)
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated;

grant execute on function public.staff_exists() to anon, authenticated;
grant execute on function public.setup_admin(text,text,text) to anon, authenticated;
grant execute on function public.login_staff(text,text) to anon, authenticated;
grant execute on function public.login_parent(text,text) to anon, authenticated;
grant execute on function public.verify_session(text) to anon, authenticated;
grant execute on function public.logout(text) to anon, authenticated;
grant execute on function public.get_public_settings() to anon, authenticated;
grant execute on function public.get_my_wards(text) to anon, authenticated;
grant execute on function public.change_own_password(text,text,text) to anon, authenticated;

grant execute on function public.list_staff(text) to anon, authenticated;
grant execute on function public.create_staff(text,text,text,text,text) to anon, authenticated;
grant execute on function public.update_staff(text,uuid,text,text,text) to anon, authenticated;
grant execute on function public.set_staff_active(text,uuid,boolean) to anon, authenticated;
grant execute on function public.delete_staff(text,uuid) to anon, authenticated;

grant execute on function public.admin_save_settings(text,jsonb) to anon, authenticated;
grant execute on function public.list_classes(text,boolean) to anon, authenticated;
grant execute on function public.list_students(text) to anon, authenticated;
grant execute on function public.get_student_detail(text,integer) to anon, authenticated;
grant execute on function public.save_student(text,integer,text,text,integer,text,date,text,text,text,boolean) to anon, authenticated;
grant execute on function public.delete_student(text,integer) to anon, authenticated;
grant execute on function public.set_student_active(text,integer,boolean) to anon, authenticated;
grant execute on function public.get_next_admission_number(text) to anon, authenticated;
grant execute on function public.get_balances(text) to anon, authenticated;

grant execute on function public.list_fee_items(text,text,text) to anon, authenticated;
grant execute on function public.save_fee_item(text,integer,text,numeric,text,text,integer,boolean) to anon, authenticated;
grant execute on function public.delete_fee_item(text,integer) to anon, authenticated;

grant execute on function public.list_bills(text,text,text) to anon, authenticated;
grant execute on function public.upsert_bill(text,integer,text,text,numeric,jsonb) to anon, authenticated;
grant execute on function public.list_bill_items(text,integer) to anon, authenticated;
grant execute on function public.get_student_payments_total(text,integer) to anon, authenticated;

grant execute on function public.list_payments(text,date,date,integer,text) to anon, authenticated;
grant execute on function public.record_payment(text,integer,numeric,date,text,text,text,text) to anon, authenticated;
grant execute on function public.delete_payment(text,integer) to anon, authenticated;

grant execute on function public.get_debtors(text,text,text,numeric,boolean) to anon, authenticated;
grant execute on function public.admin_delete_storage_object(text,text,text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 15. STORAGE POLICIES
--   Anyone with the anon key can upload or replace files in these two buckets.
--   Storage cannot check the custom session, so this is a known limit.
--   Deletion is admin-only through admin_delete_storage_object().
--   There is intentionally NO anon delete policy on storage.objects.
-- ---------------------------------------------------------------------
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

drop policy if exists "anon insert media" on storage.objects;
create policy "anon insert media" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id in ('student-photos', 'school-assets'));

drop policy if exists "anon update media" on storage.objects;
create policy "anon update media" on storage.objects
  for update to anon, authenticated
  using (bucket_id in ('student-photos', 'school-assets'));

drop policy if exists "anon delete media" on storage.objects;

-- Reload the API schema cache so new functions are visible immediately.
notify pgrst, 'reload schema';
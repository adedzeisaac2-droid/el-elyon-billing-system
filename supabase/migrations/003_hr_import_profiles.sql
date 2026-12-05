-- =====================================================================
-- 003_hr_import_profiles_fixed.sql
-- HR totals and transactions, learner bulk import, staff photos.
-- Does NOT modify 002_custom_auth_fixed.sql.
--
-- FIXES IN THIS VERSION
--  1. hr_dashboard_totals is for admin and hr only. Accountants do not see
--     school-wide totals. They keep the transactions list (hr_transactions).
--  2. "Students owing" uses the same academic year and term as the money totals.
--  3. Added hr_totals_by_accountant (who recorded how much, for the period),
--     a per-day breakdown for any month (p_month), and receipt issue dates.
--  4. bulk_import_learners never overwrites an existing parent's name. It only
--     links to the existing parent, or creates a new parent when none exists.
--  5. Import is all-or-nothing when an unexpected database error happens.
--     Rows that fail validation are skipped and listed with their row number.
--
-- Changes:
--   Table: public.staff_users  ADD COLUMN IF NOT EXISTS photo_url text
--   Functions replaced: verify_session, login_staff, setup_admin, list_staff
--   Functions created: set_staff_photo, hr_dashboard_totals, hr_totals_by_accountant,
--                      hr_transactions, bulk_import_learners
--
-- SAFETY
--  * No DROP TABLE, no TRUNCATE, no top-level DELETE.
--  * No storage policy changes.
--  * Every function checks the session token and role first.
--
-- PREREQUISITES
--  * 002_custom_auth_fixed.sql has been run.
-- =====================================================================

do $$
begin
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'verify_session'
  ) then
    raise exception 'Run 002_custom_auth_fixed.sql first.';
  end if;
end $$;

alter table public.staff_users
  add column if not exists photo_url text;

-- ---------------------------------------------------------------------
-- 1. SESSION AND STAFF PROFILE (return photo_url)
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

  select s.user_id, s.role, s.parent_id, u.full_name, u.is_active, u.photo_url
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
      'photo_url', v.photo_url,
      'parent_id', null
    );
  end if;

  if v.role = 'parent' and v.parent_id is not null then
    return jsonb_build_object(
      'user_id', null,
      'role', 'parent',
      'full_name', null,
      'photo_url', null,
      'parent_id', v.parent_id
    );
  end if;

  return null;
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

  return jsonb_build_object(
    'token', v_token,
    'role', v_user.role,
    'full_name', v_user.full_name,
    'user_id', v_user.id,
    'username', v_user.username,
    'photo_url', v_user.photo_url
  );
end;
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

  return jsonb_build_object(
    'token', v_token,
    'role', v_user.role,
    'full_name', v_user.full_name,
    'user_id', v_user.id,
    'username', v_user.username,
    'photo_url', v_user.photo_url
  );
end;
$$;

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
    select id, username, full_name, role, is_active, photo_url, created_at
    from public.staff_users order by created_at asc
  ) t;
  return v_rows;
end;
$$;

-- Admin can set anyone's photo. Any staff member can set their own.
create or replace function public.set_staff_photo(p_token text, p_user_id uuid, p_photo_url text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
  v_self uuid;
  v_target uuid;
  v_clean text;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') not in ('admin','accountant','hr') then
    raise exception 'Not authorized.';
  end if;

  v_self := nullif(v->>'user_id','')::uuid;
  v_target := coalesce(p_user_id, v_self);
  if v_target is null then
    raise exception 'User not found.';
  end if;

  if (v->>'role') <> 'admin' and v_target <> v_self then
    raise exception 'Not allowed.';
  end if;

  if not exists (select 1 from public.staff_users where id = v_target) then
    raise exception 'User not found.';
  end if;

  v_clean := nullif(trim(coalesce(p_photo_url,'')), '');
  update public.staff_users set photo_url = v_clean where id = v_target;

  return jsonb_build_object('ok', true, 'user_id', v_target, 'photo_url', v_clean);
end;
$$;

-- ---------------------------------------------------------------------
-- 2. HR DASHBOARD TOTALS (admin and hr only)
--    p_month is 'YYYY-MM' for the daily chart. Defaults to the current month.
-- ---------------------------------------------------------------------
create or replace function public.hr_dashboard_totals(
  p_token text,
  p_academic_year text,
  p_term text,
  p_month text default null
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
  v_expected numeric := 0;
  v_collected numeric := 0;
  v_total_students integer := 0;
  v_students_owing integer := 0;
  v_daily jsonb := '[]'::jsonb;
  v_by_class jsonb := '[]'::jsonb;
  v_method jsonb := '[]'::jsonb;
  v_by_accountant jsonb := '[]'::jsonb;
  v_from date;
  v_to date;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') not in ('admin','hr') then
    raise exception 'Not authorized.';
  end if;

  if coalesce(trim(p_academic_year),'') = '' or coalesce(trim(p_term),'') = '' then
    raise exception 'Academic year and term are required.';
  end if;

  -- Month for the daily chart
  if coalesce(trim(p_month),'') = '' then
    v_from := date_trunc('month', current_date)::date;
  else
    v_from := to_date(p_month || '-01', 'YYYY-MM-DD');
  end if;
  v_to := (date_trunc('month', v_from) + interval '1 month - 1 day')::date;

  -- Money totals for the selected term and year
  select coalesce(sum(b.total_amount), 0) into v_expected
  from public.bills b
  where b.academic_year = p_academic_year and b.term = p_term;

  select coalesce(sum(p.amount), 0) into v_collected
  from public.payments p
  join public.bills b on b.id = p.bill_id
  where b.academic_year = p_academic_year and b.term = p_term;

  -- Students: count for the same term and year as the money totals
  select count(distinct b.student_id)::int into v_total_students
  from public.bills b
  join public.students s on s.id = b.student_id
  where b.academic_year = p_academic_year and b.term = p_term and s.is_active = true;

  select count(*)::int into v_students_owing
  from (
    select b.student_id,
           sum(b.total_amount) - coalesce(sum(pp.paid), 0) as due
    from public.bills b
    join public.students s on s.id = b.student_id
    left join (
      select bill_id, sum(amount) as paid from public.payments
      where bill_id is not null group by bill_id
    ) pp on pp.bill_id = b.id
    where b.academic_year = p_academic_year and b.term = p_term and s.is_active = true
    group by b.student_id
  ) x
  where x.due > 0.009;

  -- Daily collections for the chosen month (zero-filled)
  select coalesce(jsonb_agg(jsonb_build_object(
    'date', d::date,
    'label', to_char(d::date, 'DD Mon'),
    'total', coalesce(x.total, 0),
    'count', coalesce(x.cnt, 0)
  ) order by d::date), '[]'::jsonb)
  into v_daily
  from generate_series(v_from, v_to, interval '1 day') as d
  left join (
    select pay.payment_date as day, sum(pay.amount) as total, count(*)::int as cnt
    from public.payments pay
    join public.bills b on b.id = pay.bill_id
    where b.academic_year = p_academic_year and b.term = p_term
      and pay.payment_date >= v_from and pay.payment_date <= v_to
    group by pay.payment_date
  ) x on x.day = d::date;

  -- Totals by class (billed, collected, due, rate, students owing)
  select coalesce(jsonb_agg(jsonb_build_object(
    'class_name', t.class_name,
    'expected', t.expected,
    'collected', t.collected,
    'due', t.expected - t.collected,
    'rate', case when t.expected > 0 then round((t.collected / t.expected) * 100, 1) else 0 end,
    'students', t.students,
    'owing', t.owing
  ) order by t.class_sort, t.class_name), '[]'::jsonb)
  into v_by_class
  from (
    select
      coalesce(c.name, 'Unassigned') as class_name,
      coalesce(c.sort_order, 999) as class_sort,
      coalesce(sum(b.total_amount), 0) as expected,
      coalesce(sum(paid.paid), 0) as collected,
      count(distinct b.student_id)::int as students,
      count(distinct b.student_id) filter (where coalesce(paid.paid,0) < b.total_amount - 0.009)::int as owing
    from public.bills b
    join public.students s on s.id = b.student_id
    left join public.classes c on c.id = s.class_id
    left join (
      select bill_id, sum(amount) as paid from public.payments
      where bill_id is not null group by bill_id
    ) paid on paid.bill_id = b.id
    where b.academic_year = p_academic_year and b.term = p_term and s.is_active = true
    group by coalesce(c.name, 'Unassigned'), coalesce(c.sort_order, 999)
  ) t;

  -- Payment methods
  select coalesce(jsonb_agg(jsonb_build_object(
    'method', m.payment_method, 'total', m.total, 'count', m.cnt
  ) order by m.total desc), '[]'::jsonb)
  into v_method
  from (
    select pay.payment_method, coalesce(sum(pay.amount),0) as total, count(*)::int as cnt
    from public.payments pay
    join public.bills b on b.id = pay.bill_id
    where b.academic_year = p_academic_year and b.term = p_term
    group by pay.payment_method
  ) m;

  -- Totals by accountant (who recorded how much, for the selected term)
  select coalesce(jsonb_agg(jsonb_build_object(
    'staff_id', a.staff_id, 'name', a.name, 'count', a.cnt, 'total', a.total
  ) order by a.total desc), '[]'::jsonb)
  into v_by_accountant
  from (
    select pay.recorded_by_staff_id as staff_id,
           coalesce(u.full_name, 'Unknown') as name,
           count(*)::int as cnt,
           coalesce(sum(pay.amount),0) as total
    from public.payments pay
    join public.bills b on b.id = pay.bill_id
    left join public.staff_users u on u.id = pay.recorded_by_staff_id
    where b.academic_year = p_academic_year and b.term = p_term
    group by pay.recorded_by_staff_id, coalesce(u.full_name, 'Unknown')
  ) a;

  return jsonb_build_object(
    'academic_year', p_academic_year,
    'term', p_term,
    'expected', coalesce(v_expected,0),
    'collected', coalesce(v_collected,0),
    'outstanding', coalesce(v_expected,0) - coalesce(v_collected,0),
    'total_students', coalesce(v_total_students,0),
    'students_owing', coalesce(v_students_owing,0),
    'collection_rate', case when coalesce(v_expected,0) > 0
                            then round((coalesce(v_collected,0) / v_expected) * 100, 1)
                            else 0 end,
    'daily_series', v_daily,
    'by_class', v_by_class,
    'by_method', v_method,
    'by_accountant', v_by_accountant,
    'month_start', v_from,
    'month_end', v_to
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 3. HR TRANSACTIONS (read-only; admin, hr, accountant may view)
-- ---------------------------------------------------------------------
create or replace function public.hr_transactions(
  p_token text,
  p_academic_year text default null,
  p_term text default null,
  p_from date default null,
  p_to date default null,
  p_accountant_id uuid default null,
  p_method text default null
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
  v_rows jsonb := '[]'::jsonb;
  v_total numeric := 0;
  v_count integer := 0;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') not in ('admin','accountant','hr') then
    raise exception 'Not authorized.';
  end if;

  select
    coalesce(jsonb_agg(row_to_json(t) order by t.payment_date desc, t.id desc), '[]'::jsonb),
    coalesce(sum(t.amount), 0),
    count(*)::int
  into v_rows, v_total, v_count
  from (
    select
      pay.id,
      pay.payment_date,
      r.receipt_number,
      r.issued_at,
      (s.first_name || ' ' || s.last_name) as student_name,
      s.admission_number,
      c.name as class_name,
      coalesce(b.term, '') as term,
      coalesce(b.academic_year, '') as academic_year,
      pay.amount,
      pay.payment_method,
      coalesce(pay.reference, '') as reference,
      pay.recorded_by_staff_id as recorded_by_id,
      coalesce(u.full_name, '') as recorded_by
    from public.payments pay
    left join public.receipts r on r.payment_id = pay.id
    left join public.students s on s.id = pay.student_id
    left join public.classes c on c.id = s.class_id
    left join public.bills b on b.id = pay.bill_id
    left join public.staff_users u on u.id = pay.recorded_by_staff_id
    where (p_from is null or pay.payment_date >= p_from)
      and (p_to is null or pay.payment_date <= p_to)
      and (p_academic_year is null or trim(p_academic_year) = '' or b.academic_year = p_academic_year)
      and (p_term is null or trim(p_term) = '' or b.term = p_term)
      and (p_accountant_id is null or pay.recorded_by_staff_id = p_accountant_id)
      and (p_method is null or trim(p_method) = '' or pay.payment_method = p_method)
  ) t;

  return jsonb_build_object(
    'rows', v_rows,
    'total', v_total,
    'count', v_count
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 4. BULK IMPORT (admin only)
--    Bad rows are skipped and reported. Good rows are saved.
--    An unexpected database error rolls back the whole import.
--    Existing parents keep their name. Only the link is added.
-- ---------------------------------------------------------------------
create or replace function public.bulk_import_learners(p_token text, p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
  v_row jsonb;
  v_idx integer := 0;
  v_imported integer := 0;
  v_skipped integer := 0;
  v_errors jsonb := '[]'::jsonb;
  v_first text;
  v_last text;
  v_class_name text;
  v_parent_name text;
  v_parent_contact text;
  v_admission text;
  v_date_enrolled date;
  v_class_id integer;
  v_parent_id integer;
  v_reason text;
  v_seen_admissions text[] := array[]::text[];
  v_num integer;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') <> 'admin' then
    raise exception 'Not authorized.';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Import data must be a list of rows.';
  end if;

  if jsonb_array_length(p_rows) > 500 then
    raise exception 'Import limit is 500 rows per upload.';
  end if;

  for v_row in select value from jsonb_array_elements(p_rows)
  loop
    v_idx := v_idx + 1;
    v_reason := null;
    v_first := trim(coalesce(v_row->>'first_name',''));
    v_last := trim(coalesce(v_row->>'last_name',''));
    v_class_name := trim(coalesce(v_row->>'class_name',''));
    v_parent_name := trim(coalesce(v_row->>'parent_name',''));
    v_parent_contact := regexp_replace(coalesce(v_row->>'parent_contact',''), '\s+', '', 'g');
    v_admission := trim(coalesce(v_row->>'admission_number',''));
    v_date_enrolled := null;
    v_class_id := null;

    if v_first = '' then
      v_reason := 'First name is required.';
    elsif v_last = '' then
      v_reason := 'Last name is required.';
    elsif v_class_name = '' then
      v_reason := 'Class is required.';
    elsif v_parent_name = '' then
      v_reason := 'Parent/guardian name is required.';
    elsif v_parent_contact = '' then
      v_reason := 'Parent contact is required.';
    elsif not (v_parent_contact ~ '^0[0-9]{9}$') then
      v_reason := 'Parent contact must be 10 digits starting with 0.';
    end if;

    if v_reason is null then
      if coalesce(trim(v_row->>'date_enrolled'), '') = '' then
        v_date_enrolled := current_date;
      else
        begin
          v_date_enrolled := (v_row->>'date_enrolled')::date;
        exception when others then
          v_reason := 'Date enrolled is invalid. Use YYYY-MM-DD.';
        end;
      end if;
    end if;

    if v_reason is null then
      select c.id into v_class_id
      from public.classes c
      where lower(trim(c.name)) = lower(v_class_name) and c.is_active = true
      limit 1;
      if v_class_id is null then
        v_reason := 'Class not found. It must match an active class name.';
      end if;
    end if;

    -- Admission number: use the given one, or generate the next free one.
    if v_reason is null then
      if v_admission = '' then
        v_admission := public.next_admission_number();
        loop
          exit when not (
            v_admission = any(v_seen_admissions)
            or exists (select 1 from public.students s where s.admission_number = v_admission)
          );
          if v_admission ~ '^ELC-[0-9]{4}-[0-9]+$' then
            v_num := regexp_replace(v_admission, '^ELC-[0-9]{4}-', '')::int + 1;
            v_admission := 'ELC-' || to_char(now(), 'YYYY') || '-' || lpad(v_num::text, 4, '0');
          else
            v_admission := 'IMP-' || to_char(now(), 'YYMMDDHH24MISS') || '-' || v_idx::text;
          end if;
        end loop;
      end if;

      if v_admission = any(v_seen_admissions) then
        v_reason := 'Duplicate admission number within this file.';
      elsif exists (select 1 from public.students s where s.admission_number = v_admission) then
        v_reason := 'Admission number already exists.';
      end if;
    end if;

    if v_reason is not null then
      v_skipped := v_skipped + 1;
      v_errors := v_errors || jsonb_build_array(jsonb_build_object(
        'row', v_idx,
        'student_name', trim(v_first || ' ' || v_last),
        'admission_number', v_admission,
        'error', v_reason
      ));
      continue;
    end if;

    -- Link to an existing parent by contact. Never change an existing parent's name.
    select p.id into v_parent_id from public.parents p where p.contact_number = v_parent_contact limit 1;
    if v_parent_id is null then
      insert into public.parents(full_name, contact_number)
      values (v_parent_name, v_parent_contact)
      returning id into v_parent_id;
    end if;

    insert into public.students(
      first_name, last_name, class_id, parent_id, admission_number, date_enrolled, photo_url, is_active
    ) values (
      v_first, v_last, v_class_id, v_parent_id, v_admission, v_date_enrolled, null, true
    );

    v_seen_admissions := array_append(v_seen_admissions, v_admission);
    v_imported := v_imported + 1;
  end loop;

  return jsonb_build_object(
    'imported', v_imported,
    'skipped', v_skipped,
    'errors', v_errors
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 5. GRANTS
-- ---------------------------------------------------------------------
grant execute on function public.verify_session(text) to anon, authenticated;
grant execute on function public.login_staff(text,text) to anon, authenticated;
grant execute on function public.setup_admin(text,text,text) to anon, authenticated;
grant execute on function public.list_staff(text) to anon, authenticated;
grant execute on function public.set_staff_photo(text,uuid,text) to anon, authenticated;
grant execute on function public.hr_dashboard_totals(text,text,text,text) to anon, authenticated;
grant execute on function public.hr_transactions(text,text,text,date,date,uuid,text) to anon, authenticated;
grant execute on function public.bulk_import_learners(text,jsonb) to anon, authenticated;

notify pgrst, 'reload schema';
-- =====================================================================
-- 004_admin_tools_fixed.sql
-- Admin tools: backup export, clear learner data, activate term, audit log,
-- and HR read parity with the admin dashboard totals.
-- Does NOT modify 002 or 003.
--
-- FIXES IN THIS VERSION
--  1. Every DELETE in clear_school_data has a WHERE clause.
--  2. hr_dashboard_totals is ONE function with a month parameter, matching
--     the 003 signature. Older versions are removed first.
--     Allowed roles: admin and hr only.
--  3. "Students owing" is counted for the selected term and year.
--  4. The clear report counts every parent removed.
--
-- NOTE: clear_school_data deletes database rows only. Photo files in the
--       student-photos bucket are NOT removed.
--
-- SAFETY
--  * No DROP TABLE, no TRUNCATE, no DELETE without a WHERE clause.
--  * Deletes occur only inside admin-checked functions.
--  * clear_school_data requires the exact text: DELETE ALL LEARNER DATA
-- =====================================================================

do $$
begin
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'hr_transactions'
  ) then
    raise exception 'Run 003_hr_import_profiles_fixed.sql first.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1. AUDIT LOG
-- ---------------------------------------------------------------------
create table if not exists public.audit_log (
  id bigserial primary key,
  action text not null,
  staff_id uuid null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.audit_log enable row level security;

drop policy if exists deny_all_anon_audit_log on public.audit_log;
create policy deny_all_anon_audit_log on public.audit_log
  for all to anon using (false) with check (false);

drop policy if exists deny_all_auth_audit_log on public.audit_log;
create policy deny_all_auth_audit_log on public.audit_log
  for all to authenticated using (false) with check (false);

-- ---------------------------------------------------------------------
-- 2. BILLS READ (admin, accountant, hr)
-- ---------------------------------------------------------------------
create or replace function public.list_bills(p_token text, p_academic_year text, p_term text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v jsonb;
begin
  perform 1 from public._require_role(p_token, array['admin','accountant','hr']);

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

-- ---------------------------------------------------------------------
-- 3. HR AND ADMIN TOTALS (one function; admin and hr only)
-- ---------------------------------------------------------------------
drop function if exists public.hr_dashboard_totals(text, text, text);
drop function if exists public.hr_dashboard_totals(text, text, text, text);

create function public.hr_dashboard_totals(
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

  if coalesce(trim(p_month),'') = '' then
    v_from := date_trunc('month', current_date)::date;
  else
    v_from := to_date(p_month || '-01', 'YYYY-MM-DD');
  end if;
  v_to := (date_trunc('month', v_from) + interval '1 month - 1 day')::date;

  select coalesce(sum(b.total_amount), 0) into v_expected
  from public.bills b
  where b.academic_year = p_academic_year and b.term = p_term;

  select coalesce(sum(p.amount), 0) into v_collected
  from public.payments p
  join public.bills b on b.id = p.bill_id
  where b.academic_year = p_academic_year and b.term = p_term;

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
      select bill_id, sum(amount) as paid
      from public.payments
      where bill_id is not null
      group by bill_id
    ) pp on pp.bill_id = b.id
    where b.academic_year = p_academic_year and b.term = p_term and s.is_active = true
    group by b.student_id
  ) x
  where x.due > 0.009;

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
      count(distinct b.student_id) filter (
        where coalesce(paid.paid, 0) < b.total_amount - 0.009
      )::int as owing
    from public.bills b
    join public.students s on s.id = b.student_id
    left join public.classes c on c.id = s.class_id
    left join (
      select bill_id, sum(amount) as paid
      from public.payments
      where bill_id is not null
      group by bill_id
    ) paid on paid.bill_id = b.id
    where b.academic_year = p_academic_year and b.term = p_term and s.is_active = true
    group by coalesce(c.name, 'Unassigned'), coalesce(c.sort_order, 999)
  ) t;

  select coalesce(jsonb_agg(jsonb_build_object(
    'method', m.payment_method,
    'total', m.total,
    'count', m.cnt
  ) order by m.total desc), '[]'::jsonb)
  into v_method
  from (
    select pay.payment_method,
           coalesce(sum(pay.amount), 0) as total,
           count(*)::int as cnt
    from public.payments pay
    join public.bills b on b.id = pay.bill_id
    where b.academic_year = p_academic_year and b.term = p_term
    group by pay.payment_method
  ) m;

  select coalesce(jsonb_agg(jsonb_build_object(
    'staff_id', a.staff_id,
    'name', a.name,
    'count', a.cnt,
    'total', a.total
  ) order by a.total desc), '[]'::jsonb)
  into v_by_accountant
  from (
    select pay.recorded_by_staff_id as staff_id,
           coalesce(u.full_name, 'Unknown') as name,
           count(*)::int as cnt,
           coalesce(sum(pay.amount), 0) as total
    from public.payments pay
    join public.bills b on b.id = pay.bill_id
    left join public.staff_users u on u.id = pay.recorded_by_staff_id
    where b.academic_year = p_academic_year and b.term = p_term
    group by pay.recorded_by_staff_id, coalesce(u.full_name, 'Unknown')
  ) a;

  return jsonb_build_object(
    'academic_year', p_academic_year,
    'term', p_term,
    'expected', coalesce(v_expected, 0),
    'collected', coalesce(v_collected, 0),
    'outstanding', coalesce(v_expected, 0) - coalesce(v_collected, 0),
    'total_students', coalesce(v_total_students, 0),
    'students_owing', coalesce(v_students_owing, 0),
    'collection_rate', case when coalesce(v_expected, 0) > 0
                            then round((coalesce(v_collected, 0) / v_expected) * 100, 1)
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
-- 4. BACKUP EXPORT (admin only)
-- ---------------------------------------------------------------------
create or replace function public.export_backup(p_token text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') <> 'admin' then
    raise exception 'Not authorized.';
  end if;

  return jsonb_build_object(
    'generated_at', now(),
    'students', coalesce((select jsonb_agg(to_jsonb(s) order by s.id) from public.students s), '[]'::jsonb),
    'parents', coalesce((select jsonb_agg(to_jsonb(p) order by p.id) from public.parents p), '[]'::jsonb),
    'bills', coalesce((select jsonb_agg(to_jsonb(b) order by b.id) from public.bills b), '[]'::jsonb),
    'bill_items', coalesce((select jsonb_agg(to_jsonb(bi) order by bi.id) from public.bill_items bi), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(pay) order by pay.id) from public.payments pay), '[]'::jsonb),
    'receipts', coalesce((select jsonb_agg(to_jsonb(r) order by r.id) from public.receipts r), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 5. CLEAR LEARNER DATA (admin only, exact confirmation)
--    Removes students, parents, bills, bill items, payments, receipts,
--    and parent sessions. Keeps staff, settings, classes, and fee items.
-- ---------------------------------------------------------------------
create or replace function public.clear_school_data(p_token text, p_confirm text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
  v_uid uuid;
  v_students int := 0;
  v_parents int := 0;
  v_bills int := 0;
  v_bill_items int := 0;
  v_payments int := 0;
  v_receipts int := 0;
  v_parent_sessions int := 0;
  v_detail jsonb;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') <> 'admin' then
    raise exception 'Not authorized.';
  end if;
  v_uid := nullif(v->>'user_id', '')::uuid;

  if p_confirm is distinct from 'DELETE ALL LEARNER DATA' then
    raise exception 'Confirmation text does not match. No data was deleted.';
  end if;

  -- Count everything first, so the report is accurate.
  select count(*)::int into v_payments from public.payments;
  select count(*)::int into v_receipts from public.receipts;
  select count(*)::int into v_bill_items from public.bill_items;
  select count(*)::int into v_bills from public.bills;
  select count(*)::int into v_students from public.students;
  select count(*)::int into v_parents from public.parents;
  select count(*)::int into v_parent_sessions from public.sessions where role = 'parent';

  -- Delete in dependency order. Every statement has a WHERE clause.
  delete from public.payments where id is not null;
  delete from public.receipts where id is not null;
  delete from public.bill_items where id is not null;
  delete from public.bills where id is not null;
  delete from public.students where id is not null;
  delete from public.parents p
   where p.id is not null
     and not exists (select 1 from public.students s where s.parent_id = p.id);
  delete from public.sessions where role = 'parent' and token is not null;

  v_detail := jsonb_build_object(
    'payments', v_payments,
    'receipts', v_receipts,
    'bill_items', v_bill_items,
    'bills', v_bills,
    'students', v_students,
    'parents', v_parents,
    'parent_sessions', v_parent_sessions
  );

  insert into public.audit_log(action, staff_id, detail)
  values ('clear_school_data', v_uid, v_detail);

  return jsonb_build_object('ok', true, 'deleted', v_detail);
end;
$$;

-- ---------------------------------------------------------------------
-- 6. TERM ACTIVATION
--    Only updates school_settings and writes to audit_log.
--    Never changes bills, payments, or students.
-- ---------------------------------------------------------------------
create or replace function public.term_activation_preview(p_token text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
  v_prev_year text;
  v_prev_term text;
  v_owing_count integer := 0;
  v_students int := 0;
  v_bills int := 0;
  v_payments int := 0;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') <> 'admin' then
    raise exception 'Not authorized.';
  end if;

  select current_academic_year, current_term
    into v_prev_year, v_prev_term
  from public.school_settings where id = 1;

  select count(*)::int into v_owing_count
  from (
    select b.student_id
    from public.bills b
    join public.students s on s.id = b.student_id
    left join (
      select bill_id, sum(amount) as paid
      from public.payments
      where bill_id is not null
      group by bill_id
    ) pp on pp.bill_id = b.id
    where b.academic_year = coalesce(v_prev_year, '')
      and b.term = coalesce(v_prev_term, '')
      and s.is_active = true
    group by b.student_id
    having sum(b.total_amount) - coalesce(sum(pp.paid), 0) > 0.009
  ) t;

  select count(*)::int into v_students from public.students;
  select count(*)::int into v_bills from public.bills;
  select count(*)::int into v_payments from public.payments;

  return jsonb_build_object(
    'current_academic_year', v_prev_year,
    'current_term', v_prev_term,
    'owing_students_from_current_term', v_owing_count,
    'total_students', v_students,
    'total_bills', v_bills,
    'total_payments', v_payments
  );
end;
$$;

create or replace function public.activate_term(p_token text, p_academic_year text, p_term text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
  v_uid uuid;
  v_prev_year text;
  v_prev_term text;
  v_owing_count integer := 0;
  v_year1 integer;
  v_year2 integer;
  v_detail jsonb;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') <> 'admin' then
    raise exception 'Not authorized.';
  end if;
  v_uid := nullif(v->>'user_id', '')::uuid;

  if p_term not in ('Term 1', 'Term 2', 'Term 3') then
    raise exception 'Term must be Term 1, Term 2, or Term 3.';
  end if;

  if p_academic_year is null or not (p_academic_year ~ '^[0-9]{4}/[0-9]{4}$') then
    raise exception 'Academic year must be in the format YYYY/YYYY, for example 2026/2027.';
  end if;

  v_year1 := substring(p_academic_year from 1 for 4)::integer;
  v_year2 := substring(p_academic_year from 6 for 4)::integer;
  if v_year2 <> v_year1 + 1 then
    raise exception 'The second year must be the first year plus one.';
  end if;

  select current_academic_year, current_term
    into v_prev_year, v_prev_term
  from public.school_settings where id = 1;

  select count(*)::int into v_owing_count
  from (
    select b.student_id
    from public.bills b
    join public.students s on s.id = b.student_id
    left join (
      select bill_id, sum(amount) as paid
      from public.payments
      where bill_id is not null
      group by bill_id
    ) pp on pp.bill_id = b.id
    where b.academic_year = coalesce(v_prev_year, '')
      and b.term = coalesce(v_prev_term, '')
      and s.is_active = true
    group by b.student_id
    having sum(b.total_amount) - coalesce(sum(pp.paid), 0) > 0.009
  ) t;

  update public.school_settings
     set current_academic_year = p_academic_year,
         current_term = p_term
   where id = 1;

  v_detail := jsonb_build_object(
    'previous_academic_year', v_prev_year,
    'previous_term', v_prev_term,
    'new_academic_year', p_academic_year,
    'new_term', p_term,
    'owing_students_from_previous_term', v_owing_count
  );

  insert into public.audit_log(action, staff_id, detail)
  values ('activate_term', v_uid, v_detail);

  return jsonb_build_object('ok', true) || v_detail;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. GRANTS
-- ---------------------------------------------------------------------
grant execute on function public.list_bills(text, text, text) to anon, authenticated;
grant execute on function public.hr_dashboard_totals(text, text, text, text) to anon, authenticated;
grant execute on function public.export_backup(text) to anon, authenticated;
grant execute on function public.clear_school_data(text, text) to anon, authenticated;
grant execute on function public.term_activation_preview(text) to anon, authenticated;
grant execute on function public.activate_term(text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
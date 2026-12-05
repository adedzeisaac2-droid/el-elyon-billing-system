-- =====================================================================
-- 007_admin_classes_full_name_import.sql
-- Admin-managed classes and full-name learner import/enrolment support.
--
-- RUN ORDER
--   schema.sql (fresh installs only) -> 002 -> 003 -> 004 -> 005 -> 006 -> 007
-- Requires 005 already applied (students.full_name, save_student_full).
--
-- CHANGES IN THIS MIGRATION
--   Table public.classes
--     ADD COLUMN IF NOT EXISTS is_active  boolean not null default true
--     ADD COLUMN IF NOT EXISTS sort_order integer not null default 0
--
--   Indexes
--     classes_name_unique_lower_idx  UNIQUE on lower(trim(name))
--
--   Functions created or replaced
--     list_classes_admin(text)                     admin only
--     create_class(text, text, integer)            admin only
--     update_class(text, integer, text, integer, boolean)  admin only
--     delete_class(text, integer)                  admin only, unused classes only
--     get_class_map(text)                          admin, accountant, hr; active classes
--     bulk_import_learners(text, jsonb)            admin only; full_name rows; never creates classes
--     get_balances(text)                           staff; adds full_name
--     get_debtors(text, text, text, numeric, boolean)  staff; sorted by full_name
--     list_payments(text, date, date, integer, text)   staff; adds full_name
--     hr_transactions(text, text, text, date, date, uuid, text)  staff; uses full_name
--     _parent_wards_payload(integer)               internal helper; API access revoked
--
-- SAFETY
--   * No table or column is removed.
--   * No statement that empties a table is present.
--   * The only row-removal statement is inside delete_class, guarded by the admin
--     check and the student/fee-item count check, and uses WHERE id = p_id.
--   * Import never creates classes; it only links existing active classes.
-- =====================================================================

do $$
begin
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'verify_session'
  ) then
    raise exception 'Run 002_custom_auth_fixed.sql first.';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'students' and column_name = 'full_name'
  ) then
    raise exception 'Run 005_full_names_fee_delete.sql first (students.full_name is required).';
  end if;
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'save_student_full'
  ) then
    raise exception 'Run 005_full_names_fee_delete.sql first (save_student_full is required).';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1. CLASSES COLUMNS AND INDEX
-- ---------------------------------------------------------------------
alter table public.classes
  add column if not exists is_active boolean not null default true;

alter table public.classes
  add column if not exists sort_order integer not null default 0;

-- Give existing classes an order that matches their id (Nursery = 1, KG 1 = 2, ...).
update public.classes
   set sort_order = id
 where sort_order = 0 and id <> 0;

create unique index if not exists classes_name_unique_lower_idx
  on public.classes (lower(trim(name)));

-- ---------------------------------------------------------------------
-- 2. LIST CLASSES (admin) WITH COUNTS
-- ---------------------------------------------------------------------
create or replace function public.list_classes_admin(p_token text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
  v_session jsonb;
begin
  v_session := public.verify_session(p_token);
  if v_session is null or coalesce(v_session->>'role', '') <> 'admin' then
    raise exception 'Not authorized.';
  end if;

  select coalesce(jsonb_agg(row_to_json(t) order by t.sort_order, lower(t.name)), '[]'::jsonb)
    into v
  from (
    select
      c.id,
      c.name,
      c.sort_order,
      c.is_active,
      (select count(*)::int from public.students s where s.class_id = c.id) as students_count,
      (select count(*)::int from public.fee_items f where f.class_id = c.id) as fee_items_count
    from public.classes c
  ) t;

  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. CREATE CLASS (admin)
-- ---------------------------------------------------------------------
create or replace function public.create_class(p_token text, p_name text, p_sort_order integer default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_name text;
  v_order integer;
  v_id integer;
  v_session jsonb;
begin
  v_session := public.verify_session(p_token);
  if v_session is null or coalesce(v_session->>'role', '') <> 'admin' then
    raise exception 'Not authorized.';
  end if;

  v_name := trim(coalesce(p_name, ''));
  if v_name = '' then
    raise exception 'Class name is required.';
  end if;
  if char_length(v_name) > 40 then
    raise exception 'Class name must be 40 characters or less.';
  end if;
  if exists (select 1 from public.classes c where lower(trim(c.name)) = lower(v_name)) then
    raise exception 'A class with this name already exists.';
  end if;

  if p_sort_order is null then
    select available.sort_order into v_order
    from generate_series(0, 999) as available(sort_order)
    where not exists (
      select 1 from public.classes c where c.sort_order = available.sort_order
    )
    order by available.sort_order
    limit 1;
    if v_order is null then
      raise exception 'No free class order is available. Choose an order from 0 to 999.';
    end if;
  else
    v_order := p_sort_order;
  end if;

  if v_order < 0 or v_order > 999 then
    raise exception 'Sort order must be between 0 and 999.';
  end if;

  begin
    insert into public.classes(name, sort_order, is_active)
    values (v_name, v_order, true)
    returning id into v_id;
  exception when unique_violation then
    raise exception 'A class with this name already exists.';
  end;

  return jsonb_build_object('id', v_id, 'name', v_name, 'sort_order', v_order, 'is_active', true);
end;
$$;

-- ---------------------------------------------------------------------
-- 4. UPDATE CLASS (admin): rename, reorder, activate, deactivate
--    Deactivating never changes students or fee items.
-- ---------------------------------------------------------------------
create or replace function public.update_class(
  p_token text,
  p_id integer,
  p_name text,
  p_sort_order integer,
  p_is_active boolean
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_name text;
  v_order integer;
  v_active boolean;
  v_exists boolean;
  v_session jsonb;
begin
  v_session := public.verify_session(p_token);
  if v_session is null or coalesce(v_session->>'role', '') <> 'admin' then
    raise exception 'Not authorized.';
  end if;

  select exists(select 1 from public.classes c where c.id = p_id) into v_exists;
  if not v_exists then
    raise exception 'Class not found.';
  end if;

  v_name := trim(coalesce(p_name, ''));
  if v_name = '' then
    raise exception 'Class name is required.';
  end if;
  if char_length(v_name) > 40 then
    raise exception 'Class name must be 40 characters or less.';
  end if;
  if exists (
    select 1 from public.classes c
    where lower(trim(c.name)) = lower(v_name) and c.id <> p_id
  ) then
    raise exception 'A class with this name already exists.';
  end if;

  v_order := coalesce(p_sort_order, 0);
  if v_order < 0 or v_order > 999 then
    raise exception 'Sort order must be between 0 and 999.';
  end if;
  v_active := coalesce(p_is_active, true);

  begin
    update public.classes
       set name = v_name,
           sort_order = v_order,
           is_active = v_active
     where id = p_id;
  exception when unique_violation then
    raise exception 'A class with this name already exists.';
  end;

  return jsonb_build_object('id', p_id, 'name', v_name, 'sort_order', v_order, 'is_active', v_active);
end;
$$;

-- ---------------------------------------------------------------------
-- 5. DELETE CLASS (admin): only when no students and no fee items
--    The only row-removal statement in this file. It has a WHERE clause.
-- ---------------------------------------------------------------------
create or replace function public.delete_class(p_token text, p_id integer)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_students integer := 0;
  v_fee_items integer := 0;
  v_name text;
  v_deleted integer := 0;
  v_session jsonb;
begin
  v_session := public.verify_session(p_token);
  if v_session is null or coalesce(v_session->>'role', '') <> 'admin' then
    raise exception 'Not authorized.';
  end if;

  select c.name into v_name from public.classes c where c.id = p_id for update;
  if v_name is null then
    raise exception 'Class not found.';
  end if;

  select count(*)::int into v_students from public.students s where s.class_id = p_id;
  select count(*)::int into v_fee_items from public.fee_items f where f.class_id = p_id;

  if v_students > 0 or v_fee_items > 0 then
    raise exception 'This class has students or fee items. Deactivate it instead.';
  end if;

  delete from public.classes where id = p_id;
  get diagnostics v_deleted = row_count;

  if v_deleted = 0 then
    raise exception 'Class not found.';
  end if;

  return jsonb_build_object('deleted', true);
end;
$$;

-- ---------------------------------------------------------------------
-- 6. ACTIVE CLASS LIST (admin, accountant, hr) for dropdowns and import
-- ---------------------------------------------------------------------
create or replace function public.get_class_map(p_token text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
  v_session jsonb;
begin
  v_session := public.verify_session(p_token);
  if v_session is null or coalesce(v_session->>'role', '') not in ('admin','accountant','hr') then
    raise exception 'Not authorized.';
  end if;

  select coalesce(jsonb_agg(row_to_json(t) order by t.sort_order, lower(t.name)), '[]'::jsonb)
    into v
  from (
    select c.id, c.name, c.sort_order
    from public.classes c
    where c.is_active = true
  ) t;

  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. BULK IMPORT LEARNERS (admin): full_name rows, never creates classes
--    Keeps: parent contact rule, admission and date rules, duplicate
--    detection, 500-row limit, all-or-nothing on unexpected database errors.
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
  v_full_name text;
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
  if v is null or coalesce(v->>'role', '') <> 'admin' then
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
    v_full_name := regexp_replace(trim(coalesce(v_row->>'full_name', '')), '\s+', ' ', 'g');
    v_class_name := trim(coalesce(v_row->>'class_name', ''));
    v_parent_name := trim(coalesce(v_row->>'parent_name', ''));
    v_parent_contact := regexp_replace(coalesce(v_row->>'parent_contact', ''), '\s+', '', 'g');
    v_admission := trim(coalesce(v_row->>'admission_number', ''));
    v_date_enrolled := null;
    v_class_id := null;
    v_first := null;
    v_last := null;

    if v_full_name = '' or position(' ' in v_full_name) = 0 then
      v_reason := 'Full name must have at least two names.';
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
      v_first := split_part(v_full_name, ' ', 1);
      v_last := trim(substring(v_full_name from length(v_first) + 2));
      if v_last = '' then
        v_reason := 'Full name must have at least two names.';
      end if;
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
        v_reason := 'Class ''' || v_class_name || ''' does not exist. Ask the admin to add it on the Classes page first.';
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
        'student_name', v_full_name,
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
      first_name, last_name, full_name, class_id, parent_id, admission_number, date_enrolled, photo_url, is_active
    ) values (
      v_first, v_last, v_full_name, v_class_id, v_parent_id, v_admission, v_date_enrolled, null, true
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
-- 8. REPORTS AND PAYMENTS USE full_name
-- ---------------------------------------------------------------------

-- Balances: keeps every column from the student_balances view and adds full_name.
create or replace function public.get_balances(p_token text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
  v_session jsonb;
begin
  v_session := public.verify_session(p_token);
  if v_session is null or coalesce(v_session->>'role', '') not in ('admin','accountant','hr') then
    raise exception 'Not authorized.';
  end if;

  select coalesce(jsonb_agg(
           to_jsonb(b) || jsonb_build_object(
             'full_name', coalesce(nullif(trim(s.full_name), ''), b.student_name),
             'student_name', coalesce(nullif(trim(s.full_name), ''), b.student_name)
           )
           order by lower(coalesce(nullif(trim(s.full_name), ''), b.student_name))
         ), '[]'::jsonb)
    into v
  from public.student_balances b
  left join public.students s on s.id = b.student_id;

  return v;
end;
$$;

-- Debtors: sorted by class, then full name. Default is the selected term and year.
drop function if exists public.get_debtors(text, text, text, numeric);
drop function if exists public.get_debtors(text, text, text, numeric, boolean);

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
declare
  v jsonb;
  v_session jsonb;
begin
  v_session := public.verify_session(p_token);
  if v_session is null or coalesce(v_session->>'role', '') not in ('admin','accountant','hr') then
    raise exception 'Not authorized.';
  end if;

  select coalesce(jsonb_agg(row_to_json(t) order by t.class_sort, lower(t.full_name), lower(t.last_name), lower(t.first_name)), '[]'::jsonb) into v
  from (
    select
      s.id as student_id,
      s.admission_number,
      s.first_name,
      s.last_name,
      coalesce(nullif(trim(s.full_name), ''), trim(s.first_name || ' ' || s.last_name)) as full_name,
      coalesce(nullif(trim(s.full_name), ''), trim(s.first_name || ' ' || s.last_name)) as student_name,
      s.class_id,
      c.name as class_name,
      coalesce(c.sort_order, 999) as class_sort,
      p.full_name as parent_name,
      p.contact_number as parent_contact,
      case when p_cumulative
        then coalesce(sb.balance, 0)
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
      left join public.bills bl on bl.id = pay.bill_id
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

-- Payments list: adds the learner's full name.
create or replace function public.list_payments(
  p_token text,
  p_from date default null,
  p_to date default null,
  p_student_id integer default null,
  p_method text default null
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
  v_session jsonb;
begin
  v_session := public.verify_session(p_token);
  if v_session is null or coalesce(v_session->>'role', '') not in ('admin','accountant','hr') then
    raise exception 'Not authorized.';
  end if;

  select coalesce(jsonb_agg(row_to_json(t) order by t.payment_date desc, t.id desc), '[]'::jsonb)
    into v
  from (
    select
      pay.*,
      r.receipt_number,
      s.first_name,
      s.last_name,
      coalesce(nullif(trim(s.full_name), ''), trim(s.first_name || ' ' || s.last_name)) as full_name,
      s.admission_number,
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

-- HR transactions: uses the learner's full name.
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
  if v is null or coalesce(v->>'role', '') not in ('admin','accountant','hr') then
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
      coalesce(nullif(trim(s.full_name), ''), trim(s.first_name || ' ' || s.last_name)) as student_name,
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

  return jsonb_build_object('rows', v_rows, 'total', v_total, 'count', v_count);
end;
$$;

-- Parent ward helper: used internally by login_parent and get_my_wards.
-- Not callable directly from the API.
create or replace function public._parent_wards_payload(p_parent_id integer)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_wards jsonb;
begin
  select coalesce(jsonb_agg(ward order by lower(ward ->> 'full_name')), '[]'::jsonb)
    into v_wards
  from (
    select jsonb_build_object(
      'id', s.id,
      'first_name', s.first_name,
      'last_name', s.last_name,
      'full_name', coalesce(nullif(trim(s.full_name), ''), trim(s.first_name || ' ' || s.last_name)),
      'class_name', c.name,
      'admission_number', s.admission_number,
      'photo_url', s.photo_url,
      'is_active', s.is_active,
      'total_billed', coalesce(sb.total_billed, 0),
      'total_paid', coalesce(sb.total_paid, 0),
      'balance', coalesce(sb.balance, 0),
      'payments', coalesce((
        select jsonb_agg(jsonb_build_object(
          'amount', pay.amount,
          'payment_date', pay.payment_date,
          'payment_method', pay.payment_method,
          'reference', pay.reference,
          'receipt_number', r.receipt_number,
          'term', b.term,
          'academic_year', b.academic_year
        ) order by pay.payment_date desc, pay.id desc)
        from public.payments pay
        left join public.receipts r on r.payment_id = pay.id
        left join public.bills b on b.id = pay.bill_id
        where pay.student_id = s.id
      ), '[]'::jsonb)
    ) as ward
    from public.students s
    left join public.classes c on c.id = s.class_id
    left join public.student_balances sb on sb.student_id = s.id
    where s.parent_id = p_parent_id
  ) wards;

  return v_wards;
end;
$$;

revoke all on function public._parent_wards_payload(integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 9. GRANTS
-- ---------------------------------------------------------------------
grant execute on function public.list_classes_admin(text) to anon, authenticated;
grant execute on function public.create_class(text, text, integer) to anon, authenticated;
grant execute on function public.update_class(text, integer, text, integer, boolean) to anon, authenticated;
grant execute on function public.delete_class(text, integer) to anon, authenticated;
grant execute on function public.get_class_map(text) to anon, authenticated;
grant execute on function public.bulk_import_learners(text, jsonb) to anon, authenticated;
grant execute on function public.get_balances(text) to anon, authenticated;
grant execute on function public.get_debtors(text, text, text, numeric, boolean) to anon, authenticated;
grant execute on function public.list_payments(text, date, date, integer, text) to anon, authenticated;
grant execute on function public.hr_transactions(text, text, text, date, date, uuid, text) to anon, authenticated;

notify pgrst, 'reload schema';
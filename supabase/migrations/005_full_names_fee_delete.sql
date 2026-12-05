-- =====================================================================
-- 005_full_names_fee_delete.sql
-- 1. Learners get one full_name field (first_name and last_name are kept).
-- 2. Admin can delete fee items without changing any bill, bill item, or payment.
--
-- Requires: 002_custom_auth_fixed.sql and 003 and 004 already run.
--
-- TABLES CHANGED
--   public.students            ADD COLUMN IF NOT EXISTS full_name text
--                              (backfilled from first_name and last_name)
--   public.bill_items          fee_item_id foreign key changed to ON DELETE SET NULL
--
-- FUNCTIONS CREATED OR REPLACED
--   public.save_student_full(...)         NEW. Takes one full name, splits it into
--                                         first_name and last_name so older reports still work.
--   public.list_students(text)            REPLACED. Sorted by full name, same columns.
--   public.delete_fee_item(text,integer)  REPLACED. Admin only. Returns how many
--                                         bills used the fee item. Never touches bills.
--
-- NOT CHANGED IN THIS FILE (handled by the OpenCode prompt for the import):
--   bulk_import_learners, login_parent, _parent_wards_payload, get_debtors, list_payments.
--   login_parent still works, because full_name is kept in step with first_name and last_name.
--
-- SAFETY
--   No DROP TABLE, no TRUNCATE, no DROP COLUMN.
--   The only DELETE is inside delete_fee_item, and it has a WHERE clause and an admin check.
--   The only DROP FUNCTION is for delete_fee_item, so its return type can change.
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

-- ---------------------------------------------------------------------
-- 1. FULL NAME COLUMN
-- ---------------------------------------------------------------------
alter table public.students
  add column if not exists full_name text;

update public.students
   set full_name = trim(coalesce(first_name, '') || ' ' || coalesce(last_name, ''))
 where full_name is null or trim(full_name) = '';

create index if not exists students_full_name_lower_idx
  on public.students (lower(full_name));

-- ---------------------------------------------------------------------
-- 2. SAVE A LEARNER WITH ONE FULL NAME (admin only)
--    Rules: at least two words. The first word becomes first_name,
--    the rest becomes last_name. full_name is stored as typed (trimmed).
-- ---------------------------------------------------------------------
create or replace function public.save_student_full(
  p_token text,
  p_student_id integer,
  p_full_name text,
  p_class_id integer,
  p_admission_number text,
  p_date_enrolled date,
  p_parent_name text,
  p_parent_contact text,
  p_photo_url text,
  p_is_active boolean default true
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
  v_name text;
  v_first text;
  v_last text;
  v_parent_id integer;
  v_id integer;
  v_class_ok boolean;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') <> 'admin' then
    raise exception 'Not allowed';
  end if;

  v_name := regexp_replace(trim(coalesce(p_full_name, '')), '\s+', ' ', 'g');
  if v_name = '' then
    raise exception 'Full name is required.';
  end if;
  if position(' ' in v_name) = 0 then
    raise exception 'Enter at least two names, for example Ama Serwaa Mensah.';
  end if;

  v_first := split_part(v_name, ' ', 1);
  v_last := trim(substring(v_name from length(v_first) + 1));

  if trim(coalesce(p_parent_contact, '')) = '' then
    raise exception 'Parent contact number is required.';
  end if;

  select exists (select 1 from public.classes c where c.id = p_class_id and c.is_active = true)
    into v_class_ok;
  if p_class_id is not null and not v_class_ok then
    raise exception 'That class is not active.';
  end if;

  v_parent_id := public._upsert_parent(p_parent_name, p_parent_contact);

  if p_student_id is null then
    insert into public.students (
      first_name, last_name, full_name, class_id, parent_id,
      admission_number, date_enrolled, photo_url, is_active
    ) values (
      v_first, v_last, v_name, p_class_id, v_parent_id,
      trim(p_admission_number), coalesce(p_date_enrolled, current_date),
      nullif(p_photo_url, ''), coalesce(p_is_active, true)
    )
    returning id into v_id;
  else
    update public.students
       set first_name = v_first,
           last_name = v_last,
           full_name = v_name,
           class_id = p_class_id,
           parent_id = v_parent_id,
           admission_number = trim(p_admission_number),
           date_enrolled = coalesce(p_date_enrolled, date_enrolled),
           photo_url = case
             when p_photo_url is null then photo_url
             when p_photo_url = '' then null
             else p_photo_url
           end,
           is_active = coalesce(p_is_active, is_active)
     where id = p_student_id;
    v_id := p_student_id;
  end if;

  return jsonb_build_object('id', v_id, 'full_name', v_name);
end;
$$;

-- ---------------------------------------------------------------------
-- 3. LIST LEARNERS, SORTED BY FULL NAME (same columns as before)
-- ---------------------------------------------------------------------
create or replace function public.list_students(p_token text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare v jsonb;
begin
  perform 1 from public._require_staff(p_token);

  select coalesce(jsonb_agg(row_to_json(t) order by lower(t.full_name)), '[]'::jsonb) into v
  from (
    select s.*, c.name as class_name,
           p.full_name as parent_name, p.contact_number as parent_contact
    from public.students s
    left join public.classes c on c.id = s.class_id
    left join public.parents p on p.id = s.parent_id
  ) t;

  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. FEE ITEM FOREIGN KEY: deleting a fee item clears the link, not the bill
--    Finds whatever constraint currently blocks deletion and replaces it.
-- ---------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    join pg_attribute att on att.attrelid = rel.oid and att.attnum = any(con.conkey)
    where con.contype = 'f'
      and nsp.nspname = 'public'
      and rel.relname = 'bill_items'
      and att.attname = 'fee_item_id'
  loop
    execute format('alter table public.bill_items drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.bill_items
  add constraint bill_items_fee_item_id_fkey
  foreign key (fee_item_id) references public.fee_items(id) on delete set null;

-- ---------------------------------------------------------------------
-- 5. DELETE A FEE ITEM (admin only)
--    Returns how many bills used it, so the screen can warn the admin.
--    Bills, bill items, and payments are kept unchanged. Bill items keep their
--    own description and amount, so printed bills stay correct.
-- ---------------------------------------------------------------------
drop function if exists public.delete_fee_item(text, integer);

create or replace function public.delete_fee_item(p_token text, p_id integer)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v jsonb;
  v_bills integer := 0;
  v_deleted integer := 0;
begin
  v := public.verify_session(p_token);
  if v is null or (v->>'role') <> 'admin' then
    raise exception 'Not allowed';
  end if;

  select count(distinct bill_id)::int into v_bills
  from public.bill_items
  where fee_item_id = p_id;

  delete from public.fee_items where id = p_id;
  get diagnostics v_deleted = row_count;

  return jsonb_build_object(
    'deleted', v_deleted > 0,
    'bills_using_this_fee', v_bills,
    'bills_changed', 0
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 6. GRANTS
-- ---------------------------------------------------------------------
grant execute on function public.save_student_full(text,integer,text,integer,text,date,text,text,text,boolean) to anon, authenticated;
grant execute on function public.list_students(text) to anon, authenticated;
grant execute on function public.delete_fee_item(text,integer) to anon, authenticated;

notify pgrst, 'reload schema';
-- =====================================================================
-- 006_class_bill_pdfs_fixed.sql
-- Class bill PDF data + three new Settings fields used on the PDF.
--
-- DESIGN (confirmed by the school)
--   A term's bill total ALREADY INCLUDES arrears from earlier terms.
--   Arrears are stored on the bill as a bill item with fee_item_id NULL and a
--   description containing "arrears" (for example "Arrears from last term").
--   So:
--     balance_due = this term's bill total - payments on this term's bill
--     (never below zero; if the student has no bill this term, the balance is
--      the earlier debt not yet paid)
--
-- RUN ORDER
--   schema.sql (fresh installs only) -> 002 -> 003 -> 004 -> 005 -> 006
--   005_full_names_fee_delete.sql is REQUIRED: this migration reads
--   public.students.full_name.
--
-- CHANGES
--   Table public.school_settings
--     ADD COLUMN IF NOT EXISTS email            text
--     ADD COLUMN IF NOT EXISTS next_term_starts date
--     ADD COLUMN IF NOT EXISTS bill_footer_note text
--
--   Functions replaced
--     public.admin_save_settings(text, jsonb)
--
--   Functions created
--     public.get_class_bill_data(text, integer, text, text) returns jsonb
--
--   Grants
--     EXECUTE on get_class_bill_data and admin_save_settings to anon, authenticated
--
-- TABLES/COLUMNS READ (read-only)
--   public.school_settings, public.classes, public.students,
--   public.bills, public.bill_items, public.fee_items, public.payments
--
-- SAFETY
--   * No table or column is removed.
--   * No row-removal statement is present.
--   * No bill, payment, student, or fee row is created or changed.
-- =====================================================================

do $$
begin
  if not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = '_require_role'
  ) then
    raise exception 'Run 002_custom_auth_fixed.sql first: public._require_role(text, text[]) is missing.';
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'students'
      and column_name = 'full_name'
  ) then
    raise exception 'Run 005_full_names_fee_delete.sql first: public.students.full_name is missing.';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1. NEW SETTINGS COLUMNS (all nullable)
-- ---------------------------------------------------------------------
alter table public.school_settings add column if not exists email text;
alter table public.school_settings add column if not exists next_term_starts date;
alter table public.school_settings add column if not exists bill_footer_note text;

-- ---------------------------------------------------------------------
-- 2. SAVE SETTINGS (admin only)
-- ---------------------------------------------------------------------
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
    allow_overpayment = coalesce((p_patch->>'allow_overpayment')::boolean, allow_overpayment),
    email = coalesce(p_patch->>'email', email),
    next_term_starts = case
      when p_patch ? 'next_term_starts' then nullif(p_patch->>'next_term_starts','')::date
      else next_term_starts
    end,
    bill_footer_note = coalesce(p_patch->>'bill_footer_note', bill_footer_note)
  where id = 1
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

-- ---------------------------------------------------------------------
-- 3. CLASS BILL DATA (admin, accountant, hr)
--
--   bill        : this term's bill (null if the student has no bill this term)
--   arrears     : arrears shown on the PDF. Taken from the arrears bill item when
--                 the bill exists; otherwise the unpaid earlier debt.
--   items       : the term's fee items in the order they were added.
--                 Arrears rows are excluded (shown separately as "arrears").
--   term_paid   : payments on this term's bill
--   total_paid  : all payments for the student
--   balance_due : this term's bill total - payments on this term's bill,
--                 never below zero. Without a bill: unpaid earlier debt.
-- ---------------------------------------------------------------------
create or replace function public.get_class_bill_data(
  p_token text,
  p_class_id integer,
  p_academic_year text,
  p_term text
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_class record;
  v_settings jsonb;
  v_students jsonb;
begin
  perform 1 from public._require_role(p_token, array['admin','accountant','hr']);

  select c.id, c.name into v_class
  from public.classes c
  where c.id = p_class_id;

  if v_class.id is null then
    raise exception 'Class not found.';
  end if;

  select coalesce(to_jsonb(ss), '{}'::jsonb) into v_settings
  from public.school_settings ss
  where ss.id = 1;

  with term_bills as (
    select b.id, b.student_id, b.term, b.academic_year, b.total_amount
    from public.bills b
    where b.academic_year = p_academic_year
      and b.term = p_term
  ),
  earlier_bills as (
    select b.student_id, sum(b.total_amount) as total
    from public.bills b
    where b.academic_year < p_academic_year
       or (
         b.academic_year = p_academic_year
         and (case b.term when 'Term 1' then 1 when 'Term 2' then 2 when 'Term 3' then 3 else 99 end)
           < (case p_term when 'Term 1' then 1 when 'Term 2' then 2 when 'Term 3' then 3 else 99 end)
       )
    group by b.student_id
  ),
  payment_totals as (
    select p.student_id, sum(p.amount) as total
    from public.payments p
    group by p.student_id
  ),
  other_payments as (
    -- payments NOT made on this term's bill (i.e. made against earlier debt)
    select p.student_id, sum(p.amount) as total
    from public.payments p
    left join term_bills tb on tb.student_id = p.student_id
    where tb.id is null
       or p.bill_id is distinct from tb.id
    group by p.student_id
  ),
  term_payments as (
    select p.student_id, sum(p.amount) as total
    from public.payments p
    join term_bills tb on tb.id = p.bill_id
    group by p.student_id
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'student_id', s.id,
        'full_name', s.full_name,
        'admission_number', s.admission_number,
        'bill', case
          when tb.id is null then null
          else jsonb_build_object(
            'id', tb.id,
            'term', tb.term,
            'academic_year', tb.academic_year,
            'total_amount', tb.total_amount,
            'items', coalesce((
              select jsonb_agg(
                       jsonb_build_object(
                         'description', bi.description,
                         'amount', bi.amount
                       )
                       order by bi.id
                     )
              from public.bill_items bi
              where bi.bill_id = tb.id
                and not (
                  bi.fee_item_id is null
                  and lower(bi.description) like '%arrears%'
                )
            ), '[]'::jsonb)
          )
        end,
        'arrears', case
          when tb.id is not null then coalesce((
            select sum(bi.amount)
            from public.bill_items bi
            where bi.bill_id = tb.id
              and bi.fee_item_id is null
              and lower(bi.description) like '%arrears%'
          ), 0)
          else greatest(0, coalesce(eb.total, 0) - coalesce(op.total, 0))
        end,
        'term_paid', coalesce(tp.total, 0),
        'total_paid', coalesce(pt.total, 0),
        'balance_due', case
          when tb.id is not null
            then greatest(0, coalesce(tb.total_amount, 0) - coalesce(tp.total, 0))
          else greatest(0, coalesce(eb.total, 0) - coalesce(op.total, 0))
        end
      )
      order by lower(s.full_name), s.admission_number, s.id
    ),
    '[]'::jsonb
  )
  into v_students
  from public.students s
  left join term_bills tb on tb.student_id = s.id
  left join earlier_bills eb on eb.student_id = s.id
  left join payment_totals pt on pt.student_id = s.id
  left join other_payments op on op.student_id = s.id
  left join term_payments tp on tp.student_id = s.id
  where s.class_id = p_class_id
    and s.is_active = true;

  return jsonb_build_object(
    'settings', v_settings,
    'class_id', v_class.id,
    'class_name', v_class.name,
    'students', v_students
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 4. GRANTS
-- ---------------------------------------------------------------------
grant execute on function public.get_class_bill_data(text, integer, text, text)
  to anon, authenticated;
grant execute on function public.admin_save_settings(text, jsonb)
  to anon, authenticated;

notify pgrst, 'reload schema';
-- Credit payment history and secure balance collection RPC.
-- Run after schema.sql or branch_access.sql.

create table if not exists public.credit_payments (
    id uuid primary key default gen_random_uuid(),
    sale_id uuid not null references public.sales(id) on delete cascade,
    branch_id uuid not null references public.branches(id) on delete cascade,
    amount numeric(12, 2) not null check (amount > 0),
    payment_method text not null check (payment_method in ('cash', 'upi', 'card')),
    notes text,
    received_by uuid references auth.users(id) on delete set null,
    received_by_name text,
    created_at timestamptz not null default now()
);

alter table public.credit_payments
    add column if not exists payment_date date;
update public.credit_payments
set payment_date = created_at::date
where payment_date is null;
alter table public.credit_payments
    alter column payment_date set default current_date,
    alter column payment_date set not null;

create index if not exists credit_payments_sale_date_idx
    on public.credit_payments(sale_id, created_at desc);
create index if not exists credit_payments_branch_date_idx
    on public.credit_payments(branch_id, created_at desc);

alter table public.credit_payments enable row level security;

drop policy if exists credit_payments_owner_read on public.credit_payments;
drop policy if exists credit_payments_staff_read on public.credit_payments;

create policy credit_payments_owner_read
    on public.credit_payments for select to authenticated
    using (public.current_role() = 'owner');

create policy credit_payments_staff_read
    on public.credit_payments for select to authenticated
    using (branch_id = public.current_branch());

grant select on public.credit_payments to authenticated;

drop function if exists public.record_credit_payment(uuid, numeric, text, text);

create or replace function public.record_credit_payment(
    p_sale_id uuid,
    p_amount numeric,
    p_payment_method text,
    p_notes text default null,
    p_payment_date date default current_date
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    u uuid := auth.uid();
    r text;
    assigned_branch uuid;
    cashier_name text;
    sale_branch uuid;
    sale_total numeric(12, 2);
    paid_at_sale numeric(12, 2);
    paid_later numeric(12, 2);
    balance_due numeric(12, 2);
    payment_id uuid;
begin
    if u is null then
        raise exception 'Sign in before recording a credit payment.';
    end if;
    if p_amount is null or p_amount <= 0 then
        raise exception 'Payment amount must be greater than zero.';
    end if;
    if p_payment_method is null or p_payment_method not in ('cash', 'upi', 'card') then
        raise exception 'Choose cash, UPI, or card for this payment.';
    end if;
    if p_payment_date is null then
        raise exception 'Choose a payment date.';
    end if;

    select role, branch_id, full_name
      into r, assigned_branch, cashier_name
    from public.profiles
    where id = u and is_active = true;
    if not found then
        raise exception 'No active access profile is assigned to this account.';
    end if;

    select branch_id, total_amount, least(total_amount, greatest(0, coalesce(tendered_amount, 0)))
      into sale_branch, sale_total, paid_at_sale
    from public.sales
    where id = p_sale_id
    for update;
    if not found then
        raise exception 'Credit bill was not found.';
    end if;
    if r <> 'owner' and (r not in ('manager', 'cashier') or assigned_branch is distinct from sale_branch) then
        raise exception 'You can only collect credit for your assigned branch.';
    end if;

    select coalesce(sum(amount), 0)
      into paid_later
    from public.credit_payments
    where sale_id = p_sale_id;
    balance_due := greatest(0, sale_total - paid_at_sale - paid_later);
    if round(p_amount, 2) > balance_due then
        raise exception 'Payment is greater than the remaining balance of %.', balance_due;
    end if;

    insert into public.credit_payments(
        sale_id, branch_id, amount, payment_method, notes, received_by, received_by_name, payment_date
    ) values (
        p_sale_id, sale_branch, round(p_amount, 2), p_payment_method,
        nullif(trim(p_notes), ''), u, coalesce(cashier_name, 'Staff'), p_payment_date
    ) returning id into payment_id;

    return jsonb_build_object(
        'success', true,
        'payment_id', payment_id,
        'balance_due', round(balance_due - p_amount, 2)
    );
end;
$$;

revoke all on function public.record_credit_payment(uuid, numeric, text, text, date) from public;
grant execute on function public.record_credit_payment(uuid, numeric, text, text, date) to authenticated;

-- Allocate a customer-level payment to their oldest outstanding credit bills first.
create or replace function public.record_customer_credit_payment(
    p_customer_name text,
    p_customer_phone text,
    p_branch_id uuid,
    p_amount numeric,
    p_payment_method text,
    p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    u uuid := auth.uid();
    r text;
    assigned_branch uuid;
    cashier_name text;
    normalized_phone text := regexp_replace(coalesce(p_customer_phone, ''), '[^0-9]', '', 'g');
    sale_record record;
    sale_paid numeric(12, 2);
    sale_due numeric(12, 2);
    amount_left numeric(12, 2);
    amount_for_sale numeric(12, 2);
    total_due numeric(12, 2) := 0;
    allocations jsonb := '[]'::jsonb;
begin
    if u is null then
        raise exception 'Sign in before recording a credit payment.';
    end if;
    if p_amount is null or round(p_amount, 2) <= 0 then
        raise exception 'Payment amount must be greater than zero.';
    end if;
    if p_payment_method is null or p_payment_method not in ('cash', 'upi', 'card') then
        raise exception 'Choose cash, UPI, or card for this payment.';
    end if;
    if normalized_phone = '' and nullif(trim(p_customer_name), '') is null then
        raise exception 'Customer name or phone is required.';
    end if;
    if normalized_phone = '' and p_branch_id is null then
        raise exception 'Choose a branch to identify this customer.';
    end if;

    select role, branch_id, full_name
      into r, assigned_branch, cashier_name
    from public.profiles
    where id = u and is_active = true;
    if not found then
        raise exception 'No active access profile is assigned to this account.';
    end if;
    if r <> 'owner' and (r not in ('manager', 'cashier') or p_branch_id is distinct from assigned_branch) then
        raise exception 'You can only collect credit for your assigned branch.';
    end if;

    amount_left := round(p_amount, 2);
    for sale_record in
        select s.id, s.branch_id, s.total_amount, s.tendered_amount, s.invoice_no
        from public.sales s
        where s.payment_method = 'credit'
          and (p_branch_id is null or s.branch_id = p_branch_id)
          and (
              (normalized_phone <> '' and regexp_replace(coalesce(s.customer_phone, ''), '[^0-9]', '', 'g') = normalized_phone)
              or
              (normalized_phone = '' and lower(trim(coalesce(s.customer_name, ''))) = lower(trim(p_customer_name)))
          )
        order by s.created_at asc, s.id asc
        for update of s
    loop
        select coalesce(sum(cp.amount), 0)
          into sale_paid
        from public.credit_payments cp
        where cp.sale_id = sale_record.id;
        sale_due := greatest(0, sale_record.total_amount - least(sale_record.total_amount, greatest(0, coalesce(sale_record.tendered_amount, 0))) - sale_paid);
        total_due := total_due + sale_due;
    end loop;

    if round(p_amount, 2) > total_due then
        raise exception 'Payment is greater than this customer''s outstanding balance of %.', total_due;
    end if;

    amount_left := round(p_amount, 2);
    for sale_record in
        select s.id, s.branch_id, s.total_amount, s.tendered_amount, s.invoice_no
        from public.sales s
        where s.payment_method = 'credit'
          and (p_branch_id is null or s.branch_id = p_branch_id)
          and (
              (normalized_phone <> '' and regexp_replace(coalesce(s.customer_phone, ''), '[^0-9]', '', 'g') = normalized_phone)
              or
              (normalized_phone = '' and lower(trim(coalesce(s.customer_name, ''))) = lower(trim(p_customer_name)))
          )
        order by s.created_at asc, s.id asc
        for update of s
    loop
        exit when amount_left <= 0;
        select coalesce(sum(cp.amount), 0)
          into sale_paid
        from public.credit_payments cp
        where cp.sale_id = sale_record.id;
        sale_due := greatest(0, sale_record.total_amount - least(sale_record.total_amount, greatest(0, coalesce(sale_record.tendered_amount, 0))) - sale_paid);
        if sale_due <= 0 then
            continue;
        end if;
        amount_for_sale := least(sale_due, amount_left);
        insert into public.credit_payments(
            sale_id, branch_id, amount, payment_method, notes, received_by, received_by_name
        ) values (
            sale_record.id, sale_record.branch_id, amount_for_sale, p_payment_method,
            nullif(trim(p_notes), ''), u, coalesce(cashier_name, 'Staff')
        );
        allocations := allocations || jsonb_build_array(jsonb_build_object(
            'sale_id', sale_record.id,
            'invoice_no', sale_record.invoice_no,
            'amount', amount_for_sale
        ));
        amount_left := amount_left - amount_for_sale;
    end loop;

    return jsonb_build_object(
        'success', true,
        'amount_paid', round(p_amount, 2),
        'amount_remaining', greatest(0, total_due - round(p_amount, 2)),
        'allocations', allocations
    );
end;
$$;

revoke all on function public.record_customer_credit_payment(text, text, uuid, numeric, text, text) from public;
grant execute on function public.record_customer_credit_payment(text, text, uuid, numeric, text, text) to authenticated;

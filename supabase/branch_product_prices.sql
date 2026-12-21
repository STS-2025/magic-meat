-- Branch-specific product price overrides.
-- Run after schema.sql or branch_access.sql on an existing project.

create table if not exists public.branch_product_prices (
    branch_id uuid not null references public.branches(id) on delete cascade,
    product_id uuid not null references public.products(id) on delete cascade,
    price_per_kg numeric(12, 2) not null check (price_per_kg >= 0),
    updated_by uuid references auth.users(id) on delete set null default auth.uid(),
    updated_at timestamptz not null default now(),
    primary key (branch_id, product_id)
);

create index if not exists branch_product_prices_product_idx
    on public.branch_product_prices(product_id);

alter table public.branch_product_prices enable row level security;

drop policy if exists branch_product_prices_owner_all on public.branch_product_prices;
drop policy if exists branch_product_prices_staff_read on public.branch_product_prices;

create policy branch_product_prices_owner_all
    on public.branch_product_prices for all to authenticated
    using (exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.role = 'owner' and p.is_active = true
    ))
    with check (exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.role = 'owner' and p.is_active = true
    ));

create policy branch_product_prices_staff_read
    on public.branch_product_prices for select to authenticated
    using (exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.is_active = true
          and (p.role = 'owner' or p.branch_id = branch_product_prices.branch_id)
    ));

grant select, insert, update, delete on public.branch_product_prices to authenticated;

create or replace function public.create_sale(
    p_customer_name text default null,
    p_customer_phone text default null,
    p_payment_method text default 'cash',
    p_tendered_amount numeric default 0,
    p_items jsonb default '[]'::jsonb,
    p_branch_id uuid default null
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
    u uuid := auth.uid();
    b uuid;
    r text;
    cashier_display text := 'Cashier';
    sid uuid;
    inv bigint;
    total numeric(12, 2) := 0;
    it jsonb;
    pr public.products%rowtype;
    q bigint;
    cstyle text;
    line numeric(12, 2);
    effective_price numeric(12, 2);
    curr_stock bigint;
    invoice_code text;
begin
    if u is null then
        raise exception 'Sign in with an assigned branch profile before saving.';
    end if;

    select role, branch_id, full_name into r, b, cashier_display
    from public.profiles where id = u and is_active = true;
    if not found then
        raise exception 'No active access profile is assigned to this account.';
    end if;

    if r = 'owner' then
        b := coalesce(p_branch_id, b);
    elsif b is null or (p_branch_id is not null and p_branch_id <> b) then
        raise exception 'You can only make sales for your assigned branch.';
    end if;

    if b is null then
        raise exception 'No active branch assigned for billing.';
    end if;
    if p_payment_method not in ('cash', 'upi', 'card', 'credit') then
        raise exception 'Invalid payment method: %', p_payment_method;
    end if;
    if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
        raise exception 'Cart cannot be empty.';
    end if;

    -- Use this branch's override when present, otherwise keep the product's base price.
    for it in select value from jsonb_array_elements(p_items) loop
        q := (it->>'qty_grams')::bigint;
        if q <= 0 then raise exception 'Invalid weight: % grams', q; end if;

        select * into pr from public.products
        where id = (it->>'product_id')::uuid and is_active = true;
        if not found then raise exception 'Product not found or inactive'; end if;
        if pr.branch_id is not null and pr.branch_id <> b then
            raise exception 'This product is not available at the selected branch.';
        end if;

        select coalesce(bp.price_per_kg, pr.price_per_kg) into effective_price
        from (select 1) as seed
        left join public.branch_product_prices bp
          on bp.branch_id = b and bp.product_id = pr.id;

        insert into public.branch_inventory(branch_id, product_id, stock_grams)
        values (b, pr.id, 0)
        on conflict (branch_id, product_id) do nothing;
        select stock_grams into curr_stock from public.branch_inventory
        where branch_id = b and product_id = pr.id for update;

        total := total + (q::numeric / 1000.0) * effective_price;
    end loop;

    insert into public.sales(
        branch_id, cashier_id, cashier_name, customer_name, customer_phone,
        payment_method, subtotal, total_amount, tendered_amount, change_amount, status
    ) values (
        b, u, coalesce(cashier_display, 'Cashier'),
        nullif(trim(p_customer_name), ''), nullif(trim(p_customer_phone), ''),
        p_payment_method, round(total, 2), round(total, 2),
        coalesce(p_tendered_amount, total),
        greatest(0, coalesce(p_tendered_amount, total) - round(total, 2)),
        'completed'
    ) returning id, invoice_no into sid, inv;

    for it in select value from jsonb_array_elements(p_items) loop
        q := (it->>'qty_grams')::bigint;
        cstyle := coalesce(it->>'cutting_style', 'Curry Cut');
        select * into pr from public.products where id = (it->>'product_id')::uuid;

        select coalesce(bp.price_per_kg, pr.price_per_kg) into effective_price
        from (select 1) as seed
        left join public.branch_product_prices bp
          on bp.branch_id = b and bp.product_id = pr.id;
        line := round((q::numeric / 1000.0) * effective_price, 2);

        insert into public.sale_items(
            sale_id, product_id, product_name, category, qty_grams,
            price_per_kg, cutting_style, line_total
        ) values (sid, pr.id, pr.name, pr.category, q, effective_price, cstyle, line);

        update public.branch_inventory
        set stock_grams = greatest(0, stock_grams - q), last_updated = now()
        where branch_id = b and product_id = pr.id;

        insert into public.stock_movements(
            branch_id, product_id, movement_type, qty_grams, reference_id, notes, created_by
        ) values (b, pr.id, 'sale', -q, sid, 'Sale Bill #' || inv, u);
    end loop;

    invoice_code := 'MM-' || to_char(now(), 'YYYYMMDD') || '-' || lpad(inv::text, 4, '0');
    return jsonb_build_object(
        'success', true, 'sale_id', sid, 'invoice_no', inv,
        'invoice_code', invoice_code, 'total_amount', round(total, 2), 'created_at', now()
    );
end;
$$;

revoke execute on function public.create_sale(text, text, text, numeric, jsonb, uuid) from anon;
grant execute on function public.create_sale(text, text, text, numeric, jsonb, uuid) to authenticated;

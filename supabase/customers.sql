-- Standalone customer directory. Run after schema.sql and branch_access.sql.
create table if not exists public.customers (
    id uuid primary key default gen_random_uuid(),
    name text not null check (length(trim(name)) > 0),
    phone text check (phone is null or length(trim(phone)) > 0),
    address text,
    branch_id uuid references public.branches(id) on delete set null,
    is_archived boolean not null default false,
    created_at timestamptz not null default now()
);

alter table public.customers
    add column if not exists branch_id uuid references public.branches(id) on delete set null;
alter table public.customers alter column phone drop not null;
alter table public.customers drop constraint if exists customers_phone_check;
alter table public.customers add constraint customers_phone_check
    check (phone is null or length(trim(phone)) > 0);
alter table public.customers
    add column if not exists is_archived boolean not null default false;

create index if not exists customers_name_idx on public.customers (lower(name));
create index if not exists customers_phone_idx on public.customers (phone);

alter table public.customers enable row level security;
drop policy if exists customers_staff_read on public.customers;
drop policy if exists customers_staff_insert on public.customers;
drop policy if exists customers_owner_update on public.customers;
drop policy if exists customers_owner_delete on public.customers;

create policy customers_staff_read on public.customers
    for select to authenticated
    using (
        public.current_role() = 'owner'
        or (public.current_role() in ('manager', 'cashier') and branch_id = public.current_branch())
    );
create policy customers_staff_insert on public.customers
    for insert to authenticated
    with check (
        (public.current_role() = 'owner' and branch_id is not null)
        or (public.current_role() in ('manager', 'cashier') and branch_id = public.current_branch())
    );
create policy customers_owner_update on public.customers
    for update to authenticated
    using (
        public.current_role() = 'owner'
        or (public.current_role() in ('manager', 'cashier') and branch_id = public.current_branch())
    )
    with check (
        (public.current_role() = 'owner' and branch_id is not null)
        or (public.current_role() in ('manager', 'cashier') and branch_id = public.current_branch())
    );
create policy customers_owner_delete on public.customers
    for delete to authenticated
    using (
        public.current_role() = 'owner'
        or (public.current_role() in ('manager', 'cashier') and branch_id = public.current_branch())
    );

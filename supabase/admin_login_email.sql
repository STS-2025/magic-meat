-- Return active owner Auth emails so the shared Admin login can check each account.

create or replace function public.get_admin_login_email()
returns text
language sql
stable
security definer
set search_path = public, auth
as $$
    select u.email
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.role = 'owner'
      and p.is_active = true
      and u.email is not null
    order by p.created_at asc
    limit 1;
$$;

revoke all on function public.get_admin_login_email() from public;
grant execute on function public.get_admin_login_email() to anon, authenticated;

create or replace function public.get_admin_login_emails()
returns setof text
language sql
stable
security definer
set search_path = public, auth
as $$
    select u.email
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.role = 'owner'
      and p.is_active = true
      and u.email is not null
    order by p.created_at asc;
$$;

revoke all on function public.get_admin_login_emails() from public;
grant execute on function public.get_admin_login_emails() to anon, authenticated;

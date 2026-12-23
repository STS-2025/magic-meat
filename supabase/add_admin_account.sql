-- First create and confirm this person's user in Supabase Dashboard > Authentication > Users.
-- Replace the email and display name below, then run this in the Supabase SQL Editor.
-- The account signs in with the password set in Supabase Auth and can request its own reset link.

insert into public.profiles (id, full_name, role, branch_id, is_active)
select u.id, 'Name', 'owner', null, true
from auth.users u
where lower(u.email) = lower('example45@gmail.com')
on conflict (id) do update
set full_name = excluded.full_name,
    role = excluded.role,
    branch_id = null,
    is_active = true;

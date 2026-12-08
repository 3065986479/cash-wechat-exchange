-- ============================================
-- 现金换微信钱包登记系统 · Supabase 数据库脚本
-- 在 Supabase 控制台 → SQL Editor 中整体执行一次
-- ============================================

-- 1. 用户资料表（每个登录账号一条，额度/次数由管理员在这里设置）
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  display_name text not null default '',
  role text not null default 'user' check (role in ('admin', 'user')),
  monthly_limit numeric(12,2) not null default 0,   -- 本月可用额度（元），0 表示未设置
  monthly_count_limit integer not null default 0,   -- 本月可用次数，0 表示未设置
  created_at timestamptz not null default now()
);

-- 2. 兑换登记表（每一笔现金换微信钱包记录）
create table if not exists public.exchanges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),  -- 单次金额
  occurred_at timestamptz not null default now(),    -- 登记时间
  note text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists exchanges_user_time_idx on public.exchanges (user_id, occurred_at desc);

-- 3. 权限判断函数：管理员可读全部；security definer 避免 RLS 递归
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  );
$$;

-- 4. 新用户注册后自动创建资料行
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, username, display_name)
  values (
    new.id,
    split_part(new.email, '@', 1),
    coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 5. 行级安全策略（RLS）
alter table public.profiles enable row level security;
alter table public.exchanges enable row level security;

drop policy if exists "profiles_select" on public.profiles;
create policy "profiles_select" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());

drop policy if exists "profiles_update_admin" on public.profiles;
create policy "profiles_update_admin" on public.profiles
  for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "exchanges_select" on public.exchanges;
create policy "exchanges_select" on public.exchanges
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "exchanges_insert_own" on public.exchanges;
create policy "exchanges_insert_own" on public.exchanges
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "exchanges_update_own" on public.exchanges;
create policy "exchanges_update_own" on public.exchanges
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "exchanges_delete" on public.exchanges;
create policy "exchanges_delete" on public.exchanges
  for delete to authenticated
  using (user_id = auth.uid() or public.is_admin());

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.profiles, public.exchanges to authenticated;
grant execute on function public.is_admin() to authenticated;

-- 6. 把第一个账号提升为管理员：把下面的用户名换成实际用户名后单独执行
-- update public.profiles set role = 'admin', display_name = '管理员' where username = 'admin';

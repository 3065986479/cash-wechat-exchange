-- ============================================
-- 转账申请模块 · 数据库迁移脚本
-- 在 Supabase SQL Editor 中执行（在 schema.sql 之后）
-- ============================================

-- 1. 全局配置（用户可读，管理员可改）
create table if not exists public.app_config (
  id boolean primary key default true check (id),
  max_single_amount numeric(12,2) not null default 500,
  new_user_min_amount numeric(12,2) not null default 50,
  fee_rate numeric(6,4) not null default 0.01,
  max_working_days integer not null default 3,
  updated_at timestamptz not null default now()
);
insert into public.app_config (id) values (true) on conflict do nothing;

alter table public.app_config enable row level security;
drop policy if exists "config_read" on public.app_config;
create policy "config_read" on public.app_config for select to authenticated using (true);
drop policy if exists "config_update_admin" on public.app_config;
create policy "config_update_admin" on public.app_config for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select, update on public.app_config to authenticated;

-- 2. 仅管理员/后端函数可读的配置（PushPlus token、站点地址）
create table if not exists public.secrets (
  key text primary key,
  value text not null default ''
);
insert into public.secrets(key, value) values
  ('pushplus_token', ''),
  ('site_url', 'https://3065986479.github.io/cash-wechat-exchange/')
on conflict do nothing;
alter table public.secrets enable row level security;

-- 3. 用户资料扩展
alter table public.profiles add column if not exists min_amount numeric(12,2) not null default 50;
alter table public.profiles add column if not exists success_count integer not null default 0;
alter table public.profiles add column if not exists avatar_url text not null default '';
update public.profiles set min_amount = 50 where min_amount is null or min_amount <= 0;

-- 4. 收款码
create table if not exists public.payment_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  name text not null,
  url text not null,
  created_at timestamptz not null default now()
);
alter table public.payment_codes enable row level security;
drop policy if exists "codes_select" on public.payment_codes;
create policy "codes_select" on public.payment_codes for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
drop policy if exists "codes_insert" on public.payment_codes;
create policy "codes_insert" on public.payment_codes for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "codes_delete" on public.payment_codes;
create policy "codes_delete" on public.payment_codes for delete to authenticated
  using (user_id = auth.uid());
grant select, insert, delete on public.payment_codes to authenticated;

-- 5. 转账申请
create table if not exists public.requests (
  id uuid primary key default gen_random_uuid(),
  short_code text not null unique,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  fee numeric(12,2) not null default 0,
  actual_amount numeric(12,2) not null,
  use_food boolean not null default false,
  food_content text not null default '',
  payment_code_name text not null default '',
  payment_code_url text not null default '',
  expected_time timestamptz not null,
  code_sent_at timestamptz not null default now(),
  supplemented_at timestamptz,
  urgent boolean not null default false,
  status text not null default 'pending' check (status in ('pending','approved','rejected','completed')),
  reject_reason text not null default '',
  read_at timestamptz,
  approval_token text unique,
  token_expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  completed_at timestamptz
);
create index if not exists requests_user_time_idx on public.requests (user_id, created_at desc);
create index if not exists requests_status_idx on public.requests (status, created_at desc);

alter table public.requests enable row level security;
drop policy if exists "requests_select" on public.requests;
create policy "requests_select" on public.requests for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
drop policy if exists "requests_insert" on public.requests;
create policy "requests_insert" on public.requests for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "requests_admin_update" on public.requests;
create policy "requests_admin_update" on public.requests for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant select, insert, update on public.requests to authenticated;

-- 6. 审计日志（仅管理员可读，写入通过 SQL 函数）
create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid,
  actor_name text not null default '系统',
  action text not null,
  target text not null default '',
  detail text not null default '',
  created_at timestamptz not null default now()
);
alter table public.audit_logs enable row level security;
drop policy if exists "audit_select_admin" on public.audit_logs;
create policy "audit_select_admin" on public.audit_logs for select to authenticated
  using (public.is_admin());
grant select on public.audit_logs to authenticated;

-- 7. 对象存储桶（头像、收款码，公开读）
insert into storage.buckets (id, name, public) values
  ('avatars', 'avatars', true),
  ('payment-codes', 'payment-codes', true)
on conflict do nothing;

drop policy if exists "avatars_owner_all" on storage.objects;
create policy "avatars_owner_all" on storage.objects for all to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "codes_owner_all" on storage.objects;
create policy "codes_owner_all" on storage.objects for all to authenticated
  using (bucket_id = 'payment-codes' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'payment-codes' and (storage.foldername(name))[1] = auth.uid()::text);

-- 8. 新用户建档时读取全局起始额度
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_min numeric;
begin
  select new_user_min_amount into v_min from public.app_config limit 1;
  insert into public.profiles (id, username, display_name, min_amount)
  values (
    new.id,
    split_part(new.email, '@', 1),
    coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1)),
    coalesce(v_min, 50)
  )
  on conflict (id) do nothing;
  return new;
end $$;

-- 9. PushPlus 推送（通过 pg_net 从数据库发出，浏览器不需要 token）
do $$
begin
  create extension if not exists pg_net with schema extensions;
exception when others then
  raise notice 'pg_net 不可用：%', sqlerrm;
end $$;

create or replace function public.push_plus(p_title text, p_content text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare v_token text; v_site text;
begin
  select value into v_token from public.secrets where key = 'pushplus_token';
  if coalesce(v_token, '') = '' then return; end if;
  perform net.http_post(
    url := 'http://www.pushplus.plus/send',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := jsonb_build_object(
      'token', v_token,
      'title', p_title,
      'content', p_content,
      'template', 'html'
    )::text
  );
end $$;

-- 10. 审计日志写入函数
create or replace function public.log_action(p_action text, p_target text, p_detail text)
returns void language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  select coalesce(display_name, username) into v_name from public.profiles where id = auth.uid();
  insert into public.audit_logs(actor_id, actor_name, action, target, detail)
  values (auth.uid(), coalesce(v_name, '系统'), p_action, coalesce(p_target, ''), coalesce(p_detail, ''));
end $$;
grant execute on function public.log_action(text, text, text) to authenticated;

-- 11. 提交申请后推送管理员（含快速审批短链）
create or replace function public.on_request_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_name text; v_site text; v_link text; v_content text; v_fee text;
begin
  select coalesce(display_name, username) into v_name from public.profiles where id = new.user_id;
  select value into v_site from public.secrets where key = 'site_url';
  v_link := rtrim(coalesce(v_site, ''), '/') || '/s/' || new.short_code || '?t=' || new.approval_token;
  v_fee := case when new.fee = 0 then 'FREE' else new.fee::text end;
  v_content := '申请人：' || coalesce(v_name, '') ||
    '<br>目标金额：' || new.amount::text ||
    '<br>手续费：' || v_fee ||
    '<br>实际到账：' || new.actual_amount::text ||
    '<br>期望到账：' || to_char(new.expected_time at time zone 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI') ||
    case when new.use_food then '<br>FOOD：' || new.food_content else '' end ||
    case when new.urgent then '<br><b>加急/特批申请</b>' else '' end ||
    '<br><br><a href="' || v_link || '">【快速审批】</a>';
  perform public.push_plus('新转账申请待审批', v_content);
  return new;
end $$;

drop trigger if exists on_request_insert on public.requests;
create trigger on_request_insert after insert on public.requests
  for each row execute function public.on_request_insert();

-- 12. 一次性 token 审批（批准后 token 立即作废，防重复点击）
create or replace function public.approve_request(
  p_token text, p_action text, p_reason text default '', p_confirm boolean default false
) returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.requests%rowtype; v_name text;
begin
  select * into r from public.requests where approval_token = p_token;
  if not found then return jsonb_build_object('ok', false, 'msg', '链接无效'); end if;
  if now() > r.token_expires_at then return jsonb_build_object('ok', false, 'msg', '链接已过期，请联系管理员'); end if;
  if r.status <> 'pending' then return jsonb_build_object('ok', false, 'msg', '该申请已处理'); end if;
  if p_action not in ('approved', 'rejected') then return jsonb_build_object('ok', false, 'msg', '操作无效'); end if;
  if p_action = 'rejected' and coalesce(trim(p_reason), '') = '' then
    return jsonb_build_object('ok', false, 'msg', '请填写打回原因');
  end if;
  if r.urgent and p_action = 'approved' and not p_confirm then
    return jsonb_build_object('ok', false, 'msg', '该申请为加急特批，请勾选二次确认');
  end if;

  select coalesce(display_name, username) into v_name from public.profiles where id = r.user_id;
  update public.requests
     set status = p_action,
         reject_reason = case when p_action = 'rejected' then p_reason else '' end,
         processed_at = now(),
         read_at = coalesce(read_at, now()),
         approval_token = null
   where id = r.id;

  insert into public.audit_logs(actor_name, action, target, detail)
  values ('快速审批链接', case when p_action = 'approved' then '批准申请' else '打回申请' end, r.id::text,
          coalesce(v_name, '') || ' 金额 ' || r.amount::text ||
          case when p_action = 'rejected' then ' 原因：' || p_reason else '' end);

  perform public.push_plus(
    '转账申请' || case when p_action = 'approved' then '已批准' else '已打回' end,
    coalesce(v_name, '') || '，目标金额 ' || r.amount::text || '。' ||
    case when p_action = 'approved' then '已批准，请等待到账。' else '已打回，原因：' || p_reason end
  );
  return jsonb_build_object('ok', true, 'status', p_action);
end $$;
grant execute on function public.approve_request(text, text, text, boolean) to authenticated;
grant execute on function public.approve_request(text, text, text) to authenticated;
grant execute on function public.approve_request(text, text) to authenticated;

-- 13. 标记到账：成功次数 +1，最低起始额度 +50（封顶 500），并推送提醒
create or replace function public.mark_completed(p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.requests%rowtype; v_min numeric; v_name text;
begin
  if not public.is_admin() then raise exception '无权限'; end if;
  select * into r from public.requests where id = p_request_id;
  if not found then return jsonb_build_object('ok', false, 'msg', '申请不存在'); end if;
  if r.status <> 'approved' then return jsonb_build_object('ok', false, 'msg', '只有已批准的申请才能标记到账'); end if;

  update public.requests set status = 'completed', completed_at = now() where id = r.id;
  update public.profiles
     set success_count = success_count + 1,
         min_amount = least(500, min_amount + 50)
   where id = r.user_id
  returning min_amount into v_min;
  select coalesce(display_name, username) into v_name from public.profiles where id = r.user_id;

  insert into public.audit_logs(actor_name, action, target, detail)
  values (coalesce((select coalesce(display_name, username) from public.profiles where id = auth.uid()), '管理员'),
          '标记到账', r.id::text,
          coalesce(v_name, '') || ' 已完成到账，最低起始额度升至 ' || v_min::text);
  perform public.push_plus('转账已完成到账',
    coalesce(v_name, '') || '，到账金额 ' || r.actual_amount::text ||
    '。恭喜成功转账一次，当前最低起始额度已升至 ' || v_min::text || ' 元。');
  return jsonb_build_object('ok', true, 'min_amount', v_min);
end $$;

-- 14. 管理员手动微调额度：每次 +2 元，封顶 500，留审计记录
create or replace function public.adjust_min_amount(p_user_id uuid)
returns numeric language plpgsql security definer set search_path = public as $$
declare v_min numeric; v_name text;
begin
  if not public.is_admin() then raise exception '无权限'; end if;
  update public.profiles set min_amount = least(500, min_amount + 2)
   where id = p_user_id
  returning min_amount, coalesce(display_name, username) into v_min, v_name;
  if v_min is null then raise exception '用户不存在'; end if;
  insert into public.audit_logs(actor_name, action, target, detail)
  values (coalesce((select coalesce(display_name, username) from public.profiles where id = auth.uid()), '管理员'),
          '额度微调', p_user_id::text,
          coalesce(v_name, '') || ' 最低起始额度 +2 元，当前 ' || v_min::text);
  return v_min;
end $$;

-- 15. 管理员删除账号 / 重置密码（若 Supabase 权限不足会返回错误信息）
create or replace function public.admin_delete_user(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception '无权限'; end if;
  perform auth.admin.delete_user(p_user_id);
  insert into public.audit_logs(actor_name, action, target, detail)
  values (coalesce((select coalesce(display_name, username) from public.profiles where id = auth.uid()), '管理员'),
          '删除用户', p_user_id::text, '');
  return jsonb_build_object('ok', true);
exception when others then
  return jsonb_build_object('ok', false, 'msg', sqlerrm);
end $$;

create or replace function public.admin_reset_password(p_user_id uuid, p_password text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception '无权限'; end if;
  perform auth.admin.update_user_by_id(p_user_id, jsonb_build_object('password', p_password));
  insert into public.audit_logs(actor_name, action, target, detail)
  values (coalesce((select coalesce(display_name, username) from public.profiles where id = auth.uid()), '管理员'),
          '重置密码', p_user_id::text, '管理员重置了用户密码');
  return jsonb_build_object('ok', true);
exception when others then
  return jsonb_build_object('ok', false, 'msg', sqlerrm);
end $$;

-- 16. 用户自主更换头像 / 补充收款码 / 管理员写密钥
create or replace function public.update_own_avatar(p_url text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.profiles set avatar_url = p_url where id = auth.uid();
end $$;
grant execute on function public.update_own_avatar(text) to authenticated;

create or replace function public.supplement_payment_code(
  p_id uuid, p_name text, p_url text, p_expected timestamptz
) returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.requests%rowtype;
begin
  select * into r from public.requests where id = p_id and user_id = auth.uid();
  if not found then return jsonb_build_object('ok', false, 'msg', '申请不存在'); end if;
  if r.status <> 'pending' then return jsonb_build_object('ok', false, 'msg', '该申请已处理，无法补充'); end if;
  update public.requests
     set payment_code_name = p_name,
         payment_code_url = p_url,
         supplemented_at = now(),
         expected_time = p_expected
   where id = p_id;
  insert into public.audit_logs(actor_name, action, target, detail)
  values (coalesce((select coalesce(display_name, username) from public.profiles where id = auth.uid()), '用户'),
          '补充收款码', p_id::text, '到账时间顺延至 ' || to_char(p_expected at time zone 'Asia/Shanghai', 'YYYY-MM-DD HH24:MI'));
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.supplement_payment_code(uuid, text, text, timestamptz) to authenticated;

create or replace function public.set_secret(p_key text, p_value text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception '无权限'; end if;
  insert into public.secrets(key, value) values (p_key, p_value)
  on conflict (key) do update set value = excluded.value;
end $$;
grant execute on function public.set_secret(text, text) to authenticated;

-- 17. 快速审批链接：未登录也能凭一次性 token 读取申请详情与管理员标记已读
create or replace function public.get_request_by_token(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb; v_name text;
begin
  select to_jsonb(t) into v from public.requests t
   where t.approval_token = p_token and t.token_expires_at > now();
  if v is null then return jsonb_build_object('ok', false, 'msg', '链接无效或已超过 7 天有效期'); end if;
  select coalesce(display_name, username) into v_name from public.profiles
   where id = (v->>'user_id')::uuid;
  return v || jsonb_build_object('ok', true, 'user_name', coalesce(v_name, ''));
end $$;
grant execute on function public.get_request_by_token(text) to anon, authenticated;
grant execute on function public.approve_request(text, text, text, boolean) to anon;
grant execute on function public.approve_request(text, text, text) to anon;
grant execute on function public.approve_request(text, text) to anon;

create or replace function public.mark_request_read(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.requests%rowtype;
begin
  select * into r from public.requests where approval_token = p_token and token_expires_at > now();
  if not found then return jsonb_build_object('ok', false, 'msg', '链接无效'); end if;
  update public.requests set read_at = now() where id = r.id;
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.mark_request_read(text) to anon, authenticated;

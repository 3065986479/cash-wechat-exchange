-- Cloudflare D1 数据库结构
-- 在 Cloudflare 控制台 → D1 → 你的数据库 → Query 里全部执行

create table if not exists users (
  id text primary key,
  username text not null unique,
  display_name text not null default '',
  role text not null default 'user',
  password_salt text not null,
  password_hash text not null,
  min_amount real not null default 50,
  success_count integer not null default 0,
  avatar_file_id text,
  created_at text not null
);

create table if not exists sessions (
  token text primary key,
  user_id text not null,
  expires_at integer not null
);

create table if not exists config (
  id integer primary key check (id = 1),
  max_single_amount real not null default 500,
  new_user_min_amount real not null default 50,
  fee_rate real not null default 0.01,
  max_working_days integer not null default 3,
  pushplus_token text not null default ''
);
insert or ignore into config (id) values (1);

create table if not exists files (
  id text primary key,
  mime text not null,
  data text not null,
  created_at text not null
);

create table if not exists codes (
  id text primary key,
  user_id text not null,
  name text not null,
  file_id text not null,
  created_at text not null
);

create table if not exists requests (
  id text primary key,
  short_code text not null unique,
  user_id text not null,
  amount real not null,
  fee real not null default 0,
  actual_amount real not null,
  use_food integer not null default 0,
  food_content text not null default '',
  payment_code_name text not null default '',
  payment_code_file_id text not null default '',
  expected_time text not null,
  code_sent_at text not null,
  supplemented_at text,
  urgent integer not null default 0,
  status text not null default 'pending',
  reject_reason text not null default '',
  read_at text,
  approval_token text unique,
  token_expires_at integer not null,
  created_at text not null,
  processed_at text,
  completed_at text
);
create index if not exists idx_requests_user on requests(user_id, created_at desc);
create index if not exists idx_requests_status on requests(status, created_at desc);

create table if not exists audit (
  id integer primary key autoincrement,
  actor_name text not null default '系统',
  action text not null,
  target text not null default '',
  detail text not null default '',
  created_at text not null
);

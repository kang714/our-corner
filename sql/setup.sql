-- ============================================================
-- 「我们的小站」数据库初始化脚本（可整段重复运行，不会产生重复数据）
-- 在 Supabase 后台：左侧 SQL Editor → New query → 粘贴本文件全部内容 → 点 Run
-- 说明：会创建全部数据表、权限规则、图片存储桶，以及四个账号
-- （康康 / 焮熠 / 清雅 / 豪杰），密码见脚本底部注释，登录后可在网站内修改
-- ============================================================

-- ---------- 1. 数据表 ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  name text unique not null,
  avatar_url text default '',
  created_at timestamptz default now()
);

create table if not exists public.chat (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users not null,
  content text not null,
  created_at timestamptz default now()
);

create table if not exists public.wall_posts (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users not null,
  content text default '',
  image_url text default '',
  created_at timestamptz default now()
);

create table if not exists public.wall_likes (
  post_id bigint references public.wall_posts on delete cascade,
  user_id uuid references auth.users not null,
  primary key (post_id, user_id)
);

create table if not exists public.wall_comments (
  id bigint generated always as identity primary key,
  post_id bigint references public.wall_posts on delete cascade,
  user_id uuid references auth.users not null,
  content text not null,
  created_at timestamptz default now()
);

create table if not exists public.photos (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users not null,
  caption text default '',
  file_path text not null,
  created_at timestamptz default now()
);

create table if not exists public.photo_comments (
  id bigint generated always as identity primary key,
  photo_id bigint references public.photos on delete cascade,
  user_id uuid references auth.users not null,
  content text not null,
  created_at timestamptz default now()
);

create table if not exists public.todos (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users not null,
  text text not null,
  done boolean default false,
  created_at timestamptz default now(),
  done_at timestamptz
);

create table if not exists public.anniversaries (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users not null,
  title text not null,
  date date not null
);

create table if not exists public.moods (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users not null,
  content text not null,
  date date not null,
  created_at timestamptz default now(),
  unique (user_id, date)
);

-- ---------- 2. 行级安全（RLS）：只有登录用户可读写 ----------
alter table public.profiles enable row level security;
alter table public.chat enable row level security;
alter table public.wall_posts enable row level security;
alter table public.wall_likes enable row level security;
alter table public.wall_comments enable row level security;
alter table public.photos enable row level security;
alter table public.photo_comments enable row level security;
alter table public.todos enable row level security;
alter table public.anniversaries enable row level security;
alter table public.moods enable row level security;

create policy "auth_all" on public.profiles for all to authenticated using (true) with check (true);
create policy "auth_all" on public.chat for all to authenticated using (true) with check (true);
create policy "auth_all" on public.wall_posts for all to authenticated using (true) with check (true);
create policy "auth_all" on public.wall_likes for all to authenticated using (true) with check (true);
create policy "auth_all" on public.wall_comments for all to authenticated using (true) with check (true);
create policy "auth_all" on public.photos for all to authenticated using (true) with check (true);
create policy "auth_all" on public.photo_comments for all to authenticated using (true) with check (true);
create policy "auth_all" on public.todos for all to authenticated using (true) with check (true);
create policy "auth_all" on public.anniversaries for all to authenticated using (true) with check (true);
create policy "auth_all" on public.moods for all to authenticated using (true) with check (true);

-- ---------- 3. 图片存储桶（仅登录用户可读写，外人打不开照片） ----------
insert into storage.buckets (id, name, public)
values ('media', 'media', false)
on conflict (id) do nothing;

create policy "auth_read" on storage.objects for select to authenticated
  using (bucket_id = 'media');
create policy "auth_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'media');
create policy "auth_update" on storage.objects for update to authenticated
  using (bucket_id = 'media') with check (bucket_id = 'media');
create policy "auth_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'media');

-- ---------- 4. 实时订阅 ----------
alter publication supabase_realtime add table public.chat;
alter publication supabase_realtime add table public.wall_posts;
alter publication supabase_realtime add table public.wall_likes;
alter publication supabase_realtime add table public.wall_comments;
alter publication supabase_realtime add table public.photos;
alter publication supabase_realtime add table public.photo_comments;
alter publication supabase_realtime add table public.todos;
alter publication supabase_realtime add table public.anniversaries;
alter publication supabase_realtime add table public.moods;

-- ---------- 5. 创建四个账号 ----------
-- 确保 pgcrypto 扩展可用（crypt / gen_salt 函数）
create extension if not exists pgcrypto;
-- 登录名是名字，密码如下（登录后可在「我的」页面修改）：
--   康康  Kk3fa262-3059
--   焮熠  Kk623a35-9C98
--   清雅  Kk5d6dd5-7856
--   豪杰  Kke0f4b2-A22C
-- 可重复运行：已存在的账号会被跳过
do $$
declare
  acc record;
  uid uuid;
begin
  for acc in
    values
      ('康康',  'kangkang@our-corner.local', 'Kk3fa262-3059'),
      ('焮熠',  'xinyi@our-corner.local',    'Kk623a35-9C98'),
      ('清雅',  'qingya@our-corner.local',   'Kk5d6dd5-7856'),
      ('豪杰',  'haojie@our-corner.local',   'Kke0f4b2-A22C')
  loop
    if not exists (select 1 from auth.users where email = acc.column2) then
      uid := gen_random_uuid();
      insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password,
        email_confirmed_at, created_at, updated_at,
        raw_app_meta_data, raw_user_meta_data, is_super_admin
      ) values (
        '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated',
        acc.column2, extensions.crypt(acc.column3, extensions.gen_salt('bf')),
        now(), now(), now(),
        '{"provider":"email","providers":["email"]}', '{}', false
      );
      insert into auth.identities (
        id, user_id, provider_id, identity_data, provider,
        last_sign_in_at, created_at, updated_at
      ) values (
        gen_random_uuid(), uid, acc.column2,
        format('{"sub":"%s","email":"%s"}', uid, acc.column2)::jsonb,
        'email', now(), now(), now()
      );
      insert into public.profiles (id, name) values (uid, acc.column1)
      on conflict (name) do nothing;
    end if;
  end loop;
end $$;

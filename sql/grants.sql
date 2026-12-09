-- 补上表权限：让已登录用户（authenticated 角色）可以读写 public 下的所有表
-- 在 SQL Editor 里运行一次即可
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant usage, select on sequences to authenticated;

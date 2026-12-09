-- 把四个已创建的登录账号和显示名字关联起来（在 SQL Editor 里运行一次即可）
insert into public.profiles (id, name) values
  ((select id from auth.users where email = 'kangkang.ourcorner2026@gmail.com'), '康康'),
  ((select id from auth.users where email = 'xinyi.ourcorner2026@gmail.com'),    '焮熠'),
  ((select id from auth.users where email = 'qingya.ourcorner2026@gmail.com'),   '清雅'),
  ((select id from auth.users where email = 'haojie.ourcorner2026@gmail.com'),   '豪杰')
on conflict (name) do nothing;

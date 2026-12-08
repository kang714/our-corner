# 我们的小站

四个人的共享小站：实时聊天室、留言墙（点赞 + 评论）、共享相册（上传 / 评论）、待办与心愿单、纪念日倒数、每日心情打卡、自定义头像、修改密码。

## 架构

纯前端静态网站（`public/` 目录），数据全部在 Supabase：

- **登录**：Supabase Auth（四个人四个账号，界面只显示名字）
- **数据库**：Supabase Postgres（表结构见 `sql/setup.sql`）
- **图片**：Supabase Storage（私有桶，外人打不开照片）
- **实时更新**：Supabase Realtime（任何变动秒级同步到四个人的屏幕）
- **托管**：GitHub Pages，网址 `https://kang714.github.io/our-corner/`

## 部署步骤

1. 在 Supabase 后台 **SQL Editor** 里运行 `sql/setup.sql` 的全部内容（建表 + 权限 + 存储桶 + 四个账号）
2. 把 `public/config.js` 里的 `url` 和 `key` 替换为自己的（Supabase 后台 **Settings → API Keys**）
3. 把 `public/` 目录部署到任意静态托管（GitHub Pages：仓库 Settings → Pages → 选 main 分支根目录）
4. 打开网址，用下面的账号登录

## 初始账号

| 名字 | 密码 |
| --- | --- |
| 康康 | Kk3fa262-3059 |
| 焮熠 | Kk623a35-9C98 |
| 清雅 | Kk5d6dd5-7856 |
| 豪杰 | Kke0f4b2-A22C |

> 首次登录后建议在「我的」页面修改密码。

## 想加新功能？

前端每个标签页是一个独立模块，注册在 `public/app.js` 的 `TABS` 里：
写一个 `renderXxx()` 渲染函数 + `loadXxx()` 数据函数，在 `TABS` 和 `TAB_LOADERS` 里各加一项，
再在 `public/index.html` 底部导航 `.tabbar` 里加一个按钮即可；
数据表在 Supabase SQL Editor 里照着已有表新建即可（记得加 RLS 策略和实时订阅）。

可以扩展的方向：投票、音乐分享、文件共享、大事件时间线、悄悄话（私密留言）、站内通知……

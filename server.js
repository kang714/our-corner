// 「我们的小站」后端服务
// 本地运行：npm start（默认端口 7100，监听所有网卡，同一 Wi-Fi 下的手机也能访问）
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { db, hashPassword, UPLOAD_DIR } = require('./db');

const app = express();
const PORT = process.env.PORT || 7100;

app.use(express.json({ limit: '30mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOAD_DIR));

// ---------- 工具 ----------
const MIME_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };

// 把前端传来的 data URL 存成文件，返回可访问的 URL 路径
function saveImage(dataUrl, prefix) {
  const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(dataUrl || '');
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 20 * 1024 * 1024) return null; // 单张最大 20MB
  const name = `${prefix}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${MIME_EXT[m[1]]}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  return `/uploads/${name}`;
}

// 登录校验中间件
function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: '未登录' });
  const row = db.prepare(`
    SELECT u.id, u.name, u.avatar FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ?`).get(token);
  if (!row) return res.status(401).json({ error: '登录已过期，请重新登录' });
  req.user = row;
  req.token = token;
  next();
}

// 统一带出用户昵称和头像的查询片段
const USER_COLS = "u.id AS user_id, u.name AS user_name, u.avatar AS user_avatar";

// ---------- 账号 ----------
app.post('/api/login', (req, res) => {
  const { name, password } = req.body || {};
  if (!name || !password) return res.status(400).json({ error: '请输入名字和密码' });
  const user = db.prepare('SELECT * FROM users WHERE name = ?').get(String(name).trim());
  if (!user || hashPassword(String(password), user.salt) !== user.pass_hash) {
    return res.status(401).json({ error: '名字或密码不对哦' });
  }
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(token, user.id);
  res.json({ token, user: { id: user.id, name: user.name, avatar: user.avatar } });
});

app.post('/api/logout', auth, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(req.token);
  res.json({ ok: true });
});

app.get('/api/me', auth, (req, res) => {
  res.json({ id: req.user.id, name: req.user.name, avatar: req.user.avatar });
});

app.get('/api/users', auth, (req, res) => {
  res.json(db.prepare('SELECT id, name, avatar FROM users ORDER BY id').all());
});

app.post('/api/me/avatar', auth, (req, res) => {
  const url = saveImage(req.body.dataUrl, `avatar_${req.user.id}`);
  if (!url) return res.status(400).json({ error: '图片格式不支持或超过 20MB' });
  db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(url, req.user.id);
  res.json({ avatar: url });
});

app.post('/api/me/password', auth, (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 6) {
    return res.status(400).json({ error: '新密码至少 6 位' });
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (hashPassword(String(oldPassword || ''), user.salt) !== user.pass_hash) {
    return res.status(403).json({ error: '原密码不对' });
  }
  const salt = crypto.randomBytes(16).toString('hex');
  db.prepare('UPDATE users SET pass_hash = ?, salt = ? WHERE id = ?')
    .run(hashPassword(String(newPassword), salt), salt, req.user.id);
  res.json({ ok: true });
});

// ---------- 聊天室 ----------
app.get('/api/chat', auth, (req, res) => {
  const after = parseInt(req.query.after_id || '0', 10) || 0;
  res.json(db.prepare(`
    SELECT c.id, c.content, c.created_at, ${USER_COLS}
    FROM chat c JOIN users u ON u.id = c.user_id
    WHERE c.id > ? ORDER BY c.id LIMIT 200`).all(after));
});

app.post('/api/chat', auth, (req, res) => {
  const content = String((req.body || {}).content || '').trim();
  if (!content) return res.status(400).json({ error: '消息不能为空' });
  if (content.length > 2000) return res.status(400).json({ error: '消息太长了' });
  db.prepare('INSERT INTO chat (user_id, content) VALUES (?, ?)').run(req.user.id, content);
  res.json({ ok: true });
});

// ---------- 留言墙 ----------
app.get('/api/wall', auth, (req, res) => {
  const posts = db.prepare(`
    SELECT p.id, p.content, p.image, p.created_at, ${USER_COLS},
      (SELECT COUNT(*) FROM wall_likes l WHERE l.post_id = p.id) AS like_count,
      EXISTS(SELECT 1 FROM wall_likes l WHERE l.post_id = p.id AND l.user_id = ?) AS liked
    FROM wall_posts p JOIN users u ON u.id = p.user_id
    ORDER BY p.id DESC LIMIT 100`).all(req.user.id);
  const comments = db.prepare(`
    SELECT c.id, c.post_id, c.content, c.created_at, ${USER_COLS}
    FROM wall_comments c JOIN users u ON u.id = c.user_id ORDER BY c.id`).all();
  const byPost = {};
  for (const c of comments) (byPost[c.post_id] ||= []).push(c);
  for (const p of posts) p.comments = byPost[p.id] || [];
  res.json(posts);
});

app.post('/api/wall', auth, (req, res) => {
  const content = String((req.body || {}).content || '').trim();
  const image = req.body.image ? saveImage(req.body.image, 'wall') : '';
  if (!content && !image) return res.status(400).json({ error: '写点什么或贴张图吧' });
  db.prepare('INSERT INTO wall_posts (user_id, content, image) VALUES (?, ?, ?)')
    .run(req.user.id, content.slice(0, 2000), image || '');
  res.json({ ok: true });
});

app.delete('/api/wall/:id', auth, (req, res) => {
  const post = db.prepare('SELECT * FROM wall_posts WHERE id = ?').get(req.params.id);
  if (!post) return res.status(404).json({ error: '留言不存在' });
  if (post.user_id !== req.user.id) return res.status(403).json({ error: '只能删除自己的留言' });
  db.prepare('DELETE FROM wall_comments WHERE post_id = ?').run(post.id);
  db.prepare('DELETE FROM wall_likes WHERE post_id = ?').run(post.id);
  db.prepare('DELETE FROM wall_posts WHERE id = ?').run(post.id);
  res.json({ ok: true });
});

app.post('/api/wall/:id/like', auth, (req, res) => {
  const postId = req.params.id;
  const existing = db.prepare('SELECT 1 FROM wall_likes WHERE post_id = ? AND user_id = ?').get(postId, req.user.id);
  if (existing) db.prepare('DELETE FROM wall_likes WHERE post_id = ? AND user_id = ?').run(postId, req.user.id);
  else db.prepare('INSERT OR IGNORE INTO wall_likes (post_id, user_id) VALUES (?, ?)').run(postId, req.user.id);
  const count = db.prepare('SELECT COUNT(*) AS c FROM wall_likes WHERE post_id = ?').get(postId).c;
  res.json({ liked: !existing, like_count: count });
});

app.post('/api/wall/:id/comments', auth, (req, res) => {
  const content = String((req.body || {}).content || '').trim();
  if (!content) return res.status(400).json({ error: '评论不能为空' });
  db.prepare('INSERT INTO wall_comments (post_id, user_id, content) VALUES (?, ?, ?)')
    .run(req.params.id, req.user.id, content.slice(0, 500));
  res.json({ ok: true });
});

// ---------- 共享相册 ----------
app.get('/api/photos', auth, (req, res) => {
  const photos = db.prepare(`
    SELECT p.id, p.caption, p.file, p.created_at, ${USER_COLS}
    FROM photos p JOIN users u ON u.id = p.user_id ORDER BY p.id DESC LIMIT 300`).all();
  const comments = db.prepare(`
    SELECT c.id, c.photo_id, c.content, c.created_at, ${USER_COLS}
    FROM photo_comments c JOIN users u ON u.id = c.user_id ORDER BY c.id`).all();
  const byPhoto = {};
  for (const c of comments) (byPhoto[c.photo_id] ||= []).push(c);
  for (const p of photos) p.comments = byPhoto[p.id] || [];
  res.json(photos);
});

app.post('/api/photos', auth, (req, res) => {
  const file = saveImage((req.body || {}).dataUrl, 'photo');
  if (!file) return res.status(400).json({ error: '图片格式不支持或超过 20MB' });
  const caption = String((req.body || {}).caption || '').slice(0, 200);
  db.prepare('INSERT INTO photos (user_id, caption, file) VALUES (?, ?, ?)').run(req.user.id, caption, file);
  res.json({ ok: true });
});

app.delete('/api/photos/:id', auth, (req, res) => {
  const photo = db.prepare('SELECT * FROM photos WHERE id = ?').get(req.params.id);
  if (!photo) return res.status(404).json({ error: '照片不存在' });
  if (photo.user_id !== req.user.id) return res.status(403).json({ error: '只能删除自己上传的照片' });
  db.prepare('DELETE FROM photo_comments WHERE photo_id = ?').run(photo.id);
  db.prepare('DELETE FROM photos WHERE id = ?').run(photo.id);
  fs.rmSync(path.join(UPLOAD_DIR, path.basename(photo.file)), { force: true });
  res.json({ ok: true });
});

app.post('/api/photos/:id/comments', auth, (req, res) => {
  const content = String((req.body || {}).content || '').trim();
  if (!content) return res.status(400).json({ error: '评论不能为空' });
  db.prepare('INSERT INTO photo_comments (photo_id, user_id, content) VALUES (?, ?, ?)')
    .run(req.params.id, req.user.id, content.slice(0, 500));
  res.json({ ok: true });
});

// ---------- 待办 / 心愿单 ----------
app.get('/api/todos', auth, (req, res) => {
  res.json(db.prepare(`
    SELECT t.id, t.text, t.done, t.created_at, t.done_at, ${USER_COLS}
    FROM todos t JOIN users u ON u.id = t.user_id ORDER BY t.done, t.id DESC`).all());
});

app.post('/api/todos', auth, (req, res) => {
  const text = String((req.body || {}).text || '').trim();
  if (!text) return res.status(400).json({ error: '内容不能为空' });
  db.prepare('INSERT INTO todos (user_id, text) VALUES (?, ?)').run(req.user.id, text.slice(0, 200));
  res.json({ ok: true });
});

app.post('/api/todos/:id/toggle', auth, (req, res) => {
  const todo = db.prepare('SELECT * FROM todos WHERE id = ?').get(req.params.id);
  if (!todo) return res.status(404).json({ error: '事项不存在' });
  const done = todo.done ? 0 : 1;
  db.prepare("UPDATE todos SET done = ?, done_at = ? WHERE id = ?")
    .run(done, done ? new Date().toISOString() : null, todo.id);
  res.json({ done });
});

app.delete('/api/todos/:id', auth, (req, res) => {
  db.prepare('DELETE FROM todos WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- 纪念日 ----------
app.get('/api/anniversaries', auth, (req, res) => {
  const rows = db.prepare(`
    SELECT a.id, a.title, a.date, ${USER_COLS}
    FROM anniversaries a JOIN users u ON u.id = a.user_id ORDER BY a.date`).all();
  const today = new Date();
  for (const r of rows) {
    const d = new Date(r.date + 'T00:00:00');
    let diff = Math.ceil((d - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000);
    if (diff < 0) { // 今年已过，算到明年
      const next = new Date(today.getFullYear() + 1, d.getMonth(), d.getDate());
      diff = Math.ceil((next - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000);
    }
    r.days_left = diff;
  }
  res.json(rows);
});

app.post('/api/anniversaries', auth, (req, res) => {
  const { title, date } = req.body || {};
  if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) {
    return res.status(400).json({ error: '请填写名称和正确日期' });
  }
  db.prepare('INSERT INTO anniversaries (user_id, title, date) VALUES (?, ?, ?)')
    .run(req.user.id, String(title).slice(0, 100), date);
  res.json({ ok: true });
});

app.delete('/api/anniversaries/:id', auth, (req, res) => {
  db.prepare('DELETE FROM anniversaries WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- 心情打卡 ----------
app.get('/api/moods', auth, (req, res) => {
  const rows = db.prepare(`
    SELECT m.id, m.content, m.date, ${USER_COLS}
    FROM moods m JOIN users u ON u.id = m.user_id
    ORDER BY m.date DESC, m.id DESC LIMIT 120`).all();
  res.json(rows);
});

app.post('/api/moods', auth, (req, res) => {
  const content = String((req.body || {}).content || '').trim();
  if (!content) return res.status(400).json({ error: '写点什么吧' });
  const today = new Date();
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  db.prepare(`INSERT INTO moods (user_id, content, date) VALUES (?, ?, ?)
              ON CONFLICT (user_id, date) DO UPDATE SET content = excluded.content, created_at = datetime('now','localtime')`)
    .run(req.user.id, content.slice(0, 300), date);
  res.json({ ok: true, date });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`「我们的小站」已启动：http://localhost:${PORT} （同一 Wi-Fi 的设备用本机 IP 访问）`);
});

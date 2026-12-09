/* 「我们的小站」前端（云端版）
 * 数据全部存放在 Supabase：登录用 Supabase Auth，数据表 + 实时订阅 + 图片存储。
 * 结构说明：每个功能页是一个模块，注册到 TABS 里。
 * 想加新功能：写一个 renderXxx 函数 + loadXxx 数据函数，在 TABS 里加一项，
 * 再在 index.html 底部导航 .tabbar 里加一个按钮即可。
 */

// ---------- 初始化 ----------
const sb = window.supabase.createClient(OC_CONFIG.url, OC_CONFIG.key);

// 名字 → 登录邮箱（邮箱仅用于登录，界面上只显示名字）
const EMAIL_MAP = {
  '康康': 'kangkang.ourcorner2026@gmail.com',
  '焮熠': 'xinyi.ourcorner2026@gmail.com',
  '清雅': 'qingya.ourcorner2026@gmail.com',
  '豪杰': 'haojie.ourcorner2026@gmail.com',
};

const $ = (sel, el = document) => el.querySelector(sel);
const nameOf = (userId) => state?.users?.find(u => u.id === userId)?.name ?? '???';
const state = {
  me: null,        // 当前登录用户（profiles 行：id, name, avatar_url）
  users: [],       // 所有人的 profiles
  tab: 'chat',
  timers: [],
  avatarUrls: {},  // user_id -> 头像签名 URL
  realtimeChannel: null,
};

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 2200);
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- 头像 ----------
function avatarHtml(user, cls = '') {
  // user: { user_id/userId, user_name/name, ... } 两种字段都兼容
  const uid = user.user_id ?? user.id;
  const name = user.user_name ?? user.name ?? '?';
  const url = state.avatarUrls[uid];
  return url
    ? `<img class="avatar ${cls}" src="${esc(url)}" alt="" />`
    : `<div class="avatar ${cls}" style="display:flex;align-items:center;justify-content:center;background:#dfe3f0;font-weight:700;color:#6c5ce7;">${esc(name[0])}</div>`;
}

async function signAvatar(userId) {
  const p = state.users.find(u => u.id === userId);
  if (!p || !p.avatar_url) { delete state.avatarUrls[userId]; return; }
  const { data, error } = await sb.storage.from('media').createSignedUrl(p.avatar_url, 3600);
  if (!error && data) state.avatarUrls[userId] = data.signedUrl;
}

async function signAllAvatars() {
  state.avatarUrls = {};
  await Promise.all(state.users.map(u => signAvatar(u.id)));
}

// ---------- 图片处理 ----------
function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

// 选择图片并压缩（最长边 1600px，兼顾清晰度与体积）
async function pickImage(file) {
  const dataUrl = await readFileAsDataURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const max = 1600;
      const scale = Math.max(img.width, img.height) > max ? max / Math.max(img.width, img.height) : 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      // 一律转成 JPEG，避免 HEIC/AVIF 等格式后端不认
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error('浏览器解不了这种图片格式（可能是苹果 HEIC），请先转成 JPG/PNG 再传'));
    img.src = dataUrl;
  });
}

// dataURL 上传到 storage，返回文件路径（file_path 存数据库，展示时用签名 URL）
async function uploadImage(dataUrl, folder) {
  const m = /^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,(.+)$/.exec(dataUrl || '');
  if (!m) throw new Error('图片格式不支持');
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  if (bytes.length > 20 * 1024 * 1024) throw new Error('图片超过 20MB');
  const ext = { 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' }[m[1]] || '.jpg';
  const ctype = m[1] === 'image/jpg' ? 'image/jpeg' : m[1];
  const path = `${folder}/${state.me.id}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
  const { error } = await sb.storage.from('media').upload(path, bytes, { contentType: ctype });
  if (error) throw new Error('图片上传失败：' + error.message);
  return path;
}

async function deleteImage(filePath) {
  if (filePath) await sb.storage.from('media').remove([filePath]);
}

async function signedUrl(filePath, expiry = 3600) {
  const { data, error } = await sb.storage.from('media').createSignedUrl(filePath, expiry);
  if (error) return '';
  return data.signedUrl;
}

// ---------- 通用 ----------
function showLightbox(src) {
  $('#lightbox-img').src = src;
  $('#lightbox').classList.remove('hidden');
}
function clearTimers() { state.timers.forEach(clearInterval); state.timers = []; }

// ---------- 登录 / 会话 ----------
async function login() {
  const name = $('#login-name').value.trim();
  const pass = $('#login-pass').value;
  $('#login-error').textContent = '';
  const email = EMAIL_MAP[name];
  if (!email) { $('#login-error').textContent = '没有这个名字哦'; return; }
  const { error } = await sb.auth.signInWithPassword({ email, password: pass });
  if (error) { $('#login-error').textContent = '名字或密码不对哦'; return; }
  await enterMain();
}

async function logout() {
  await sb.auth.signOut();
  clearTimers();
  if (state.realtimeChannel) { sb.removeChannel(state.realtimeChannel); state.realtimeChannel = null; }
  state.me = null;
  $('#main-view').classList.add('hidden');
  $('#login-view').classList.remove('hidden');
}

async function enterMain() {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) { $('#login-view').classList.remove('hidden'); return; }
  const { data: profile } = await sb.from('profiles').select('*').eq('id', user.id).single();
  if (!profile) { await sb.auth.signOut(); $('#login-view').classList.remove('hidden'); return; }
  state.me = profile;
  const { data: users } = await sb.from('profiles').select('*').order('created_at');
  state.users = users || [];
  await signAllAvatars();

  $('#login-view').classList.add('hidden');
  $('#main-view').classList.remove('hidden');
  $('#topbar-name').textContent = state.me.name;
  const topAv = $('#topbar-avatar');
  if (state.avatarUrls[state.me.id]) { topAv.src = state.avatarUrls[state.me.id]; topAv.style.display = 'block'; }
  else topAv.style.display = 'none';

  setupRealtime();
  switchTab(state.tab);
}

// 订阅全部数据表变化：任何变动都刷新当前标签页（≈实时更新）
let reloadPending = false;
function setupRealtime() {
  if (state.realtimeChannel) sb.removeChannel(state.realtimeChannel);
  const channel = sb.channel('all-changes');
  for (const table of ['chat', 'wall_posts', 'wall_likes', 'wall_comments', 'photos', 'photo_comments', 'todos', 'anniversaries', 'moods', 'profiles']) {
    channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => {
      if (reloadPending) return;
      reloadPending = true;
      setTimeout(async () => {
        reloadPending = false;
        // profiles 变了（换头像）要刷新头像
        const { data: users } = await sb.from('profiles').select('*').order('created_at');
        if (users) { state.users = users; await signAllAvatars(); }
        const fn = TAB_LOADERS[state.tab];
        if (fn) fn();
      }, 300);
    });
  }
  state.realtimeChannel = channel.subscribe();
}

// ---------- 标签页框架 ----------
const TABS = {};        // tab -> render 函数（渲染界面骨架 + 首次加载）
const TAB_LOADERS = {}; // tab -> 数据加载函数（刷新数据用）

function switchTab(tab) {
  state.tab = tab;
  clearTimers();
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  const render = TABS[tab];
  if (render) render();
  window.scrollTo(0, 0);
}

// ========== 聊天室 ==========
let chatMessages = [];

TABS.chat = function renderChat() {
  $('#tab-container').innerHTML = `
    <div class="chat-list" id="chat-list"></div>
    <div class="chat-input-bar">
      <textarea id="chat-input" rows="1" placeholder="说点什么…（Enter 发送）"></textarea>
      <button class="small-btn" id="chat-send">发送</button>
    </div>`;
  $('#chat-send').onclick = sendChat;
  $('#chat-input').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); }
  });
  loadChat();
  state.timers.push(setInterval(loadChat, 8000)); // 实时订阅之外的兜底轮询
};
TAB_LOADERS.chat = loadChat;

async function loadChat() {
  const { data } = await sb.from('chat').select('*').order('id').limit(200);
  if (!data) return;
  chatMessages = data.map(m => ({
    ...m, user_name: nameOf(m.user_id), user_id: m.user_id,
  }));
  renderChatMessages();
}

function renderChatMessages() {
  const list = $('#chat-list');
  if (!list) return;
  list.innerHTML = '';
  for (const m of chatMessages) {
    const mine = m.user_id === state.me.id;
    const div = document.createElement('div');
    div.className = `chat-msg ${mine ? 'mine' : ''}`;
    const time = new Date(m.created_at);
    const ts = `${String(time.getMonth() + 1).padStart(2, '0')}-${String(time.getDate()).padStart(2, '0')} ${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`;
    div.innerHTML = `
      ${avatarHtml(m)}
      <div class="chat-bubble">
        <div class="chat-meta">${mine ? '' : esc(m.user_name) + ' · '}${ts}</div>
        <div class="bubble">${esc(m.content)}</div>
      </div>`;
    list.appendChild(div);
  }
  window.scrollTo(0, document.body.scrollHeight);
}

async function sendChat() {
  const input = $('#chat-input');
  const content = input.value.trim();
  if (!content) return;
  input.value = '';
  const { error } = await sb.from('chat').insert({ user_id: state.me.id, content });
  if (error) toast(error.message);
}

// ========== 留言墙 ==========
TABS.wall = function renderWall() {
  $('#tab-container').innerHTML = `
    <div class="card">
      <textarea id="wall-input" rows="2" placeholder="想对大家说点什么…"></textarea>
      <div class="row" style="margin-top:.5rem;justify-content:space-between;">
        <label class="ghost-btn file-label">📷 贴图<input type="file" id="wall-image" accept="image/*" hidden /></label>
        <button class="small-btn" id="wall-send">发布</button>
      </div>
      <div id="wall-preview" class="muted" style="margin-top:.4rem;"></div>
    </div>
    <div id="wall-list"></div>`;
  let imageData = '';
  $('#wall-image').onchange = async e => {
    if (!e.target.files[0]) return;
    imageData = await pickImage(e.target.files[0]);
    $('#wall-preview').textContent = '已选择图片 ✓（会随留言一起发布）';
  };
  $('#wall-send').onclick = async () => {
    try {
      let image_url = '';
      if (imageData) image_url = await uploadImage(imageData, 'wall');
      const { error } = await sb.from('wall_posts').insert({
        user_id: state.me.id, content: $('#wall-input').value.trim(), image_url,
      });
      if (error) throw new Error(error.message);
      $('#wall-input').value = ''; imageData = ''; $('#wall-image').value = '';
      $('#wall-preview').textContent = '';
      loadWall();
    } catch (e) { toast(e.message); }
  };
  loadWall();
  state.timers.push(setInterval(loadWall, 15000));
};
TAB_LOADERS.wall = loadWall;

async function loadWall() {
  // 先批量拿留言配图的签名 URL（1 小时有效）
  const { data: imgPosts } = await sb.from('wall_posts').select('id, image_url').not('image_url', 'eq', '');
  state.wallSignedUrls = {};
  if (imgPosts && imgPosts.length) {
    const { data: signed } = await sb.storage.from('media').createSignedUrls(imgPosts.map(p => p.image_url), 3600);
    (signed || []).forEach((r, i) => { if (r.path) state.wallSignedUrls[imgPosts[i].id] = r.signedUrl; });
  }
  const [{ data: posts }, { data: likes }, { data: comments }] = await Promise.all([
    sb.from('wall_posts').select('*').order('id', { ascending: false }).limit(100),
    sb.from('wall_likes').select('*'),
    sb.from('wall_comments').select('*').order('id'),
  ]);
  const list = $('#wall-list');
  if (!list) return;
  if (!posts || !posts.length) { list.innerHTML = '<div class="empty-tip">还没有留言，来抢沙发～</div>'; return; }
  const likesByPost = {};
  for (const l of likes || []) (likesByPost[l.post_id] ||= []).push(l);
  const commentsByPost = {};
  for (const c of comments || []) (commentsByPost[c.post_id] ||= []).push(c);

  list.innerHTML = '';
  for (const p of posts) {
    const pl = likesByPost[p.id] || [];
    const liked = pl.some(l => l.user_id === state.me.id);
    const imgUrl = p.image_url ? state.wallSignedUrls?.[p.id] : '';
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
      <div class="row">${avatarHtml({ user_id: p.user_id, user_name: nameOf(p.user_id) })}
        <div><div class="name">${esc(nameOf(p.user_id))}</div><div class="muted">${new Date(p.created_at).toLocaleString('zh-CN')}</div></div>
      </div>
      <div style="margin-top:.5rem;white-space:pre-wrap;word-break:break-word;">${esc(p.content)}</div>
      ${imgUrl ? `<img class="post-img" src="${esc(imgUrl)}" onclick="showLightbox('${esc(imgUrl)}')" />` : ''}
      <div class="post-actions">
        <button class="link-btn like-btn">${liked ? '💜' : '🤍'} ${pl.length}</button>
        <span class="muted">💬 ${(commentsByPost[p.id] || []).length}</span>
        ${p.user_id === state.me.id ? '<button class="danger-btn del-btn">删除</button>' : ''}
      </div>
      <div class="comments-box">
        ${(commentsByPost[p.id] || []).map(c => `<div class="comment"><b>${esc(nameOf(c.user_id))}：</b>${esc(c.content)}</div>`).join('')}
        <div class="row" style="margin-top:.4rem;">
          <input class="input comment-input" placeholder="评论…" style="padding:.45rem .7rem;font-size:.9rem;" />
          <button class="small-btn c-send" style="padding:.45rem .8rem;">发</button>
        </div>
      </div>`;
    card.querySelector('.like-btn').onclick = async () => {
      if (liked) await sb.from('wall_likes').delete().eq('post_id', p.id).eq('user_id', state.me.id);
      else await sb.from('wall_likes').insert({ post_id: p.id, user_id: state.me.id });
      loadWall();
    };
    const delBtn = card.querySelector('.del-btn');
    if (delBtn) delBtn.onclick = async () => {
      if (!confirm('确定删除这条留言吗？')) return;
      await sb.from('wall_posts').delete().eq('id', p.id);
      if (p.image_url) await deleteImage(p.image_url);
      loadWall();
    };
    card.querySelector('.c-send').onclick = async () => {
      const input = card.querySelector('.comment-input');
      if (!input.value.trim()) return;
      await sb.from('wall_comments').insert({ post_id: p.id, user_id: state.me.id, content: input.value.trim() });
      loadWall();
    };
    list.appendChild(card);
  }
}

// ========== 共享相册 ==========
TABS.photos = function renderPhotos() {
  $('#tab-container').innerHTML = `
    <div class="card">
      <div class="row" style="justify-content:space-between;">
        <span class="muted">记录我们的瞬间 📸</span>
        <label class="ghost-btn file-label">＋ 上传照片<input type="file" id="photo-file" accept="image/*" hidden /></label>
      </div>
      <div id="photo-upload-box" class="hidden" style="margin-top:.6rem;">
        <img id="photo-preview" style="width:100%;border-radius:.6rem;" alt="" />
        <input id="photo-caption" class="input" placeholder="给照片配句话…（可选）" style="margin-top:.5rem;" />
        <button class="small-btn" id="photo-upload-btn" style="margin-top:.5rem;width:100%;">上传</button>
      </div>
    </div>
    <div id="photo-list"></div>`;
  let dataUrl = '';
  $('#photo-file').onchange = async e => {
    if (!e.target.files[0]) return;
    dataUrl = await pickImage(e.target.files[0]);
    $('#photo-preview').src = dataUrl;
    $('#photo-upload-box').classList.remove('hidden');
  };
  $('#photo-upload-btn').onclick = async () => {
    try {
      const path = await uploadImage(dataUrl, 'photos');
      const { error } = await sb.from('photos').insert({ user_id: state.me.id, caption: $('#photo-caption').value.trim(), file_path: path });
      if (error) throw new Error(error.message);
      $('#photo-upload-box').classList.add('hidden');
      $('#photo-file').value = ''; dataUrl = '';
      loadPhotos();
    } catch (e) { toast(e.message); }
  };
  loadPhotos();
  state.timers.push(setInterval(loadPhotos, 30000));
};
TAB_LOADERS.photos = loadPhotos;

let photoCache = [];

async function loadPhotos() {
  const { data: photos } = await sb.from('photos').select('*').order('id', { ascending: false }).limit(300);
  const box = $('#photo-list');
  if (!box) return;
  if (!photos || !photos.length) { box.innerHTML = '<div class="empty-tip">相册还是空的，上传第一张吧～</div>'; photoCache = []; return; }
  // 批量签名
  const { data: signed } = await sb.storage.from('media').createSignedUrls(photos.map(p => p.file_path), 3600);
  photoCache = photos.map((p, i) => ({ ...p, signedUrl: signed?.[i]?.signedUrl || '' }));
  renderPhotoGrid();
}

function renderPhotoGrid() {
  const box = $('#photo-list');
  if (!box) return;
  box.innerHTML = '';
  const grid = document.createElement('div');
  grid.className = 'photo-grid';
  for (const p of photoCache) {
    const img = document.createElement('img');
    img.src = p.signedUrl;
    img.alt = p.caption || '照片';
    img.onclick = () => openPhotoDetail(p);
    grid.appendChild(img);
  }
  box.appendChild(grid);
}

function openPhotoDetail(p) {
  const overlay = document.createElement('div');
  overlay.className = 'lightbox';
  overlay.innerHTML = `
    <div style="background:#fff;border-radius:.9rem;max-width:26rem;width:92%;max-height:88vh;overflow:auto;padding:1rem;" onclick="event.stopPropagation()">
      <img src="${esc(p.signedUrl)}" style="width:100%;border-radius:.6rem;" onclick="showLightbox('${esc(p.signedUrl)}')" />
      <div class="row" style="margin-top:.6rem;">${avatarHtml({ user_id: p.user_id, user_name: nameOf(p.user_id) })}
        <div><div class="name">${esc(nameOf(p.user_id))}</div><div class="muted">${new Date(p.created_at).toLocaleString('zh-CN')}</div></div>
      </div>
      ${p.caption ? `<div style="margin-top:.5rem;">${esc(p.caption)}</div>` : ''}
      <div class="comments-box" style="margin-top:.6rem;">
        <div class="p-comments"></div>
        <div class="row" style="margin-top:.4rem;">
          <input class="input c-input" placeholder="评论…" style="padding:.45rem .7rem;font-size:.9rem;" />
          <button class="small-btn c-send" style="padding:.45rem .8rem;">发</button>
        </div>
      </div>
      ${p.user_id === state.me.id ? '<button class="danger-btn del-btn" style="margin-top:.5rem;">删除这张照片</button>' : ''}
      <button class="ghost-btn close-btn" style="width:100%;margin-top:.6rem;">关闭</button>
    </div>`;
  overlay.onclick = () => overlay.remove();
  overlay.querySelector('.close-btn').onclick = () => overlay.remove();

  const loadComments = async () => {
    const { data: comments } = await sb.from('photo_comments').select('*').eq('photo_id', p.id).order('id');
    overlay.querySelector('.p-comments').innerHTML = (comments || [])
      .map(c => `<div class="comment"><b>${esc(nameOf(c.user_id))}：</b>${esc(c.content)}</div>`).join('');
  };
  loadComments();

  overlay.querySelector('.c-send').onclick = async () => {
    const input = overlay.querySelector('.c-input');
    if (!input.value.trim()) return;
    await sb.from('photo_comments').insert({ photo_id: p.id, user_id: state.me.id, content: input.value.trim() });
    loadComments();
  };
  const delBtn = overlay.querySelector('.del-btn');
  if (delBtn) delBtn.onclick = async () => {
    if (!confirm('确定删除这张照片吗？')) return;
    await sb.from('photos').delete().eq('id', p.id);
    await deleteImage(p.file_path);
    overlay.remove();
    loadPhotos();
  };
  document.body.appendChild(overlay);
}

// ========== 待办 / 心愿单 ==========
TABS.todos = function renderTodos() {
  $('#tab-container').innerHTML = `
    <div class="card">
      <div class="row">
        <input id="todo-input" class="input" placeholder="想一起做的事、心愿…" />
        <button class="small-btn" id="todo-add">添加</button>
      </div>
    </div>
    <div class="card"><div class="section-title">进行中</div><div id="todo-active"></div></div>
    <div class="card"><div class="section-title">已完成 🎉</div><div id="todo-done"></div></div>`;
  const add = async () => {
    const v = $('#todo-input').value.trim();
    if (!v) return;
    const { error } = await sb.from('todos').insert({ user_id: state.me.id, text: v.slice(0, 200) });
    if (error) toast(error.message);
    $('#todo-input').value = '';
    loadTodos();
  };
  $('#todo-add').onclick = add;
  $('#todo-input').addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
  loadTodos();
  state.timers.push(setInterval(loadTodos, 15000));
};
TAB_LOADERS.todos = loadTodos;

async function loadTodos() {
  const { data: todos } = await sb.from('todos').select('*').order('done').order('id', { ascending: false });
  const active = $('#todo-active'), done = $('#todo-done');
  if (!active) return;
  const act = (todos || []).filter(t => !t.done), dn = (todos || []).filter(t => t.done);
  active.innerHTML = act.length ? '' : '<div class="muted" style="padding:.5rem 0;">暂无待办，加一件想做的事吧～</div>';
  done.innerHTML = dn.length ? '' : '<div class="muted" style="padding:.5rem 0;">还没有完成的事项</div>';
  for (const t of todos || []) {
    const row = document.createElement('div');
    row.className = 'todo-item';
    row.innerHTML = `
      <input type="checkbox" class="todo-check" ${t.done ? 'checked' : ''} />
      <span class="todo-text ${t.done ? 'done' : ''}">${esc(t.text)}</span>
      <span class="todo-owner muted">${esc(nameOf(t.user_id))}</span>
      <button class="danger-btn">✕</button>`;
    row.querySelector('.todo-check').onchange = async () => {
      await sb.from('todos').update({ done: !t.done, done_at: !t.done ? new Date().toISOString() : null }).eq('id', t.id);
      loadTodos();
    };
    row.querySelector('.danger-btn').onclick = async () => {
      await sb.from('todos').delete().eq('id', t.id);
      loadTodos();
    };
    (t.done ? done : active).appendChild(row);
  }
}

// ========== 纪念日 ==========
TABS.days = function renderDays() {
  $('#tab-container').innerHTML = `
    <div class="card">
      <div class="row" style="gap:.5rem;">
        <input id="day-title" class="input" placeholder="纪念日名称，如：相识的日子" style="flex:1;" />
        <input id="day-date" type="date" class="input" style="flex:1;" />
      </div>
      <button class="small-btn" id="day-add" style="margin-top:.5rem;width:100%;">添加纪念日</button>
    </div>
    <div class="card"><div id="day-list"></div></div>`;
  $('#day-add').onclick = async () => {
    const title = $('#day-title').value.trim();
    const date = $('#day-date').value;
    if (!title || !date) { toast('请填写名称和日期'); return; }
    const { error } = await sb.from('anniversaries').insert({ user_id: state.me.id, title: title.slice(0, 100), date });
    if (error) toast(error.message);
    $('#day-title').value = ''; $('#day-date').value = '';
    loadDays();
  };
  loadDays();
  state.timers.push(setInterval(loadDays, 60000));
};
TAB_LOADERS.days = loadDays;

async function loadDays() {
  const { data: days } = await sb.from('anniversaries').select('*').order('date');
  const list = $('#day-list');
  if (!list) return;
  if (!days || !days.length) { list.innerHTML = '<div class="empty-tip">添加一个重要日子，比如第一次见面的那天 ✨</div>'; return; }
  const today = new Date(); today.setHours(0, 0, 0, 0);
  list.innerHTML = '';
  for (const d of days) {
    const target = new Date(d.date + 'T00:00:00');
    target.setFullYear(today.getFullYear());
    if (target < today) target.setFullYear(today.getFullYear() + 1);
    const daysLeft = Math.round((target - today) / 86400000);
    const row = document.createElement('div');
    row.className = 'day-item';
    row.innerHTML = `
      <div class="day-badge"><b>${daysLeft}</b><span>天后</span></div>
      <div style="flex:1;">
        <div class="name">${esc(d.title)}</div>
        <div class="muted">${d.date} · ${esc(nameOf(d.user_id))} 添加</div>
      </div>
      <button class="danger-btn">✕</button>`;
    row.querySelector('.danger-btn').onclick = async () => {
      await sb.from('anniversaries').delete().eq('id', d.id);
      loadDays();
    };
    list.appendChild(row);
  }
}

// ========== 心情打卡 ==========
TABS.mood = function renderMood() {
  const today = new Date();
  const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  $('#tab-container').innerHTML = `
    <div class="card">
      <div class="section-title">今天的心情 🌤（${dateStr}）</div>
      <textarea id="mood-input" rows="2" placeholder="今天过得怎么样？一句话记录下来…"></textarea>
      <button class="small-btn" id="mood-save" style="margin-top:.5rem;width:100%;">打卡（每天可更新一次）</button>
    </div>
    <div class="card"><div class="section-title">大家的心情</div><div id="mood-list"></div></div>`;
  $('#mood-save').onclick = async () => {
    const content = $('#mood-input').value.trim();
    if (!content) { toast('写点什么吧'); return; }
    const { error } = await sb.from('moods').upsert(
      { user_id: state.me.id, content: content.slice(0, 300), date: dateStr },
      { onConflict: 'user_id,date' }
    );
    if (error) toast(error.message);
    else toast('打卡成功 ✨');
    loadMoods();
  };
  loadMoods();
  state.timers.push(setInterval(loadMoods, 30000));
};
TAB_LOADERS.mood = loadMoods;

async function loadMoods() {
  const { data: moods } = await sb.from('moods').select('*').order('date', { ascending: false }).order('id', { ascending: false }).limit(120);
  const list = $('#mood-list');
  if (!list) return;
  if (!moods || !moods.length) { list.innerHTML = '<div class="empty-tip">今天还没有人打卡～</div>'; return; }
  list.innerHTML = '';
  let lastDate = '';
  for (const m of moods) {
    if (m.date !== lastDate) {
      lastDate = m.date;
      const h = document.createElement('div');
      h.className = 'muted';
      h.style.cssText = 'margin:.5rem 0 .2rem;font-weight:700;';
      h.textContent = m.date;
      list.appendChild(h);
    }
    const row = document.createElement('div');
    row.className = 'mood-row';
    row.innerHTML = `<div class="row">${avatarHtml({ user_id: m.user_id, user_name: nameOf(m.user_id) }, 'sm')}<b class="name" style="font-size:.9rem;">${esc(nameOf(m.user_id))}</b></div>
      <div style="margin:.25rem 0 .25rem 2.5rem;">${esc(m.content)}</div>`;
    list.appendChild(row);
  }
}

// ========== 我的 ==========
TABS.me = function renderMe() {
  $('#tab-container').innerHTML = `
    <div class="card me-header">
      <div id="me-avatar-holder"></div>
      <div class="name" style="font-size:1.2rem;" id="me-name"></div>
      <label class="ghost-btn file-label" style="margin-top:.3rem;">更换头像<input type="file" id="me-avatar-file" accept="image/*" hidden /></label>
    </div>
    <div class="card">
      <div class="section-title">修改密码</div>
      <input id="me-old" type="password" class="input" placeholder="原密码" style="margin-bottom:.5rem;" />
      <input id="me-new" type="password" class="input" placeholder="新密码（至少 6 位）" style="margin-bottom:.5rem;" />
      <button class="small-btn" id="me-pass-btn" style="width:100%;">确认修改</button>
    </div>
    <div class="card me-actions">
      <button class="ghost-btn" id="me-logout">退出登录</button>
    </div>`;
  $('#me-name').textContent = state.me.name;
  $('#me-avatar-holder').innerHTML = state.avatarUrls[state.me.id]
    ? `<img class="avatar lg" src="${esc(state.avatarUrls[state.me.id])}" alt="" />`
    : `<div class="avatar lg" style="display:flex;align-items:center;justify-content:center;background:#dfe3f0;font-weight:700;font-size:1.6rem;color:#6c5ce7;">${esc(state.me.name[0])}</div>`;

  $('#me-avatar-file').onchange = async e => {
    if (!e.target.files[0]) return;
    try {
      const dataUrl = await pickImage(e.target.files[0]);
      const path = await uploadImage(dataUrl, 'avatars');
      const { error } = await sb.from('profiles').update({ avatar_url: path }).eq('id', state.me.id);
      if (error) throw new Error(error.message);
      state.me.avatar_url = path;
      await signAvatar(state.me.id);
      toast('头像已更新 ✨');
      switchTab('me');
    } catch (err) { toast(err.message); }
  };
  $('#me-pass-btn').onclick = async () => {
    const oldP = $('#me-old').value, newP = $('#me-new').value;
    if (newP.length < 6) { toast('新密码至少 6 位'); return; }
    const email = EMAIL_MAP[state.me.name];
    const { error: signErr } = await sb.auth.signInWithPassword({ email, password: oldP });
    if (signErr) { toast('原密码不对'); return; }
    const { error } = await sb.auth.updateUser({ password: newP });
    if (error) toast(error.message);
    else { $('#me-old').value = ''; $('#me-new').value = ''; toast('密码已修改'); }
  };
  $('#me-logout').onclick = () => { if (confirm('退出登录？')) logout(); };
};

// ---------- 启动 ----------
window.showLightbox = showLightbox;
window.switchTab = switchTab;

$('#login-btn').onclick = login;
$('#login-pass').addEventListener('keydown', e => { if (e.key === 'Enter') login(); });

// 已有会话则直接进入
sb.auth.getSession().then(({ data: { session } }) => {
  if (session) enterMain();
  else $('#login-view').classList.remove('hidden');
});

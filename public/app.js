/* 「我们的小站」前端
 * 结构说明：每个功能页是一个模块，注册到 TABS 里。
 * 想加新功能：写一个 renderXxx 函数 + 一个 startXxxPolling，然后往 TABS 里加一项即可。
 */

// ---------- 基础工具 ----------
const $ = (sel, el = document) => el.querySelector(sel);
const state = {
  token: localStorage.getItem('oc_token') || '',
  me: null,
  users: [],
  tab: 'chat',
  timers: [],
};

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${state.token}`,
      ...(options.headers || {}),
    },
  });
  if (res.status === 401) { logout(false); throw new Error('登录已过期'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '请求失败');
  return data;
}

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

function avatarHtml(user, cls = '') {
  const av = user.user_avatar || user.avatar;
  return av
    ? `<img class="avatar ${cls}" src="${esc(av)}" alt="" />`
    : `<div class="avatar ${cls}" style="display:flex;align-items:center;justify-content:center;background:#dfe3f0;font-weight:700;color:#6c5ce7;">${esc((user.user_name || user.name || '?')[0])}</div>`;
}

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
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const max = 1600;
      if (Math.max(img.width, img.height) <= max) return resolve(dataUrl);
      const scale = max / Math.max(img.width, img.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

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
  try {
    const data = await api('/api/login', { method: 'POST', body: JSON.stringify({ name, password: pass }) });
    state.token = data.token;
    state.me = data.user;
    localStorage.setItem('oc_token', data.token);
    enterMain();
  } catch (e) {
    $('#login-error').textContent = e.message;
  }
}

function logout(callApi = true) {
  if (callApi && state.token) api('/api/logout', { method: 'POST' }).catch(() => {});
  state.token = '';
  state.me = null;
  localStorage.removeItem('oc_token');
  clearTimers();
  $('#main-view').classList.add('hidden');
  $('#login-view').classList.remove('hidden');
}

async function enterMain() {
  $('#login-view').classList.add('hidden');
  $('#main-view').classList.remove('hidden');
  try {
    state.users = await api('/api/users');
    state.me = await api('/api/me');
  } catch (e) { return; }
  $('#topbar-name').textContent = state.me.name;
  const topAv = $('#topbar-avatar');
  if (state.me.avatar) topAv.src = state.me.avatar; else topAv.style.display = 'none';
  switchTab(state.tab);
}

function userName(id) {
  const u = state.users.find(x => x.id === id);
  return u ? u.name : '???';
}

// ---------- 标签页框架 ----------
function switchTab(tab) {
  state.tab = tab;
  clearTimers();
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  const render = TABS[tab];
  if (render) render();
  $('#tab-container').scrollTop = 0;
  window.scrollTo(0, 0);
}

const TABS = {};

// ========== 聊天室 ==========
let chatLastId = 0;
let chatListEl = null;

TABS.chat = function renderChat() {
  $('#tab-container').innerHTML = `
    <div class="chat-list" id="chat-list"></div>
    <div class="chat-input-bar">
      <textarea id="chat-input" rows="1" placeholder="说点什么…（Enter 发送）"></textarea>
      <button class="small-btn" id="chat-send">发送</button>
    </div>`;
  chatListEl = $('#chat-list');
  chatLastId = 0;
  $('#chat-send').onclick = sendChat;
  $('#chat-input').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); }
  });
  pollChat();
  state.timers.push(setInterval(pollChat, 2000));
};

async function pollChat() {
  try {
    const msgs = await api(`/api/chat?after_id=${chatLastId}`);
    if (!msgs.length) return;
    for (const m of msgs) appendChatMsg(m);
    chatLastId = msgs[msgs.length - 1].id;
    window.scrollTo(0, document.body.scrollHeight);
  } catch (e) { /* 静默重试 */ }
}

function appendChatMsg(m) {
  const mine = m.user_id === state.me.id;
  const div = document.createElement('div');
  div.className = `chat-msg ${mine ? 'mine' : ''}`;
  div.innerHTML = `
    ${avatarHtml(m)}
    <div class="chat-bubble">
      <div class="chat-meta">${mine ? '' : esc(m.user_name) + ' · '}${m.created_at.slice(5, 16)}</div>
      <div class="bubble">${esc(m.content)}</div>
    </div>`;
  chatListEl.appendChild(div);
}

async function sendChat() {
  const input = $('#chat-input');
  const content = input.value.trim();
  if (!content) return;
  input.value = '';
  try { await api('/api/chat', { method: 'POST', body: JSON.stringify({ content }) }); pollChat(); }
  catch (e) { toast(e.message); }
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
      await api('/api/wall', { method: 'POST', body: JSON.stringify({ content: $('#wall-input').value, image: imageData }) });
      $('#wall-input').value = ''; imageData = ''; $('#wall-image').value = '';
      $('#wall-preview').textContent = '';
      loadWall();
    } catch (e) { toast(e.message); }
  };
  loadWall();
  state.timers.push(setInterval(loadWall, 6000));
};

async function loadWall() {
  let posts;
  try { posts = await api('/api/wall'); } catch (e) { return; }
  $('#wall-list').innerHTML = posts.length ? '' : '<div class="empty-tip">还没有留言，来抢沙发～</div>';
  for (const p of posts) {
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = `
      <div class="row">${avatarHtml(p)}
        <div><div class="name">${esc(p.user_name)}</div><div class="muted">${p.created_at}</div></div>
      </div>
      <div style="margin-top:.5rem;white-space:pre-wrap;word-break:break-word;">${esc(p.content)}</div>
      ${p.image ? `<img class="post-img" src="${esc(p.image)}" onclick="showLightbox('${esc(p.image)}')" />` : ''}
      <div class="post-actions">
        <button class="link-btn like-btn">${p.liked ? '💜' : '🤍'} ${p.like_count}</button>
        <span class="muted">💬 ${p.comments.length}</span>
        ${p.user_id === state.me.id ? '<button class="danger-btn del-btn">删除</button>' : ''}
      </div>
      <div class="comments-box">
        ${p.comments.map(c => `<div class="comment"><b>${esc(c.user_name)}：</b>${esc(c.content)}</div>`).join('')}
        <div class="row" style="margin-top:.4rem;">
          <input class="input comment-input" placeholder="评论…" style="padding:.45rem .7rem;font-size:.9rem;" />
          <button class="small-btn c-send" style="padding:.45rem .8rem;">发</button>
        </div>
      </div>`;
    card.querySelector('.like-btn').onclick = async () => {
      try { await api(`/api/wall/${p.id}/like`, { method: 'POST' }); loadWall(); } catch (e) { toast(e.message); }
    };
    const delBtn = card.querySelector('.del-btn');
    if (delBtn) delBtn.onclick = async () => {
      if (!confirm('确定删除这条留言吗？')) return;
      try { await api(`/api/wall/${p.id}`, { method: 'DELETE' }); loadWall(); } catch (e) { toast(e.message); }
    };
    card.querySelector('.c-send').onclick = async () => {
      const input = card.querySelector('.comment-input');
      if (!input.value.trim()) return;
      try {
        await api(`/api/wall/${p.id}/comments`, { method: 'POST', body: JSON.stringify({ content: input.value }) });
        loadWall();
      } catch (e) { toast(e.message); }
    };
    $('#wall-list').appendChild(card);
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
      await api('/api/photos', { method: 'POST', body: JSON.stringify({ dataUrl, caption: $('#photo-caption').value }) });
      $('#photo-upload-box').classList.add('hidden');
      $('#photo-file').value = ''; dataUrl = '';
      loadPhotos();
    } catch (e) { toast(e.message); }
  };
  loadPhotos();
  state.timers.push(setInterval(loadPhotos, 15000));
};

async function loadPhotos() {
  let photos;
  try { photos = await api('/api/photos'); } catch (e) { return; }
  const box = $('#photo-list');
  if (!photos.length) { box.innerHTML = '<div class="empty-tip">相册还是空的，上传第一张吧～</div>'; return; }
  box.innerHTML = '';
  const grid = document.createElement('div');
  grid.className = 'photo-grid';
  for (const p of photos) {
    const img = document.createElement('img');
    img.src = p.file;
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
      <img src="${esc(p.file)}" style="width:100%;border-radius:.6rem;" onclick="showLightbox('${esc(p.file)}')" />
      <div class="row" style="margin-top:.6rem;">${avatarHtml(p)}
        <div><div class="name">${esc(p.user_name)}</div><div class="muted">${p.created_at}</div></div>
      </div>
      ${p.caption ? `<div style="margin-top:.5rem;">${esc(p.caption)}</div>` : ''}
      <div style="margin-top:.6rem;">
        ${p.comments.map(c => `<div class="comment"><b>${esc(c.user_name)}：</b>${esc(c.content)}</div>`).join('')}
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
  overlay.querySelector('.c-send').onclick = async () => {
    const input = overlay.querySelector('.c-input');
    if (!input.value.trim()) return;
    try {
      await api(`/api/photos/${p.id}/comments`, { method: 'POST', body: JSON.stringify({ content: input.value }) });
      overlay.remove(); openPhotoDetail(p);
    } catch (e) { toast(e.message); }
  };
  const delBtn = overlay.querySelector('.del-btn');
  if (delBtn) delBtn.onclick = async () => {
    if (!confirm('确定删除这张照片吗？')) return;
    try { await api(`/api/photos/${p.id}`, { method: 'DELETE' }); overlay.remove(); loadPhotos(); }
    catch (e) { toast(e.message); }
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
    try { await api('/api/todos', { method: 'POST', body: JSON.stringify({ text: v }) }); $('#todo-input').value = ''; loadTodos(); }
    catch (e) { toast(e.message); }
  };
  $('#todo-add').onclick = add;
  $('#todo-input').addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
  loadTodos();
  state.timers.push(setInterval(loadTodos, 8000));
};

async function loadTodos() {
  let todos;
  try { todos = await api('/api/todos'); } catch (e) { return; }
  const active = $('#todo-active'), done = $('#todo-done');
  const act = todos.filter(t => !t.done), dn = todos.filter(t => t.done);
  active.innerHTML = act.length ? '' : '<div class="muted" style="padding:.5rem 0;">暂无待办，加一件想做的事吧～</div>';
  done.innerHTML = dn.length ? '' : '<div class="muted" style="padding:.5rem 0;">还没有完成的事项</div>';
  for (const t of todos) {
    const row = document.createElement('div');
    row.className = 'todo-item';
    row.innerHTML = `
      <input type="checkbox" class="todo-check" ${t.done ? 'checked' : ''} />
      <span class="todo-text ${t.done ? 'done' : ''}">${esc(t.text)}</span>
      <span class="todo-owner muted">${esc(t.user_name)}</span>
      <button class="danger-btn">✕</button>`;
    row.querySelector('.todo-check').onchange = async () => {
      try { await api(`/api/todos/${t.id}/toggle`, { method: 'POST' }); loadTodos(); } catch (e) { toast(e.message); }
    };
    row.querySelector('.danger-btn').onclick = async () => {
      try { await api(`/api/todos/${t.id}`, { method: 'DELETE' }); loadTodos(); } catch (e) { toast(e.message); }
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
    try {
      await api('/api/anniversaries', { method: 'POST', body: JSON.stringify({ title: $('#day-title').value, date: $('#day-date').value }) });
      $('#day-title').value = ''; $('#day-date').value = '';
      loadDays();
    } catch (e) { toast(e.message); }
  };
  loadDays();
  state.timers.push(setInterval(loadDays, 60000));
};

async function loadDays() {
  let days;
  try { days = await api('/api/anniversaries'); } catch (e) { return; }
  const list = $('#day-list');
  if (!days.length) { list.innerHTML = '<div class="empty-tip">添加一个重要日子，比如第一次见面的那天 ✨</div>'; return; }
  list.innerHTML = '';
  for (const d of days) {
    const row = document.createElement('div');
    row.className = 'day-item';
    row.innerHTML = `
      <div class="day-badge"><b>${d.days_left}</b><span>天后</span></div>
      <div style="flex:1;">
        <div class="name">${esc(d.title)}</div>
        <div class="muted">${d.date} · ${esc(d.user_name)} 添加</div>
      </div>
      <button class="danger-btn">✕</button>`;
    row.querySelector('.danger-btn').onclick = async () => {
      try { await api(`/api/anniversaries/${d.id}`, { method: 'DELETE' }); loadDays(); } catch (e) { toast(e.message); }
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
    try {
      await api('/api/moods', { method: 'POST', body: JSON.stringify({ content: $('#mood-input').value }) });
      toast('打卡成功 ✨'); loadMoods();
    } catch (e) { toast(e.message); }
  };
  loadMoods();
  state.timers.push(setInterval(loadMoods, 30000));
};

async function loadMoods() {
  let moods;
  try { moods = await api('/api/moods'); } catch (e) { return; }
  const list = $('#mood-list');
  if (!moods.length) { list.innerHTML = '<div class="empty-tip">今天还没有人打卡～</div>'; return; }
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
    row.innerHTML = `<div class="row">${avatarHtml(m, 'sm')}<b class="name" style="font-size:.9rem;">${esc(m.user_name)}</b></div>
      <div style="margin:.25rem 0 .25rem 2.5rem;">${esc(m.content)}</div>`;
    list.appendChild(row);
  }
}

// ========== 我的 ==========
TABS.me = function renderMe() {
  $('#tab-container').innerHTML = `
    <div class="card me-header">
      <img id="me-avatar" class="avatar lg" style="display:none;" alt="" />
      <div id="me-avatar-default" class="avatar lg" style="display:flex;align-items:center;justify-content:center;background:#dfe3f0;font-weight:700;font-size:1.6rem;color:#6c5ce7;"></div>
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
  const av = state.me.avatar;
  if (av) { $('#me-avatar').src = av; $('#me-avatar').style.display = 'block'; $('#me-avatar-default').style.display = 'none'; }
  else { $('#me-avatar-default').textContent = state.me.name[0]; }

  $('#me-avatar-file').onchange = async e => {
    if (!e.target.files[0]) return;
    const dataUrl = await pickImage(e.target.files[0]);
    try {
      const r = await api('/api/me/avatar', { method: 'POST', body: JSON.stringify({ dataUrl }) });
      state.me.avatar = r.avatar;
      await enterMain();
      toast('头像已更新 ✨');
    } catch (err) { toast(err.message); }
  };
  $('#me-pass-btn').onclick = async () => {
    try {
      await api('/api/me/password', { method: 'POST', body: JSON.stringify({ oldPassword: $('#me-old').value, newPassword: $('#me-new').value }) });
      $('#me-old').value = ''; $('#me-new').value = '';
      toast('密码已修改');
    } catch (e) { toast(e.message); }
  };
  $('#me-logout').onclick = () => { if (confirm('退出登录？')) logout(); };
};

// ---------- 启动 ----------
window.showLightbox = showLightbox;
window.switchTab = switchTab;

$('#login-btn').onclick = login;
$('#login-pass').addEventListener('keydown', e => { if (e.key === 'Enter') login(); });

if (state.token) enterMain();
else $('#login-view').classList.remove('hidden');

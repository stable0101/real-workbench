// ===== 每日任务工作台 前端逻辑 =====

const $ = (sel, el = document) => el.querySelector(sel);
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fmtCN = (s) => {
  const [y, m, d] = s.split('-');
  return `${Number(m)}月${Number(d)}日`;
};

// ---- 状态 ----
let token = localStorage.getItem('wb_token') || null;
let user = null;
let currentDate = todayStr();
let currentModule = 'overview';
let dayCache = null; // 当日数据缓存

// ---- API ----
async function api(method, url, body) {
  const opt = { method, headers: { 'Content-Type': 'application/json' } };
  if (token) opt.headers['Authorization'] = 'Bearer ' + token;
  if (body) opt.body = JSON.stringify(body);
  let res;
  try {
    res = await fetch(url, opt);
  } catch (e) {
    throw new Error('无法连接服务器，请确认服务已在 http://localhost:3000 启动（' + (e && e.message ? e.message : e) + '）');
  }
  if (res.status === 401) { if (token) doLogout(); throw new Error('未登录或登录已失效，请重新登录'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ('请求失败(' + res.status + ')'));
  return data;
}

// ---- 预设数据 ----
const EXERCISES = [
  { key: 'run', emoji: '🏃‍♀️', label: '跑步' },
  { key: 'bike', emoji: '🚲', label: '骑行' },
  { key: 'taiji', emoji: '☯️', label: '太极拳' },
  { key: 'swim', emoji: '🏊', label: '游泳' },
  { key: 'walk', emoji: '🚶', label: '散步' },
  { key: 'strength', emoji: '💪', label: '力量训练' },
  { key: 'yoga', emoji: '🧘', label: '瑜伽' },
  { key: 'other', emoji: '🍀', label: '其他', editable: true }
];
const HEALTH_CATS = [
  { key: 'health', emoji: '💚', label: '健康' },
  { key: 'other', emoji: '✍️', label: '其他', editable: true }
];
const EXPENSE_CATS = [
  { key: '购物支出', emoji: '🛍️' },
  { key: '学习支出', emoji: '📖' },
  { key: '理财支出', emoji: '📈' },
  { key: '娱乐支出', emoji: '🎮' },
  { key: '餐饮支出', emoji: '🍜' },
  { key: '交通支出', emoji: '🚌' },
  { key: '运动支出', emoji: '🏋️' },
  { key: '医疗支出', emoji: '🏥' }
];
const CAT_COLORS = {
  '购物支出': '#ff9f43', '学习支出': '#54a0ff', '理财支出': '#1dd1a1', '娱乐支出': '#feca57',
  '餐饮支出': '#ff6b6b', '交通支出': '#5f27cd', '运动支出': '#00d2d3', '医疗支出': '#ee5253'
};

// ================= 主题 / 资料 辅助 =================
const THEME_PALETTE = [
  '#add5a2', '#82a740', '#1c8d6c', '#3a7d44', '#6b8e23',
  '#ffffff', '#f5f7fb', '#fdf6ec', '#fbeee6', '#eaf0ff',
  '#1f2733', '#3a3a3a', '#7a8699', '#5f4321', '#8a3324'
];
function normalizeHex(c) {
  if (!c) return '';
  c = String(c).trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(c)) return c;
  if (/^#[0-9a-f]{3}$/.test(c)) return '#' + c[1] + c[1] + c[2] + c[2] + c[3] + c[3];
  return c;
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
function hexToRgba(hex, a) {
  const h = normalizeHex(hex);
  if (!h) return '';
  const r = parseInt(h.slice(1, 3), 16), g = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}
function userColor(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return `hsl(${h}, 55%, 52%)`;
}
function applyTheme(theme) {
  const root = document.documentElement;
  if (!theme) return;
  if (theme.fontColor) root.style.setProperty('--font-color', theme.fontColor);
  if (theme.sidebarBg) root.style.setProperty('--sidebar-bg', hexToRgba(theme.sidebarBg, 0.45));
  if (theme.contentBg) root.style.setProperty('--content-bg', hexToRgba(theme.contentBg, 0.38));
  if (theme.fontSize) document.documentElement.style.fontSize = theme.fontSize + 'px';
}
function persistAuthPrefs(username, password) {
  const remember = document.getElementById('auth-remember') && document.getElementById('auth-remember').checked;
  const auto = document.getElementById('auth-auto') && document.getElementById('auth-auto').checked;
  if (auto || remember) localStorage.setItem('wb_creds', JSON.stringify({ username, password }));
  else localStorage.removeItem('wb_creds');
  if (auto) localStorage.setItem('wb_auto', '1'); else localStorage.removeItem('wb_auto');
}
let profile = null;
async function loadAndApplyProfile() {
  try {
    profile = await api('GET', '/api/profile');
    applyTheme(profile.theme);
    const nu = document.getElementById('nav-user');
    if (nu) nu.textContent = '👤 ' + profile.username;
  } catch (e) { /* 资料接口失败则忽略 */ }
}
async function afterAuth() {
  showApp();
  await loadAndApplyProfile();
  await loadModule('overview');
}

// ================= 认证 =================
function showAuth() {
  $('#auth-view').classList.remove('hidden');
  $('#app-view').classList.add('hidden');
}
function showApp() {
  $('#auth-view').classList.add('hidden');
  $('#app-view').classList.remove('hidden');
  $('#topbar-user').textContent = `👤 ${user.username}`;
  const nu = document.getElementById('nav-user');
  if (nu) nu.textContent = '👤 ' + user.username;
}

async function doLogin() {
  const username = $('#auth-username').value.trim();
  const password = $('#auth-password').value;
  $('#auth-msg').textContent = '';
  if (!username || !password) { $('#auth-msg').textContent = '请输入用户名和密码'; return; }
  try {
    const r = await api('POST', '/api/login', { username, password });
    token = r.token; user = r.user; localStorage.setItem('wb_token', token);
    persistAuthPrefs(username, password);
    await afterAuth();
  } catch (e) { $('#auth-msg').textContent = e.message; }
}
async function doRegister() {
  const username = $('#auth-username').value.trim();
  const password = $('#auth-password').value; // 留空则后端默认 123456
  $('#auth-msg').textContent = '';
  if (!username) { $('#auth-msg').textContent = '请输入用户名'; return; }
  try {
    const r = await api('POST', '/api/register', { username, password });
    token = r.token; user = r.user; localStorage.setItem('wb_token', token);
    persistAuthPrefs(username, password || '123456');
    await afterAuth();
  } catch (e) { $('#auth-msg').textContent = e.message; }
}
function doLogout() {
  if (token) api('POST', '/api/logout').catch(() => {});
  token = null; user = null; localStorage.removeItem('wb_token');
  localStorage.removeItem('wb_auto'); // 退出后不再自动登录（保留记住的密码）
  profile = null;
  showAuth();
}

// ================= 数据加载 =================
async function loadDay(date) {
  dayCache = await api('GET', '/api/day/' + date);
  return dayCache;
}
async function loadModule(module, date) {
  if (date) currentDate = date;
  currentModule = module;
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.module === module));
  const titles = { overview: '今日概览', news: '📰 新闻热点', aiskill: '🤖 每日AI', exercise: '🏃 运动打卡', reading: '📚 看书打卡', health: '💚 健康打卡', medicine: '💊 吃药打卡', account: '💰 记账', user: '👤 用户设置' };
  $('#module-title').textContent = titles[module] || '工作台';
  await loadDay(currentDate);
  const c = $('#content');
  c.innerHTML = ''; // 切换模块时清空，只呈现当前所选单模块内容
  if (module === 'overview') renderOverview(c);
  else if (module === 'exercise') await renderExercise(c);
  else if (module === 'reading') await renderReading(c);
  else if (module === 'health') await renderHealth(c);
  else if (module === 'medicine') await renderMedicine(c);
  else if (module === 'account') await renderAccount(c);
  else if (module === 'news') await renderNews(c);
  else if (module === 'aiskill') await renderAiskill(c);
  else if (module === 'user') await renderUser(c);
}

// ================= 日历组件 =================
// 异步拉取当前月份各日打卡活跃标记，再渲染日历
// moduleKey: 仅高亮当前模块自己的打卡日，使各模块相互独立
async function setupCalendar(container, onSelect, moduleKey, showShared) {
  const ym = currentDate.slice(0, 7);
  let marks = {};
  try { const r = await api('GET', '/api/month/' + ym); marks = r.marks || {}; } catch (e) { marks = {}; }
  const markSet = new Set();
  Object.keys(marks).forEach(d => {
    const m = marks[d];
    const active = moduleKey ? !!m[moduleKey] : (m.exercise || m.reading || m.health || m.medicine || m.account);
    if (active) markSet.add(d);
  });
  let sharedDays = null;
  if (showShared) {
    try { const r = await api('GET', '/api/shared/month/' + ym); sharedDays = r.days || {}; } catch (e) { sharedDays = {}; }
  }
  renderCalendarEl(container, markSet, onSelect, sharedDays);
}
function renderCalendarEl(container, markDates, onSelect, sharedDays) {
  const [y, m] = currentDate.split('-').map(Number);
  const viewY = y, viewM = m;
  const first = new Date(viewY, viewM - 1, 1);
  const startDow = (first.getDay() + 6) % 7; // 周一为第一列
  const daysInMonth = new Date(viewY, viewM, 0).getDate();

  const wrap = document.createElement('div');
  wrap.className = 'card';
  const head = document.createElement('div');
  head.className = 'cal-head';
  head.innerHTML = `<div class="cal-title">${viewY}年${viewM}月</div>`;
  const nav = document.createElement('div');
  nav.className = 'cal-nav';
  const prev = document.createElement('button'); prev.textContent = '‹';
  const next = document.createElement('button'); next.textContent = '›';
  prev.onclick = () => { jumpMonth(-1); };
  next.onclick = () => { jumpMonth(1); };
  nav.append(prev, next);
  head.append(nav);
  wrap.append(head);

  const grid = document.createElement('div');
  grid.className = 'cal-grid';
  ['一', '二', '三', '四', '五', '六', '日'].forEach(d => {
    const c = document.createElement('div'); c.className = 'cal-dow'; c.textContent = d; grid.append(c);
  });
  for (let i = 0; i < startDow; i++) {
    const c = document.createElement('div'); c.className = 'cal-cell other'; grid.append(c);
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const ds = `${viewY}-${String(viewM).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const cell = document.createElement('div');
    cell.className = 'cal-cell';
    cell.textContent = d;
    if (ds === todayStr()) cell.classList.add('today');
    if (ds === currentDate) cell.classList.add('selected');
    if (markDates && markDates.has(ds)) {
      const dot = document.createElement('span'); dot.className = 'dot'; cell.append(dot);
    }
    if (sharedDays && sharedDays[ds] && Object.keys(sharedDays[ds]).length) {
      const users = Object.keys(sharedDays[ds]);
      const av = document.createElement('div'); av.className = 'cell-avatars';
      users.slice(0, 3).forEach(un => {
        const a = document.createElement('span'); a.className = 'cell-av';
        a.style.background = userColor(un); a.textContent = un.slice(0, 1);
        a.title = un + '：' + sharedDays[ds][un].join('、');
        av.append(a);
      });
      if (users.length > 3) {
        const more = document.createElement('span'); more.className = 'cell-av more';
        more.textContent = '+' + (users.length - 3); av.append(more);
      }
      cell.append(av);
    }
    cell.onclick = () => { currentDate = ds; onSelect(ds); renderShared(ds); };
    grid.append(cell);
  }
  wrap.append(grid);

  // 共享打卡动态面板：显示某天「什么用户做了什么」
  const sd = document.createElement('div'); sd.className = 'shared-detail'; wrap.append(sd);
  function renderShared(ds) {
    if (!sharedDays || !sharedDays[ds] || !Object.keys(sharedDays[ds]).length) { sd.style.display = 'none'; sd.innerHTML = ''; return; }
    sd.style.display = '';
    const rows = Object.keys(sharedDays[ds]).map(un => {
      const acts = sharedDays[ds][un].join(' · ');
      return `<div class="sd-row"><span class="sd-avatar" style="background:${userColor(un)}">${escapeHtml(un.slice(0, 1))}</span><span class="sd-name">${escapeHtml(un)}</span><span class="sd-acts">${acts}</span></div>`;
    }).join('');
    sd.innerHTML = `<div class="sd-title">📣 ${fmtCN(ds)} · 共享打卡动态（${Object.keys(sharedDays[ds]).length} 人）</div>${rows}`;
  }
  renderShared(currentDate);

  container.append(wrap);

  function jumpMonth(delta) {
    let ny = viewY, nm = viewM + delta;
    if (nm < 1) { nm = 12; ny--; } if (nm > 12) { nm = 1; ny++; }
    // 切到该月当前选中日（默认定到今天或该月1号）
    const nd = Math.min(currentDate.split('-')[2] | 0 || 1, new Date(ny, nm, 0).getDate());
    currentDate = `${ny}-${String(nm).padStart(2, '0')}-${String(nd).padStart(2, '0')}`;
    onSelect(currentDate);
  }
}

// ================= 概览 =================
function completionOf() {
  const d = dayCache;
  const ex = d.exercise && Object.values(d.exercise).some(v => v && v.checked);
  const rd = d.reading && d.reading.length > 0;
  const hl = !!d.health;
  const md = d.medicine && (d.medicine.none || (d.medicine.morning && d.medicine.noon && d.medicine.evening));
  const ac = d.expenses && d.expenses.length > 0;
  return { ex, rd, hl, md, ac };
}
function renderOverview(c) {
  const comp = completionOf();
  const cards = [
    { mod: 'exercise', ic: '🏃', tt: '运动', done: comp.ex },
    { mod: 'reading', ic: '📚', tt: '看书', done: comp.rd },
    { mod: 'health', ic: '💚', tt: '健康', done: comp.hl },
    { mod: 'medicine', ic: '💊', tt: '吃药', done: comp.md },
    { mod: 'account', ic: '💰', tt: '记账', done: comp.ac }
  ];
  const grid = document.createElement('div');
  grid.className = 'over-grid';
  cards.forEach(card => {
    const el = document.createElement('div');
    el.className = 'over-card';
    el.innerHTML = `<div class="ic">${card.ic}</div><div class="tt">${card.tt}</div>
      <div class="st ${card.done ? 'done' : 'todo'}">${card.done ? '✅ 今日已完成' : '⭕ 尚未打卡'}</div>`;
    el.onclick = () => loadModule(card.mod);
    grid.append(el);
  });
  c.append(grid);
  const tip = document.createElement('p');
  tip.className = 'empty-tip';
  tip.style.marginTop = '16px';
  tip.textContent = `📅 当前查看日期：${fmtCN(currentDate)}　（点击上方模块可进入对应打卡页，每个页面顶部都有日历可切换日期回顾）`;
  c.append(tip);
}

// ================= 运动 =================
async function renderExercise(c) {
  await setupCalendar(c, (ds) => reloadInto(c), 'exercise', true);
  const card = document.createElement('div'); card.className = 'card';
  card.innerHTML = `<h3>🏃 今日运动打卡 · ${fmtCN(currentDate)}</h3>`;
  const state = dayCache.exercise || {};
  EXERCISES.forEach(ex => {
    const item = document.createElement('div');
    item.className = 'ex-item';
    const checked = !!(state[ex.key] && state[ex.key].checked);
    if (checked) item.classList.add('checked');
    const sw = document.createElement('div');
    sw.className = 'switch' + (checked ? ' on' : '');
    sw.onclick = () => { toggleExercise(ex, !checked); };
    const emoji = document.createElement('span'); emoji.className = 'ex-emoji'; emoji.textContent = ex.emoji;
    const label = document.createElement('span'); label.className = 'ex-label'; label.textContent = ex.label;
    item.append(emoji, label, sw);
    if (ex.editable) {
      const inp = document.createElement('input');
      inp.type = 'text'; inp.placeholder = '可编辑补充内容';
      inp.value = (state[ex.key] && state[ex.key].text) || '';
      inp.oninput = () => { updateExerciseText(ex, inp.value); };
      item.append(inp);
    }
    card.append(item);
  });
  c.append(card);
}
async function toggleExercise(ex, checked) {
  const state = dayCache.exercise || {};
  state[ex.key] = { checked, text: (state[ex.key] && state[ex.key].text) || '' };
  dayCache.exercise = state;
  // 即时保存
  await api('PUT', '/api/exercise', { date: currentDate, items: state });
  // 视觉更新
  const card = document.querySelectorAll('.ex-item')[EXERCISES.indexOf(ex)];
  if (card) card.classList.toggle('checked', checked);
  refreshOverviewBadge();
}
async function updateExerciseText(ex, text) {
  const state = dayCache.exercise || {};
  state[ex.key] = { checked: !!(state[ex.key] && state[ex.key].checked), text };
  dayCache.exercise = state;
  await api('PUT', '/api/exercise', { date: currentDate, items: state });
}
function reloadInto(c) { c.innerHTML = ''; loadModule(currentModule); }

// ================= 看书 =================
async function renderReading(c) {
  await setupCalendar(c, (ds) => reloadInto(c), 'reading', true);
  const card = document.createElement('div'); card.className = 'card';
  card.innerHTML = `<h3>📚 今日看书打卡 · ${fmtCN(currentDate)}</h3>`;
  const row = document.createElement('div'); row.className = 'book-input-row';
  const inp = document.createElement('input');
  inp.type = 'text'; inp.placeholder = '输入书名后点击添加（如《活着》）';
  const add = document.createElement('button'); add.className = 'btn btn-primary'; add.textContent = '添加';
  const doAdd = async () => {
    const name = inp.value.trim();
    if (!name) return;
    const books = dayCache.reading ? dayCache.reading.slice() : [];
    books.push(name);
    await api('PUT', '/api/reading', { date: currentDate, books });
    dayCache.reading = books;
    inp.value = ''; reloadInto(c); refreshOverviewBadge();
  };
  add.onclick = doAdd;
  inp.onkeydown = (e) => { if (e.key === 'Enter') doAdd(); };
  row.append(inp, add);
  card.append(row);

  const list = document.createElement('div'); list.className = 'book-list';
  const books = dayCache.reading || [];
  if (books.length === 0) {
    list.innerHTML = `<div class="empty-tip">今天还没有记录书籍，添加一本吧 📖</div>`;
  } else {
    books.forEach((b, i) => {
      const chip = document.createElement('div'); chip.className = 'book-chip';
      chip.innerHTML = `<span>📖</span><span class="name"></span>`;
      chip.querySelector('.name').textContent = b;
      const del = document.createElement('button'); del.className = 'del'; del.textContent = '✕';
      del.onclick = async () => {
        const nb = books.slice(); nb.splice(i, 1);
        await api('PUT', '/api/reading', { date: currentDate, books: nb });
        dayCache.reading = nb; reloadInto(c); refreshOverviewBadge();
      };
      chip.append(del); list.append(chip);
    });
  }
  card.append(list);
  c.append(card);
}

// ================= 健康 =================
async function renderHealth(c) {
  await setupCalendar(c, (ds) => reloadInto(c), 'health', true);
  const card = document.createElement('div'); card.className = 'card';
  card.innerHTML = `<h3>💚 今日健康打卡 · ${fmtCN(currentDate)}</h3>`;
  const cur = dayCache.health || null;
  const optRow = document.createElement('div'); optRow.className = 'opt-row';
  HEALTH_CATS.forEach(cat => {
    const opt = document.createElement('div');
    opt.className = 'opt' + (cur && cur.type === cat.key ? ' sel' : '');
    opt.innerHTML = `<span>${cat.emoji}</span><span>${cat.label}</span>`;
    opt.onclick = () => selectHealth(cat);
    optRow.append(opt);
  });
  card.append(optRow);

  if (cur && cur.type === 'other') {
    const inp = document.createElement('input');
    inp.type = 'text'; inp.style.cssText = 'width:100%;padding:11px 14px;border:1px solid var(--line);border-radius:10px;font-size:14px;';
    inp.placeholder = '补充说明，如「有点感冒，已休息」';
    inp.value = cur.text || '';
    inp.oninput = () => saveHealthText(inp.value);
    card.append(inp);
  } else if (cur && cur.type === 'health') {
    const tip = document.createElement('div'); tip.className = 'empty-tip'; tip.textContent = '状态良好，继续保持 💚';
    card.append(tip);
  }
  c.append(card);
}
async function selectHealth(cat) {
  await api('PUT', '/api/health', { date: currentDate, type: cat.key, text: (dayCache.health && dayCache.health.text) || '' });
  dayCache.health = { type: cat.key, text: (dayCache.health && dayCache.health.text) || '' };
  reloadInto(c); refreshOverviewBadge();
}
async function saveHealthText(text) {
  await api('PUT', '/api/health', { date: currentDate, type: 'other', text });
  dayCache.health = { type: 'other', text };
}

// ================= 吃药 =================
async function renderMedicine(c) {
  await setupCalendar(c, (ds) => reloadInto(c), 'medicine', true);
  const card = document.createElement('div'); card.className = 'card';
  card.innerHTML = `<h3>💊 今日吃药打卡 · ${fmtCN(currentDate)}</h3>`;
  const m = dayCache.medicine || { morning: false, noon: false, evening: false, none: false };

  const noneRow = document.createElement('div'); noneRow.className = 'opt-row';
  const noneOpt = document.createElement('div');
  noneOpt.className = 'opt' + (m.none ? ' sel' : '');
  noneOpt.innerHTML = `<span>🚫</span><span>无（今日不吃药）</span>`;
  noneOpt.onclick = () => setMedicine({ ...m, none: !m.none, morning: false, noon: false, evening: false });
  noneRow.append(noneOpt);
  card.append(noneRow);

  const grid = document.createElement('div'); grid.className = 'med-grid';
  const periods = [
    { key: 'morning', label: '🌅 早', sub: '早餐后' },
    { key: 'noon', label: '☀️ 中', sub: '午餐后' },
    { key: 'evening', label: '🌙 晚', sub: '睡前' }
  ];
  periods.forEach(p => {
    const box = document.createElement('div');
    const done = m[p.key] && !m.none;
    box.className = 'med-box' + (done ? ' done' : '');
    if (m.none) box.style.opacity = '.5';
    box.innerHTML = `<div>${p.label}</div><div class="sub">${p.sub}</div>`;
    box.onclick = () => { if (m.none) return; setMedicine({ ...m, none: false, [p.key]: !m[p.key] }); };
    grid.append(box);
  });
  card.append(grid);

  const done = m.none || (m.morning && m.noon && m.evening);
  const badge = document.createElement('div');
  badge.innerHTML = done
    ? `<span class="status-badge ok">✅ 今日打卡完成</span>`
    : `<span class="status-badge no">⭕ 还需完成：${m.none ? '' : [!m.morning && '早', !m.noon && '中', !m.evening && '晚'].filter(Boolean).join('、')}</span>`;
  card.append(badge);
  c.append(card);
}
async function setMedicine(m) {
  await api('PUT', '/api/medicine', { date: currentDate, ...m });
  dayCache.medicine = m;
  reloadInto(c); refreshOverviewBadge();
}

// ================= 记账 =================
let selCat = null;
async function renderAccount(c) {
  await setupCalendar(c, (ds) => reloadInto(c), 'account', true);

  // 今日记账
  const card = document.createElement('div'); card.className = 'card';
  card.innerHTML = `<h3>💰 今日记账 · ${fmtCN(currentDate)}</h3>`;
  const catGrid = document.createElement('div'); catGrid.className = 'cat-grid';
  if (!selCat && dayCache.expenses && dayCache.expenses[0]) selCat = dayCache.expenses[0].category;
  EXPENSE_CATS.forEach(cat => {
    const b = document.createElement('div');
    b.className = 'cat-btn' + (selCat === cat.key ? ' sel' : '');
    b.innerHTML = `<span class="ce">${cat.emoji}</span>${cat.key}`;
    b.onclick = () => { selCat = cat.key; renderAccount(c); };
    catGrid.append(b);
  });
  card.append(catGrid);

  const amtRow = document.createElement('div'); amtRow.className = 'amount-row';
  const amt = document.createElement('input');
  amt.type = 'number'; amt.min = '0'; amt.step = '0.01'; amt.placeholder = '输入金额（元）';
  const add = document.createElement('button'); add.className = 'btn btn-primary'; add.textContent = '记一笔';
  const doAdd = async () => {
    const v = parseFloat(amt.value);
    if (!selCat) { alert('请选择支出分类'); return; }
    if (!(v > 0)) { alert('请输入有效金额'); return; }
    await api('POST', '/api/expense', { date: currentDate, category: selCat, amount: v });
    amt.value = ''; await loadDay(currentDate); renderAccount(c); refreshOverviewBadge();
  };
  add.onclick = doAdd;
  amt.onkeydown = (e) => { if (e.key === 'Enter') doAdd(); };
  amtRow.append(amt, add);
  card.append(amtRow);

  const list = document.createElement('div'); list.className = 'exp-list';
  const exps = dayCache.expenses || [];
  let dayTotal = 0;
  if (exps.length === 0) list.innerHTML = `<div class="empty-tip">今天还没有记账 💸</div>`;
  exps.forEach(e => {
    dayTotal += Number(e.amount);
    const chip = document.createElement('div'); chip.className = 'exp-chip';
    const cat = EXPENSE_CATS.find(x => x.key === e.category);
    chip.innerHTML = `<span>${cat ? cat.emoji : '💰'}</span><span class="tag"></span><span class="amt">¥${Number(e.amount).toFixed(2)}</span>`;
    chip.querySelector('.tag').textContent = e.category;
    const del = document.createElement('button'); del.className = 'del'; del.textContent = '✕';
    del.onclick = async () => {
      await api('DELETE', '/api/expense', { id: e.id });
      await loadDay(currentDate); renderAccount(c); refreshOverviewBadge();
    };
    chip.append(del); list.append(chip);
  });
  card.append(list);
  if (exps.length) {
    const t = document.createElement('div'); t.className = 'exp-total';
    t.textContent = `今日合计：¥${dayTotal.toFixed(2)}`;
    card.append(t);
  }
  c.append(card);

  // 周支出饼图
  const weekCard = document.createElement('div'); weekCard.className = 'card';
  const wr = dayCache.weekRange || { start: currentDate, end: currentDate };
  weekCard.innerHTML = `<h3>📊 本周支出比例（${fmtCN(wr.start)} - ${fmtCN(wr.end)}）</h3>`;
  const nav = document.createElement('div'); nav.className = 'week-nav';
  const prev = document.createElement('button'); prev.className = 'btn btn-line'; prev.textContent = '← 上一周';
  const next = document.createElement('button'); next.className = 'btn btn-line'; next.textContent = '下一周 →';
  prev.onclick = () => shiftWeek(-7);
  next.onclick = () => shiftWeek(7);
  nav.append(prev, next);
  weekCard.append(nav);

  const wrap = document.createElement('div'); wrap.className = 'pie-wrap'; wrap.style.marginTop = '16px';
  const canvas = document.createElement('canvas'); canvas.width = 220; canvas.height = 220;
  wrap.append(canvas);
  const legend = document.createElement('div'); legend.className = 'pie-legend';
  wrap.append(legend);
  weekCard.append(wrap);
  c.append(weekCard);

  drawPie(canvas, legend, dayCache.weekly || {});
}
async function shiftWeek(delta) {
  const [y, m, d] = currentDate.split('-').map(Number);
  const nd = new Date(y, m - 1, d + delta);
  currentDate = `${nd.getFullYear()}-${String(nd.getMonth() + 1).padStart(2, '0')}-${String(nd.getDate()).padStart(2, '0')}`;
  await loadDay(currentDate);
  const c = $('#content'); c.innerHTML = ''; renderAccount(c);
}

// 纯 Canvas 饼图（无外部依赖）
function drawPie(canvas, legend, weekly) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const entries = Object.entries(weekly).filter(([, v]) => v > 0);
  const total = entries.reduce((s, [, v]) => s + v, 0);
  legend.innerHTML = '';
  if (total === 0) {
    ctx.fillStyle = '#c4ccd8';
    ctx.font = '14px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('本周暂无支出', canvas.width / 2, canvas.height / 2);
    return;
  }
  const cx = canvas.width / 2, cy = canvas.height / 2, r = 95;
  let start = -Math.PI / 2;
  entries.forEach(([cat, val]) => {
    const angle = (val / total) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, start, start + angle);
    ctx.closePath();
    ctx.fillStyle = CAT_COLORS[cat] || '#999';
    ctx.fill();
    start += angle;
    // 图例
    const item = document.createElement('div'); item.className = 'legend-item';
    const pct = ((val / total) * 100).toFixed(1);
    item.innerHTML = `<span class="legend-dot" style="background:${CAT_COLORS[cat] || '#999'}"></span><span>${cat}</span><span class="lv">¥${val.toFixed(2)} · ${pct}%</span>`;
    legend.append(item);
  });
  // 中心总额
  ctx.fillStyle = '#1f2733';
  ctx.font = 'bold 18px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('¥' + total.toFixed(0), cx, cy - 4);
  ctx.fillStyle = '#7a8699';
  ctx.font = '11px sans-serif';
  ctx.fillText('本周合计', cx, cy + 14);
}

// 概览徽标轻量刷新（不整体重渲染，避免跳回概览）
async function refreshOverviewBadge() {
  if (currentModule !== 'overview') return;
  // 重新拉取当日数据并更新卡片
  await loadDay(currentDate);
  const c = $('#content'); c.innerHTML = ''; renderOverview(c);
}

// ================= 用户模块 =================
// ================= 新闻热点 =================
async function renderNews(c) {
  const card = document.createElement('div'); card.className = 'card';
  card.innerHTML = `<h3>📰 每日新闻热点 · ${fmtCN(currentDate)}</h3>
    <p class="muted">数据来自人民网、中国新闻网等正版新闻源，每日自动更新；点击「查看详细」跳转原文页面。</p>
    <div id="news-list" class="news-list"><div class="loading">加载中…</div></div>`;
  c.append(card);
  try {
    const r = await api('GET', '/api/news');
    const list = document.getElementById('news-list');
    if (!r.items || !r.items.length) { list.innerHTML = '<div class="muted">今日新闻暂未获取，请稍后刷新。</div>'; return; }
    list.innerHTML = '';
    r.items.forEach(it => {
      const el = document.createElement('div'); el.className = 'news-item';
      el.innerHTML = `<div class="news-top"><span class="news-title">${escapeHtml(it.title)}</span></div>
        <div class="news-meta"><span class="badge">${escapeHtml(it.source || '新闻')}</span>${it.pubDate ? '<span class="muted">' + escapeHtml(it.pubDate) + '</span>' : ''}</div>
        ${it.desc ? '<div class="news-desc">' + escapeHtml(it.desc) + '</div>' : ''}
        <button class="btn btn-small">查看详细 →</button>`;
      el.querySelector('button').onclick = () => window.open(it.link, '_blank', 'noopener');
      list.append(el);
    });
  } catch (e) {
    const list = document.getElementById('news-list');
    if (list) list.innerHTML = '<div class="muted">加载失败：' + escapeHtml(e.message) + '</div>';
  }
}

// ================= 每日 AI 技能 =================
async function renderAiskill(c) {
  const card = document.createElement('div'); card.className = 'card';
  card.innerHTML = `<h3>🤖 每日 AI 技能 · ${fmtCN(currentDate)}</h3>
    <div id="ai-body"><div class="loading">加载中…</div></div>`;
  c.append(card);
  await loadAiskill();
}
async function loadAiskill() {
  const body = document.getElementById('ai-body'); if (!body) return;
  try {
    const r = await api('GET', '/api/ai-skill/today');
    const s = r.skill;
    let html = `<div class="ai-skill">
      <div class="ai-index">今日第 ${r.index + 1} / ${r.total} 个技能</div>
      <div class="ai-title">${escapeHtml(s.title)}</div>
      <div class="ai-instruction"><b>练习指令：</b>${escapeHtml(s.instruction)}</div>
      <div class="ai-example"><b>示例：</b>${escapeHtml(s.example)}</div>
      <div class="ai-tip"><b>小贴士：</b>${escapeHtml(s.tip)}</div>
    </div>`;
    if (r.done) {
      html += `<div class="ai-done">
        <div class="ok-tag">✅ 今日已打卡</div>
        ${r.done.image ? '<img class="ai-proof" src="' + r.done.image + '" alt="打卡截图"/>' : ''}
      </div>`;
    }
    html += `<div class="ai-upload">
      <p class="muted">${r.done ? '更换截图可重新提交：' : '实践后，上传你的成果截图完成打卡：'}</p>
      <input type="file" id="ai-file" accept="image/*" />
      <div class="ai-preview" id="ai-preview"></div>
      <button class="btn btn-primary" id="ai-submit">${r.done ? '重新提交' : '提交打卡'}</button>
    </div>`;
    body.innerHTML = html;

    const fileInput = document.getElementById('ai-file');
    const preview = document.getElementById('ai-preview');
    const submit = document.getElementById('ai-submit');
    let dataUrl = null;
    fileInput.onchange = () => {
      const f = fileInput.files[0]; if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const max = 900;
          const scale = Math.min(1, max / Math.max(img.width, img.height));
          const cv = document.createElement('canvas');
          cv.width = Math.round(img.width * scale); cv.height = Math.round(img.height * scale);
          cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
          dataUrl = cv.toDataURL('image/jpeg', 0.8);
          preview.innerHTML = '<img src="' + dataUrl + '" style="max-width:200px;border-radius:10px"/>';
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(f);
    };
    submit.onclick = async () => {
      if (!dataUrl) { alert('请先选择截图'); return; }
      submit.disabled = true; submit.textContent = '提交中…';
      try {
        await api('POST', '/api/ai-skill/checkin', { date: r.date, image: dataUrl });
        await loadAiskill();
      } catch (e) { alert('提交失败：' + e.message); submit.disabled = false; submit.textContent = r.done ? '重新提交' : '提交打卡'; }
    };
  } catch (e) {
    body.innerHTML = '<div class="muted">加载失败：' + escapeHtml(e.message) + '</div>';
  }
}

async function renderUser(c) {
  if (!profile) { try { profile = await api('GET', '/api/profile'); } catch (e) {} }
  const p = profile || { username: user.username, gender: '', birthday: '', theme: null };
  const theme = p.theme || { fontColor: '', sidebarBg: '', contentBg: '', fontSize: 14 };

  // ---- 账户信息 ----
  const acc = document.createElement('div'); acc.className = 'card';
  acc.innerHTML = `<h3>👤 账户信息</h3>`;
  const info = document.createElement('div'); info.className = 'profile-row';
  info.innerHTML = `<span class="profile-label">用户名</span><span class="profile-val"></span>`;
  info.querySelector('.profile-val').textContent = p.username;
  acc.append(info);
  c.append(acc);

  // ---- 基本资料：性别 / 生日 ----
  const basic = document.createElement('div'); basic.className = 'card';
  basic.innerHTML = `<h3>📝 基本资料</h3>`;
  const gRow = document.createElement('div'); gRow.className = 'profile-row';
  gRow.innerHTML = `<span class="profile-label">性别</span>`;
  const sel = document.createElement('select'); sel.className = 'profile-input';
  [['', '暂不填写'], ['男', '男'], ['女', '女'], ['其他', '其他']].forEach(([v, t]) => {
    const o = document.createElement('option'); o.value = v; o.textContent = t; if (p.gender === v) o.selected = true; sel.append(o);
  });
  gRow.append(sel);
  const bRow = document.createElement('div'); bRow.className = 'profile-row';
  bRow.innerHTML = `<span class="profile-label">生日</span>`;
  const bInp = document.createElement('input'); bInp.type = 'date'; bInp.className = 'profile-input'; bInp.value = p.birthday || '';
  bRow.append(bInp);
  const saveBasic = document.createElement('button'); saveBasic.className = 'btn btn-primary'; saveBasic.textContent = '保存资料';
  saveBasic.onclick = async () => {
    await api('PUT', '/api/profile', { gender: sel.value, birthday: bInp.value, theme });
    p.gender = sel.value; p.birthday = bInp.value; p.theme = theme;
    saveBasic.textContent = '已保存 ✓'; setTimeout(() => saveBasic.textContent = '保存资料', 1500);
  };
  basic.append(gRow, bRow, saveBasic);
  c.append(basic);

  // ---- 修改密码 ----
  const pwCard = document.createElement('div'); pwCard.className = 'card';
  pwCard.innerHTML = `<h3>🔑 修改密码</h3>`;
  const oldI = mkInput('password', '原密码');
  const newI = mkInput('password', '新密码（至少 4 位）');
  const cfmI = mkInput('password', '确认新密码');
  const pwMsg = document.createElement('div'); pwMsg.className = 'auth-msg';
  const pwBtn = document.createElement('button'); pwBtn.className = 'btn btn-primary'; pwBtn.textContent = '确认修改';
  pwBtn.onclick = async () => {
    pwMsg.style.color = 'var(--red)'; pwMsg.textContent = '';
    if (newI.value.length < 4) { pwMsg.textContent = '新密码至少 4 位'; return; }
    if (newI.value !== cfmI.value) { pwMsg.textContent = '两次输入的新密码不一致'; return; }
    try {
      await api('POST', '/api/change-password', { oldPassword: oldI.value, newPassword: newI.value });
      pwMsg.style.color = 'var(--green)'; pwMsg.textContent = '密码修改成功，下次请用新密码登录';
      const creds = JSON.parse(localStorage.getItem('wb_creds') || 'null');
      if (creds) { creds.password = newI.value; localStorage.setItem('wb_creds', JSON.stringify(creds)); }
      oldI.value = newI.value = cfmI.value = '';
    } catch (e) { pwMsg.textContent = e.message; }
  };
  pwCard.append(oldI, newI, cfmI, pwMsg, pwBtn);
  c.append(pwCard);

  // ---- 主题设置（中国风配色参考）----
  const themeCard = document.createElement('div'); themeCard.className = 'card';
  themeCard.innerHTML = `<h3>🎨 主题设置（中国风配色参考）</h3>
    <p class="theme-hint">点击下方色块或右侧取色器，可分别设置 字体颜色 / 左侧栏颜色 / 右边内容颜色，修改即时生效并自动保存。</p>`;
  const controls = [
    { key: 'fontColor', label: '字体颜色' },
    { key: 'sidebarBg', label: '左侧栏颜色' },
    { key: 'contentBg', label: '右边内容颜色' }
  ];
  controls.forEach(ctrl => {
    const row = document.createElement('div'); row.className = 'theme-row';
    const lab = document.createElement('div'); lab.className = 'theme-label'; lab.textContent = ctrl.label;
    const swatches = document.createElement('div'); swatches.className = 'swatches';
    THEME_PALETTE.forEach(col => {
      const sw = document.createElement('button'); sw.className = 'swatch';
      sw.style.background = col; sw.dataset.color = col; sw.title = col;
      sw.onclick = () => { theme[ctrl.key] = col; applyTheme(theme); saveTheme(theme); markActive(swatches, theme[ctrl.key]); };
      swatches.append(sw);
    });
    const picker = document.createElement('input'); picker.type = 'color'; picker.className = 'color-picker';
    picker.value = normalizeHex(theme[ctrl.key]) || '#ffffff';
    picker.oninput = () => { theme[ctrl.key] = picker.value; applyTheme(theme); saveTheme(theme); markActive(swatches, theme[ctrl.key]); };
    row.append(lab, swatches, picker);
    themeCard.append(row);
    markActive(swatches, theme[ctrl.key]);
  });
  c.append(themeCard);

  // ---- 字体大小 ----
  const fsCard = document.createElement('div'); fsCard.className = 'card';
  fsCard.innerHTML = `<h3>🔠 字体大小</h3>`;
  const fsRow = document.createElement('div'); fsRow.className = 'theme-row';
  const fsLab = document.createElement('div'); fsLab.className = 'theme-label'; fsLab.textContent = '字号';
  const slider = document.createElement('input'); slider.type = 'range'; slider.min = '12'; slider.max = '22'; slider.step = '1';
  slider.value = theme.fontSize || 14; slider.className = 'fs-slider';
  const prev = document.createElement('div'); prev.className = 'fs-preview'; prev.textContent = '工作台';
  prev.style.fontSize = (theme.fontSize || 14) + 'px';
  const fsVal = document.createElement('span'); fsVal.className = 'fs-val'; fsVal.textContent = (theme.fontSize || 14) + 'px';
  slider.oninput = () => {
    const sz = Number(slider.value);
    prev.style.fontSize = sz + 'px'; fsVal.textContent = sz + 'px';
  };
  const fsBtn = document.createElement('button'); fsBtn.className = 'btn btn-primary'; fsBtn.textContent = '确认字体大小';
  fsBtn.onclick = () => {
    theme.fontSize = Number(slider.value);
    applyTheme(theme); saveTheme(theme);
    fsBtn.textContent = '已应用 ✓'; setTimeout(() => fsBtn.textContent = '确认字体大小', 1500);
  };
  fsRow.append(fsLab, slider, prev, fsVal, fsBtn);
  fsCard.append(fsRow);
  c.append(fsCard);
}
function mkInput(type, ph) {
  const i = document.createElement('input'); i.type = type; i.placeholder = ph; i.className = 'profile-input';
  i.style.marginBottom = '12px'; return i;
}
function saveTheme(theme) {
  if (profile) profile.theme = theme;
  api('PUT', '/api/profile', { theme }).catch(() => {});
}
function markActive(swatches, color) {
  const hex = normalizeHex(color);
  swatches.querySelectorAll('.swatch').forEach(s => s.classList.toggle('active', s.dataset.color === hex));
}

// ================= 事件绑定 =================
$('#btn-login').onclick = doLogin;
$('#btn-register').onclick = doRegister;
$('#btn-logout').onclick = doLogout;
document.querySelectorAll('.nav-item').forEach(b => {
  b.onclick = () => loadModule(b.dataset.module);
});

// ================= 启动 =================
(async function init() {
  const creds = JSON.parse(localStorage.getItem('wb_creds') || 'null');
  const auto = localStorage.getItem('wb_auto') === '1';
  if (auto && creds) {
    try {
      const r = await api('POST', '/api/login', { username: creds.username, password: creds.password });
      token = r.token; user = r.user; localStorage.setItem('wb_token', token);
      return await afterAuth();
    } catch (e) { /* 自动登录失败则回落到手动登录 */ }
  }
  if (token) {
    try {
      const r = await api('GET', '/api/me');
      user = r.user; return await afterAuth();
    } catch (e) { token = null; localStorage.removeItem('wb_token'); }
  }
  if (creds) {
    $('#auth-username').value = creds.username;
    $('#auth-password').value = creds.password;
    $('#auth-remember').checked = true;
  }
  showAuth();
})();

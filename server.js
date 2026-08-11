// 每日任务工作台 - 后端服务（纯 Node，无第三方依赖）
// 提供多人注册/登录、各模块打卡数据持久化、按日/按周汇总接口
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
// 云端部署时可用 DATA_DIR 指向持久磁盘（如 /data）；默认放在项目目录下
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const STORE = path.join(DATA_DIR, 'store.json');
const PORT = process.env.PORT || 3000;

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// ---- 数据装载 ----
let store = { users: [], data: {} };
if (fs.existsSync(STORE)) {
  try { store = JSON.parse(fs.readFileSync(STORE, 'utf8')); } catch (e) { store = { users: [], data: {} }; }
}
if (!store.users) store.users = [];
if (!store.data) store.data = {};

const sessions = {}; // token -> userId（内存态）

function save() { fs.writeFileSync(STORE, JSON.stringify(store)); }
function newId() { return crypto.randomBytes(8).toString('hex'); }
function newToken() { return crypto.randomBytes(24).toString('hex'); }
function hashPassword(pw, salt) { return crypto.scryptSync(pw, salt, 64).toString('hex'); }

function fmt(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function weekRange(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const day = dt.getDay(); // 0=周日
  const diff = (day === 0 ? -6 : 1 - day); // 回退到周一
  const monday = new Date(y, m - 1, d + diff);
  const sunday = new Date(y, m - 1, d + diff + 6);
  return { start: fmt(monday), end: fmt(sunday) };
}
function ensureUser(uid) {
  if (!store.data[uid]) store.data[uid] = { exercise: {}, reading: {}, health: {}, medicine: {}, expenses: [], aiSkills: {} };
  return store.data[uid];
}
function authUserId(req) {
  const h = req.headers['authorization'] || '';
  const m = h.match(/^Bearer\s+(.+)$/);
  if (!m) return null;
  return sessions[m[1]] || null;
}

// ---- 工具 ----
function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (e) { resolve({}); }
    });
  });
}

// ---- 静态文件 ----
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.webp': 'image/webp' };
function serveStatic(req, res) {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.join(PUBLIC, path.normalize(urlPath).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(PUBLIC)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(filePath, (err, content) => {
    if (err) {
      // SPA 回退
      fs.readFile(path.join(PUBLIC, 'index.html'), (e2, c2) => {
        if (e2) { res.writeHead(404); return res.end('not found'); }
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
        res.end(c2);
      });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(content);
  });
}

// ---- 每日内容：新闻热点 & AI 技能 ----
const NEWS_SOURCES = [
  { name: '人民网·时政', url: 'https://www.people.com.cn/rss/politics.xml' },
  { name: '人民网·国际', url: 'https://www.people.com.cn/rss/world.xml' },
  { name: '人民网·财经', url: 'https://www.people.com.cn/rss/finance.xml' },
  { name: '中国新闻网·滚动', url: 'https://www.chinanews.com.cn/rss/scroll-news.xml' },
];

async function fetchNewsSource(src) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const r = await fetch(src.url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: ctrl.signal });
    clearTimeout(timer);
    const xml = await r.text();
    const out = [];
    const re = /<item>([\s\S]*?)<\/item>/g; let m;
    while ((m = re.exec(xml)) && out.length < 12) {
      const block = m[1];
      const reMap = {
        title: /<title[^>]*>([\s\S]*?)<\/title>/i,
        link: /<link[^>]*>([\s\S]*?)<\/link>/i,
        description: /<description[^>]*>([\s\S]*?)<\/description>/i,
        pubDate: /<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i,
      };
      const pick = (tag) => {
        const mm = block.match(reMap[tag]);
        if (!mm) return '';
        return mm[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim();
      };
      const title = pick('title');
      const link = pick('link');
      if (!title || !link) continue;
      let desc = pick('description').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      out.push({ title, link, desc: desc.slice(0, 110), source: src.name, pubDate: pick('pubDate') });
    }
    return out;
  } catch (e) { return []; }
}

async function getDailyNews() {
  const today = new Date().toISOString().slice(0, 10);
  const cacheFile = path.join(DATA_DIR, 'news-' + today + '.json');
  try { return JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch (e) {}
  const results = await Promise.all(NEWS_SOURCES.map(fetchNewsSource));
  let all = [];
  results.forEach(arr => { all = all.concat(arr); });
  const seen = new Set();
  all = all.filter(it => { if (seen.has(it.link)) return false; seen.add(it.link); return true; });
  const data = { date: today, updatedAt: Date.now(), sources: NEWS_SOURCES.map(s => s.name), items: all };
  if (all.length) { try { fs.writeFileSync(cacheFile, JSON.stringify(data)); } catch (e) {} }
  return data;
}

const AI_SKILLS = [
  { title: '一句话总结长文', instruction: '请用 3 句话概括下面这篇文章的核心观点，并列出 1 个最值得思考的问题：', example: '把一篇公众号长文粘贴给 AI，让它提炼要点。', tip: '加「用大白话」「面向小学生」等约束，输出更易读。' },
  { title: '角色扮演面试官', instruction: '请你扮演一名资深前端工程师，针对「闭包与事件循环」对我进行 5 轮追问，每轮等我回答后再继续。', example: '准备技术面试时让 AI 模拟考官。', tip: '先告诉 AI 你的目标岗位和水平，提问更精准。' },
  { title: '把废话改写成重点', instruction: '下面这段话太啰嗦，请在不改变原意的前提下压缩到 60 字以内：', example: '把冗长的周报、邮件改写成清晰重点。', tip: '可追加「语气：专业且友好」控制风格。' },
  { title: '用类比讲清概念', instruction: '请用一个生活中的类比，向 10 岁孩子解释「什么是 API」。', example: '学习新技术时让 AI 打比方。', tip: '指定受众年龄，类比更贴切。' },
  { title: '头脑风暴标题', instruction: '为一篇关于「下班后副业」的小红书笔记，生成 10 个有点击欲的标题，并标注风格。', example: '写笔记卡标题时用 AI 发散。', tip: '给 AI 你的受众和平台，标题更对味。' },
  { title: '代码审查小助手', instruction: '请审查下面这段 JavaScript 代码，指出潜在 bug、性能与可读性问题和改进建议：', example: '提交前让 AI 当 reviewer。', tip: '附上「运行环境/框架」背景，建议更准。' },
  { title: '翻译并保留语气', instruction: '请把下面中文翻译成英文，保留轻松口语的语气，不要逐字硬译：', example: '本地化文案、邮件时用。', tip: '提供目标读者，翻译更地道。' },
  { title: '列出学习路线图', instruction: '我想 30 天入门 Python 数据分析，请给我一份每周主题 + 每天 1 小时的学习路线。', example: '自学新技能前让 AI 规划。', tip: '说明你的基础和每天可用时间，计划更可行。' },
  { title: '改写提示词本身', instruction: '下面是我写的一个 AI 提示词，请帮我校准它，让输出更稳定可控：', example: '优化自己的 prompt。', tip: '让 AI 指出模糊词并给替换建议。' },
  { title: '模拟用户提需求', instruction: '请你扮演挑剔的产品经理，对我的方案提 5 个尖锐但建设性的质疑。', example: '方案评审前自测漏洞。', tip: '先给 AI 背景与方案摘要，质疑更靠谱。' },
  { title: '把数据讲成故事', instruction: '根据这组数据 [粘贴数据]，写一个 200 字、有画面感的业务洞察短文。', example: '周报/复盘里让数据会说话。', tip: '指定「给谁看」决定叙事角度。' },
  { title: '生成测试题自测', instruction: '针对「TCP 三次握手」出 5 道选择题并附答案和解析，难度中等。', example: '备考时让 AI 出卷。', tip: '要求「先不给答案，我答完再判」可模拟考试。' },
  { title: '多版本文案 A/B', instruction: '为同一款咖啡，写 3 版朋友圈文案，分别走「文艺 / 促销 / 种草」风格。', example: '发圈前让 AI 多给选项。', tip: '给预算和人群，文案更落地。' },
  { title: '拆解为可执行步骤', instruction: '把「组织一次家庭旅行」拆成带负责人和时间节点的清单。', example: '处理复杂任务时让 AI 拆解。', tip: '追加约束如「预算 5000、2 大 1 小」更具体。' },
  { title: '反向追问为什么', instruction: '我对「应该多读书」这个观点存疑，请站在反方给出 3 个有理有据的理由。', example: '训练批判性思维。', tip: '让 AI 切换立场，避免信息茧房。' },
];

function todayAiSkill() {
  const today = new Date().toISOString().slice(0, 10);
  const seq = Math.floor(Date.parse(today + 'T00:00:00Z') / 86400000);
  const idx = ((seq % AI_SKILLS.length) + AI_SKILLS.length) % AI_SKILLS.length;
  return { date: today, index: idx, total: AI_SKILLS.length, skill: AI_SKILLS[idx] };
}

// ---- 路由 ----
async function handle(req, res) {
  const urlPath = req.url.split('?')[0];

  // API
  if (urlPath.startsWith('/api/')) {
    const body = (req.method === 'GET' || req.method === 'HEAD') ? {} : await readBody(req);

    // 注册（用户名必填，密码留空默认 123456）
    if (req.method === 'POST' && urlPath === '/api/register') {
      const rawName = (body.username || '').toString().trim();
      let password = body.password;
      if (password === undefined || password === null || String(password).length === 0) password = '123456';
      password = String(password);
      if (!rawName) return sendJSON(res, 400, { error: '用户名不能为空' });
      if (store.users.find(u => u.username === rawName)) return sendJSON(res, 400, { error: '用户名已存在' });
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = hashPassword(password, salt);
      const user = { id: newId(), username: rawName, salt, hash, createdAt: Date.now() };
      store.users.push(user);
      store.data[user.id] = { exercise: {}, reading: {}, health: {}, medicine: {}, expenses: [], aiSkills: {} };
      save();
      const token = newToken(); sessions[token] = user.id;
      return sendJSON(res, 200, { token, user: { id: user.id, username: user.username } });
    }

    // 登录
    if (req.method === 'POST' && urlPath === '/api/login') {
      const { username, password } = body;
      const user = store.users.find(u => u.username === username);
      if (!user || hashPassword(password, user.salt) !== user.hash) return sendJSON(res, 401, { error: '用户名或密码错误' });
      const token = newToken(); sessions[token] = user.id;
      return sendJSON(res, 200, { token, user: { id: user.id, username: user.username } });
    }

    // 当前用户
    if (req.method === 'GET' && urlPath === '/api/me') {
      const uid = authUserId(req);
      if (!uid) return sendJSON(res, 401, { error: '未登录' });
      const user = store.users.find(u => u.id === uid);
      return sendJSON(res, 200, { user: { id: user.id, username: user.username } });
    }

    // 登出
    if (req.method === 'POST' && urlPath === '/api/logout') {
      const h = req.headers['authorization'] || '';
      const m = h.match(/^Bearer\s+(.+)$/);
      if (m) delete sessions[m[1]];
      return sendJSON(res, 200, { ok: true });
    }

    // 新闻热点（公开，按日缓存，无需登录）
    if (req.method === 'GET' && urlPath === '/api/news') {
      try { const d = await getDailyNews(); return sendJSON(res, 200, d); }
      catch (e) { return sendJSON(res, 502, { error: '获取新闻失败' }); }
    }

    // 受保护接口：需登录
    const uid = authUserId(req);
    if (!uid) return sendJSON(res, 401, { error: '未登录' });
    const u = ensureUser(uid);

    // 修改密码
    if (req.method === 'POST' && urlPath === '/api/change-password') {
      const { oldPassword, newPassword } = body;
      if (!oldPassword || !newPassword) return sendJSON(res, 400, { error: '请填写原密码和新密码' });
      const me = store.users.find(x => x.id === uid);
      if (!me || hashPassword(String(oldPassword), me.salt) !== me.hash) return sendJSON(res, 401, { error: '原密码错误' });
      if (String(newPassword).length < 4) return sendJSON(res, 400, { error: '新密码至少 4 位' });
      me.hash = hashPassword(String(newPassword), me.salt);
      save();
      return sendJSON(res, 200, { ok: true });
    }

    // 用户资料（性别、生日、主题）
    if (req.method === 'GET' && urlPath === '/api/profile') {
      const me = store.users.find(x => x.id === uid);
      return sendJSON(res, 200, {
        username: me.username,
        gender: me.gender || '',
        birthday: me.birthday || '',
        theme: me.theme || null
      });
    }
    if (req.method === 'PUT' && urlPath === '/api/profile') {
      const { gender, birthday, theme } = body;
      const me = store.users.find(x => x.id === uid);
      if (typeof gender === 'string') me.gender = gender;
      if (typeof birthday === 'string') me.birthday = birthday;
      if (theme && typeof theme === 'object') me.theme = theme;
      save();
      return sendJSON(res, 200, { ok: true });
    }

    // 当日全部数据
    if (req.method === 'GET' && urlPath.startsWith('/api/day/')) {
      const date = urlPath.slice('/api/day/'.length);
      const ex = u.exercise[date] || {};
      const reading = u.reading[date] || [];
      const health = u.health[date] || null;
      const med = u.medicine[date] || { morning: false, noon: false, evening: false, none: false };
      const dayExpenses = (u.expenses || []).filter(e => e.date === date);
      const { start, end } = weekRange(date);
      const weekExpenses = (u.expenses || []).filter(e => e.date >= start && e.date <= end);
      const weekly = {}; let total = 0;
      weekExpenses.forEach(e => { weekly[e.category] = (weekly[e.category] || 0) + Number(e.amount); total += Number(e.amount); });
      return sendJSON(res, 200, {
        date,
        exercise: ex,
        reading,
        health,
        medicine: med,
        expenses: dayExpenses,
        weekly,
        weekRange: { start, end }
      });
    }

    // 某月打卡活跃标记（用于日历回顾打点）
    if (req.method === 'GET' && urlPath.startsWith('/api/month/')) {
      const ym = urlPath.slice('/api/month/'.length);
      const prefix = ym + '-';
      const marks = {};
      Object.keys(u.exercise || {}).forEach(d => {
        if (d.startsWith(prefix)) (marks[d] = marks[d] || {}).exercise = Object.values(u.exercise[d]).some(v => v && v.checked);
      });
      Object.keys(u.reading || {}).forEach(d => {
        if (d.startsWith(prefix) && (u.reading[d] || []).length) (marks[d] = marks[d] || {}).reading = true;
      });
      Object.keys(u.health || {}).forEach(d => {
        if (d.startsWith(prefix)) (marks[d] = marks[d] || {}).health = true;
      });
      Object.keys(u.medicine || {}).forEach(d => {
        if (d.startsWith(prefix)) { const m = u.medicine[d]; (marks[d] = marks[d] || {}).medicine = m.none || (m.morning && m.noon && m.evening); }
      });
      (u.expenses || []).forEach(e => {
        if (e.date && e.date.startsWith(prefix)) (marks[e.date] = marks[e.date] || {}).account = true;
      });
      return sendJSON(res, 200, { ym, marks });
    }

    // 共享月历：某月内各用户每日打卡动作汇总（多人共享时查看"谁做了什么"）
    if (req.method === 'GET' && urlPath.startsWith('/api/shared/month/')) {
      const ym = urlPath.slice('/api/shared/month/'.length);
      const prefix = ym + '-';
      const days = {};
      const add = (date, user, action) => {
        if (!date || !date.startsWith(prefix)) return;
        (days[date] = days[date] || {});
        (days[date][user] = days[date][user] || []);
        if (!days[date][user].includes(action)) days[date][user].push(action);
      };
      store.users.forEach(u => {
        const ud = store.data[u.id] || {};
        Object.keys(ud.exercise || {}).forEach(d => {
          if (Object.values(ud.exercise[d] || {}).some(v => v && v.checked)) add(d, u.username, '🏃运动');
        });
        Object.keys(ud.reading || {}).forEach(d => {
          if ((ud.reading[d] || []).length) add(d, u.username, '📚看书');
        });
        Object.keys(ud.health || {}).forEach(d => {
          if (ud.health[d]) add(d, u.username, ud.health[d].type === 'other' ? '💚健康·其他' : '💚健康');
        });
        Object.keys(ud.medicine || {}).forEach(d => {
          const m = ud.medicine[d] || {};
          if (m.none || (m.morning && m.noon && m.evening)) add(d, u.username, '💊吃药');
        });
        (ud.expenses || []).forEach(e => { if (e.date && e.date.startsWith(prefix)) add(e.date, u.username, '💰记账'); });
      });
      return sendJSON(res, 200, { ym, days });
    }

    // 运动打卡
    if (req.method === 'PUT' && urlPath === '/api/exercise') {
      const { date, items } = body;
      if (!date || !items) return sendJSON(res, 400, { error: '参数缺失' });
      u.exercise[date] = items;
      save();
      return sendJSON(res, 200, { ok: true });
    }

    // 看书打卡
    if (req.method === 'PUT' && urlPath === '/api/reading') {
      const { date, books } = body;
      if (!date || !Array.isArray(books)) return sendJSON(res, 400, { error: '参数缺失' });
      u.reading[date] = books;
      save();
      return sendJSON(res, 200, { ok: true });
    }

    // 健康打卡
    if (req.method === 'PUT' && urlPath === '/api/health') {
      const { date, type, text } = body;
      if (!date || !type) return sendJSON(res, 400, { error: '参数缺失' });
      u.health[date] = { type, text: text || '' };
      save();
      return sendJSON(res, 200, { ok: true });
    }

    // 吃药打卡
    if (req.method === 'PUT' && urlPath === '/api/medicine') {
      const { date, morning, noon, evening, none } = body;
      if (!date) return sendJSON(res, 400, { error: '参数缺失' });
      u.medicine[date] = {
        morning: !!morning, noon: !!noon, evening: !!evening, none: !!none
      };
      save();
      return sendJSON(res, 200, { ok: true });
    }

    // 记账 - 新增
    if (req.method === 'POST' && urlPath === '/api/expense') {
      const { date, category, amount } = body;
      if (!date || !category || !(Number(amount) > 0)) return sendJSON(res, 400, { error: '参数缺失或金额无效' });
      if (!u.expenses) u.expenses = [];
      const rec = { id: newId(), date, category, amount: Number(amount), createdAt: Date.now() };
      u.expenses.push(rec);
      save();
      return sendJSON(res, 200, { ok: true, record: rec });
    }

    // 记账 - 删除
    if (req.method === 'DELETE' && urlPath === '/api/expense') {
      const { id } = body;
      if (!u.expenses) u.expenses = [];
      u.expenses = u.expenses.filter(e => e.id !== id);
      save();
      return sendJSON(res, 200, { ok: true });
    }

    // 每日 AI 技能 - 今日指令 + 打卡状态
    if (req.method === 'GET' && urlPath === '/api/ai-skill/today') {
      const uid = authUserId(req); if (!uid) return sendJSON(res, 401, { error: '未登录' });
      const u = ensureUser(uid);
      const t = todayAiSkill();
      const done = (u.aiSkills && u.aiSkills[t.date]) || null;
      return sendJSON(res, 200, { date: t.date, index: t.index, total: t.total, skill: t.skill, done });
    }

    // 每日 AI 技能 - 上传截图打卡
    if (req.method === 'POST' && urlPath === '/api/ai-skill/checkin') {
      const uid = authUserId(req); if (!uid) return sendJSON(res, 401, { error: '未登录' });
      const u = ensureUser(uid);
      const { date, image } = body;
      if (!date || !image) return sendJSON(res, 400, { error: '参数缺失' });
      u.aiSkills = u.aiSkills || {};
      u.aiSkills[date] = { done: true, image: String(image).slice(0, 6e6), checkedAt: Date.now() };
      save();
      return sendJSON(res, 200, { ok: true });
    }

    return sendJSON(res, 404, { error: '接口不存在' });
  }

  // 静态资源
  return serveStatic(req, res);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(err => {
    console.error(err);
    if (!res.headersSent) sendJSON(res, 500, { error: '服务器错误' });
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`工作台已启动: http://localhost:${PORT}`);
});

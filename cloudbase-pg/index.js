// 腾讯云 CloudBase 共享 PostgreSQL：通过网关 REST/RPC 访问（无需 TCP 直连）
// 环境变量：PG_API_KEY（服务端 API Key），PG_GATEWAY（可选）
const GATEWAY = process.env.PG_GATEWAY || 'https://wechat-d2giwwpfm7bb4552e.api.tcloudbasegateway.com';
const API_KEY = process.env.PG_API_KEY || '';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '3065986479.Admin';
const SITE_URL = 'https://wechat-d2giwwpfm7bb4552e-1557069459.tcloudbaseapp.com/';

async function rpc(name, payload) {
  const res = await fetch(`${GATEWAY}/v1/rdb/rest/rpc/${name}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const text = await res.text();
  if (!res.ok) throw new Error('PG RPC ' + res.status + ': ' + text.slice(0, 200));
  try { return JSON.parse(text); } catch { return text; }
}

// 把 ? 占位符安全地内联成 SQL 字面量（参数均为应用层传值）
function lit(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '0';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return "'" + String(v).replace(/'/g, "''") + "'";
}
function inline(sql, params) {
  let i = 0;
  return sql.replace(/\?/g, () => lit(params[i++]));
}

const D1 = {
  prepare(sql) {
    let params = [];
    const api = {
      bind(...values) { params = values; return api; },
      async all() {
        const r = await rpc('query_sql', { _sql: inline(sql, params) });
        // RPC 直接返回 query_sql 的 jsonb 数组，不再多包一层
        return { results: Array.isArray(r) ? r : [] };
      },
      async first() { return (await this.all()).results[0] || null; },
      async run() {
        const r = await rpc('exec_sql', { _sql: inline(sql, params) });
        return { changes: typeof r === 'number' ? r : (Array.isArray(r) ? Number(r[0]) || 0 : 0) };
      }
    };
    return api;
  }
};
// Cloudflare Worker 后端：D1 数据库 + 登录 + 转账申请 + PushPlus
// 绑定 D1 数据库变量名为 DB

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers': '*',
  'Access-Control-Max-Age': '86400'
};
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...CORS, 'Content-Type': 'application/json' }
});
const fail = (msg, status = 400) => json({ ok: false, msg }, status);
const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const hex = bytes => Array.from(new Uint8Array(bytes)).map(b => b.toString(16).padStart(2, '0')).join('');
const randomHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));

// 进程内缓存（函数实例复用时有效）：把每个请求 2~5 次跨境查询压到 0~2 次
const MEM = { cfg: null, cfgAt: 0, users: new Map(), files: new Map() };
const CFG_TTL = 60000;
const USER_TTL = 120000;
const dropUserCache = token => MEM.users.delete(token);
const clearUserCache = () => MEM.users.clear();

async function getCfg(env, force) {
  const t = Date.now();
  if (!force && MEM.cfg && t - MEM.cfgAt < CFG_TTL) return MEM.cfg;
  const row = await env.DB.prepare('select * from config where id=1').first();
  MEM.cfg = row; MEM.cfgAt = t;
  return row;
}

async function derive(password, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const saltBytes = Uint8Array.from(salt.match(/../g) || [], h => parseInt(h, 16));
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' }, key, 256
  );
  return hex(bits);
}

async function createUser(env, username, password, displayName = '', role = 'user') {
  const cfg = await env.DB.prepare('select new_user_min_amount from config where id=1').first();
  const salt = randomHex(16);
  const hash = await derive(password, salt);
  await env.DB.prepare(`insert into users(id,username,display_name,role,password_salt,password_hash,min_amount,created_at)
    values(?,?,?,?,?,?,?,?)`).bind(uid(), username, displayName || username, role, salt, hash,
      cfg?.new_user_min_amount ?? 50, now()).run();
}

async function auth(request, env) {
  const header = request.headers.get('Authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return null;
  const hit = MEM.users.get(token);
  if (hit && Date.now() - hit.at < USER_TTL) return hit.user;
  // 一次查询同时校验会话并取出用户，省掉一次跨境往返
  const row = await env.DB.prepare(
    'select u.* from sessions s join users u on u.id=s.user_id where s.token=? and s.expires_at>?'
  ).bind(token, Date.now()).first();
  if (!row) { MEM.users.delete(token); return null; }
  MEM.users.set(token, { user: row, at: Date.now() });
  return row;
}

async function addAudit(env, user, action, target = '', detail = '') {
  await env.DB.prepare('insert into audit(actor_name,action,target,detail,created_at) values(?,?,?,?,?)')
    .bind(user?.display_name || user?.username || '系统', action, String(target), String(detail), now()).run();
}

async function notify(env, title, content) {
  const cfg = await getCfg(env);
  if (!cfg?.pushplus_token) return;
  try {
    await fetch('http://www.pushplus.plus/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: cfg.pushplus_token, title, content, template: 'html' })
    });
  } catch { /* 推送失败不影响主流程 */ }
}

function publicConfig(cfg) {
  return {
    max_single_amount: cfg.max_single_amount,
    new_user_min_amount: cfg.new_user_min_amount,
    fee_rate: cfg.fee_rate,
    max_working_days: cfg.max_working_days
  };
}

async function handle(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);
    const p = url.pathname;
    try {
      // 首次初始化管理员（需先在 Worker 变量里配置 ADMIN_PASSWORD）
      if (p === '/api/init' && (request.method === 'POST' || request.method === 'GET')) {
        const count = await env.DB.prepare('select count(*) as n from users').first();
        if (count.n > 0) return fail('管理员已存在', 403);
        const password = env.ADMIN_PASSWORD;
        if (!password) return fail('请先在 Worker 环境变量中设置 ADMIN_PASSWORD');
        await createUser(env, env.ADMIN_USERNAME || 'admin', password, '管理员', 'admin');
        return json({ ok: true });
      }

      // 版本探针：部署后可用 /api/health 确认代码已生效
      if (p === '/api/health' && request.method === 'GET') {
        let db = null;
        if (url.searchParams.has('db')) {
          try { db = await env.DB.prepare('select 1 as ok').first(); }
          catch (e) { db = { error: e.message }; }
        }
        return json({ ok: true, build: 'pg-v1', db, now: Date.now() });
      }

      if (p === '/api/auth/me' && request.method === 'GET') {
        const user = await auth(request, env);
        if (!user) return fail('登录已失效', 401);
        const origin = new URL(request.url).origin;
        return json({ ...user, avatar_url: user.avatar_file_id ? origin + '/api/file/' + user.avatar_file_id : '' });
      }

      if (p === '/api/admin/profiles' && request.method === 'GET') {
        const admin = await auth(request, env);
        if (!admin || admin.role !== 'admin') return fail('需要管理员权限', 403);
        const origin = new URL(request.url).origin;
        const rows = await env.DB.prepare('select * from users order by username').all();
        return json(rows.results.map(u => ({ ...u, avatar_url: u.avatar_file_id ? origin + '/api/file/' + u.avatar_file_id : '' })));
      }

      // 登录
      if (p === '/api/auth/login' && request.method === 'POST') {
        const b = await request.json();
        const user = await env.DB.prepare('select * from users where username=?').bind(String(b.username || '').trim()).first();
        if (!user) return fail('用户名或密码错误');
        const input = await derive(String(b.password || ''), user.password_salt);
        if (input !== user.password_hash) return fail('用户名或密码错误');
        const token = randomHex(32);
        await env.DB.prepare('insert into sessions(token,user_id,expires_at) values(?,?,?)')
          .bind(token, user.id, Date.now() + 7 * 24 * 3600 * 1000).run();
        MEM.users.set(token, { user, at: Date.now() });
        return json({ access_token: token, user: { id: user.id, username: user.username } });
      }

      const user = await auth(request, env);
      const needAuth = () => user ? null : fail('登录已失效，请重新登录', 401);
      const needAdmin = () => user?.role === 'admin' ? null : fail('需要管理员权限', 403);

      if (p === '/api/auth/logout' && request.method === 'POST') {
        const token = (request.headers.get('Authorization') || '').slice(7);
        dropUserCache(token);
        await env.DB.prepare('delete from sessions where token=?').bind(token).run();
        return json({ ok: true });
      }

      // 首页一次性取齐：资料 + 配置 + 申请记录 + 收款码（并发查询，1 个请求搞定）
      if (p === '/api/bootstrap' && request.method === 'GET') {
        const guard = needAuth(); if (guard) return guard;
        const origin = new URL(request.url).origin;
        const [cfg, all, codeRows] = await Promise.all([
          getCfg(env),
          env.DB.prepare(`select r.*, u.display_name, u.username from requests r
            left join users u on u.id=r.user_id order by r.created_at desc`).all(),
          env.DB.prepare('select * from codes where user_id=? order by created_at desc').bind(user.id).all()
        ]);
        const rows = all.results.filter(r => user.role === 'admin' || r.user_id === user.id).map(r => ({
          ...r,
          use_food: !!r.use_food,
          urgent: !!r.urgent,
          payment_code_url: origin + '/api/file/' + r.payment_code_file_id,
          profiles: { display_name: r.display_name, username: r.username }
        }));
        return json({
          profile: { ...user, avatar_url: user.avatar_file_id ? origin + '/api/file/' + user.avatar_file_id : '' },
          config: publicConfig(cfg),
          requests: rows,
          codes: codeRows.results.map(c => ({ ...c, url: origin + '/api/file/' + c.file_id }))
        });
      }

      if (p === '/api/auth/password' && request.method === 'POST') {
        const guard = needAuth(); if (guard) return guard;
        const b = await request.json();
        const input = await derive(String(b.oldPassword || ''), user.password_salt);
        if (input !== user.password_hash) return fail('当前密码错误');
        const salt = randomHex(16);
        const hash = await derive(String(b.newPassword || ''), salt);
        await env.DB.prepare('update users set password_salt=?, password_hash=? where id=?').bind(salt, hash, user.id).run();
        clearUserCache();
        await addAudit(env, user, '修改密码', user.username, '用户自行修改登录密码');
        return json({ ok: true });
      }

      if (p === '/api/me/avatar' && request.method === 'PATCH') {
        const guard = needAuth(); if (guard) return guard;
        const b = await request.json();
        await env.DB.prepare('update users set avatar_file_id=? where id=?')
          .bind(String(b.url || '').split('/').pop(), user.id).run();
        clearUserCache();
        return json({ ok: true });
      }

      if (p === '/api/audit' && request.method === 'POST') {
        const guard = needAuth(); if (guard) return guard;
        const b = await request.json();
        await addAudit(env, user, b.action || '操作', b.target || '', b.detail || '');
        return json({ ok: true });
      }

      if (p === '/api/config' && request.method === 'GET') {
        const guard = needAuth(); if (guard) return guard;
        const cfg = await getCfg(env);
        return json(publicConfig(cfg));
      }

      if (p === '/api/config' && request.method === 'PATCH') {
        const guard = needAdmin() || needAuth(); if (guard) return guard;
        const b = await request.json();
        await env.DB.prepare(`update config set max_single_amount=?, new_user_min_amount=?, fee_rate=?, max_working_days=? where id=1`)
          .bind(Number(b.max_single_amount), Number(b.new_user_min_amount), Number(b.fee_rate), Number(b.max_working_days)).run();
        MEM.cfg = null;
        await addAudit(env, user, '修改全局配置', 'config', JSON.stringify(b));
        return json({ ok: true });
      }

      if (p === '/api/secrets/pushplus' && request.method === 'POST') {
        const guard = needAdmin() || needAuth(); if (guard) return guard;
        const b = await request.json();
        await env.DB.prepare('update config set pushplus_token=? where id=1').bind(String(b.token || '')).run();
        MEM.cfg = null;
        await addAudit(env, user, '修改 PushPlus token', 'config', '已更新推送 token');
        return json({ ok: true });
      }

      if (p === '/api/admin/users' && request.method === 'POST') {
        const guard = needAdmin() || needAuth(); if (guard) return guard;
        const b = await request.json();
        const name = String(b.username || '').trim();
        if (!/^[a-zA-Z0-9_.-]+$/.test(name)) return fail('用户名只能包含字母、数字、_ . -');
        const exists = await env.DB.prepare('select id from users where username=?').bind(name).first();
        if (exists) return fail('该用户名已存在');
        if (String(b.password || '').length < 6) return fail('密码至少 6 位');
        await createUser(env, name, b.password, b.displayName || name, 'user');
        await addAudit(env, user, '创建账号', name, '显示名称：' + (b.displayName || name));
        return json({ ok: true });
      }

      if (p.startsWith('/api/admin/users/')) {
        const guard = needAdmin() || needAuth(); if (guard) return guard;
        const parts = p.split('/').filter(Boolean);
        const id = parts[3];
        const target = await env.DB.prepare('select * from users where id=?').bind(id).first();
        if (!target) return fail('用户不存在', 404);
        if (parts[4] === 'password' && request.method === 'POST') {
          const b = await request.json();
          if (String(b.password || '').length < 6) return fail('密码至少 6 位');
          const salt = randomHex(16);
          const hash = await derive(String(b.password), salt);
          await env.DB.prepare('update users set password_salt=?, password_hash=? where id=?').bind(salt, hash, id).run();
        clearUserCache();
          await addAudit(env, user, '重置密码', target.username, '管理员重置了用户密码');
          return json({ ok: true });
        }
        if (parts[4] === 'adjust' && request.method === 'POST') {
          const b = await request.json().catch(() => ({}));
          let min = Math.min(500, Number(target.min_amount) + 2);
          if (b.min !== undefined && b.min !== null && b.min !== '') {
            min = Number(b.min);
            if (!Number.isFinite(min) || min < 0 || min > 500) return fail('额度需在 0~500 之间');
            min = Math.round(min * 100) / 100;
          }
          await env.DB.prepare('update users set min_amount=? where id=?').bind(min, id).run();
          clearUserCache();
          await addAudit(env, user, '额度调整', target.username, `最低起始额度从 ${target.min_amount} 调整为 ${min}`);
          return json({ ok: true, min_amount: min });
        }
        if (request.method === 'PATCH') {
          const b = await request.json();
          if (id === user.id && b.role !== 'admin') return fail('不能取消自己的管理员权限');
          await env.DB.prepare('update users set role=?, display_name=? where id=?')
            .bind(b.role || target.role, b.display_name ?? target.display_name, id).run();
          await addAudit(env, user, '修改角色', target.username, b.role || target.role);
          return json({ ok: true });
        }
        if (request.method === 'DELETE') {
          if (id === user.id) return fail('不能删除自己');
          await env.DB.prepare('delete from sessions where user_id=?').bind(id).run();
          await env.DB.prepare('delete from codes where user_id=?').bind(id).run();
          await env.DB.prepare('delete from users where id=?').bind(id).run();
          clearUserCache();
          await addAudit(env, user, '删除用户', target.username, '');
          return json({ ok: true });
        }
      }

      // 图片上传（存 D1，最大 3MB）
      if (p === '/api/upload' && request.method === 'POST') {
        const guard = needAuth(); if (guard) return guard;
        const form = await request.formData();
        const file = form.get('file');
        if (!file || typeof file === 'string') return fail('没有收到文件');
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (bytes.length > 3 * 1024 * 1024) return fail('图片不能超过 3MB');
        let binary = '';
        for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        const id = uid();
        await env.DB.prepare('insert into files(id,mime,data,created_at) values(?,?,?,?)')
          .bind(id, file.type || 'image/png', btoa(binary), now()).run();
        return json({ ok: true, id, url: new URL('/api/file/' + id, request.url).toString() });
      }

      if (p.startsWith('/api/file/') && request.method === 'GET') {
        const id = p.split('/')[3];
        if (!MEM.files) MEM.files = new Map();
        let file = MEM.files.get(id);
        if (!file) {
          file = await env.DB.prepare('select * from files where id=?').bind(id).first();
          if (file && MEM.files.size < 20) MEM.files.set(id, file);
        }
        if (!file) return fail('文件不存在', 404);
        const binary = atob(file.data);
        const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
        // 文件名是 UUID、内容不变，让浏览器长期缓存，避免每次开页面都重新下载
        return new Response(bytes, {
          headers: {
            ...CORS,
            'Content-Type': file.mime,
            'Cache-Control': 'public, max-age=31536000, immutable'
          }
        });
      }

      if (p === '/api/codes' && request.method === 'GET') {
        const guard = needAuth(); if (guard) return guard;
        const rows = await env.DB.prepare('select * from codes where user_id=? order by created_at desc').bind(user.id).all();
        const origin = new URL(request.url).origin;
        return json(rows.results.map(c => ({ ...c, url: origin + '/api/file/' + c.file_id })));
      }

      if (p === '/api/codes' && request.method === 'POST') {
        const guard = needAuth(); if (guard) return guard;
        const b = await request.json();
        const fileId = String(b.url || '').split('/').pop();
        if (!fileId) return fail('请先上传图片');
        const id = uid();
        await env.DB.prepare('insert into codes(id,user_id,name,file_id,created_at) values(?,?,?,?,?)')
          .bind(id, user.id, b.name || '收款码', fileId, now()).run();
        return json({ ok: true, id });
      }

      if (p.startsWith('/api/codes/') && request.method === 'DELETE') {
        const guard = needAuth(); if (guard) return guard;
        const id = p.split('/')[3];
        await env.DB.prepare('delete from codes where id=? and user_id=?').bind(id, user.id).run();
        return json({ ok: true });
      }

      if (p === '/api/requests' && request.method === 'GET') {
        const guard = needAuth(); if (guard) return guard;
        const all = await env.DB.prepare(`select r.*, u.display_name, u.username from requests r
          left join users u on u.id=r.user_id order by r.created_at desc`).all();
        const origin = new URL(request.url).origin;
        const rows = all.results.filter(r => user.role === 'admin' || r.user_id === user.id).map(r => ({
          ...r,
          use_food: !!r.use_food,
          urgent: !!r.urgent,
          payment_code_url: origin + '/api/file/' + r.payment_code_file_id,
          profiles: { display_name: r.display_name, username: r.username }
        }));
        return json(rows);
      }

      if (p === '/api/requests' && request.method === 'POST') {
        const guard = needAuth(); if (guard) return guard;
        const b = await request.json();
        const cfg = await getCfg(env);
        const amount = Number(b.amount);
        if (!(amount > 0) || Math.round(amount) % 10 !== 0) return fail('金额必须是 10 的倍数');
        if (amount > cfg.max_single_amount && !b.urgent) return fail('超过单次上限，请勾选加急/特批');
        if (b.use_food && !String(b.food_content || '').trim()) return fail('请填写 FOOD 内容');
        const pending = await env.DB.prepare("select id from requests where user_id=? and status='pending'").bind(user.id).first();
        if (pending) return fail('你已有待审批申请，不能重复提交');
        const d = new Date();
        const monthStart = new Date(d.getFullYear(), d.getMonth(), 1).toISOString();
        const used = await env.DB.prepare('select count(*) as n from requests where user_id=? and created_at>=? and status<>?')
          .bind(user.id, monthStart, 'rejected').first();
        if (used.n >= 1) return fail('本月次数已用完，请下月再申请');

        const code = randomHex(3).slice(0, 6).replace(/[^a-z0-9]/g, 'a');
        const token = randomHex(24);
        const id = uid();
        await env.DB.prepare(`insert into requests(id,short_code,user_id,amount,fee,actual_amount,use_food,food_content,
          payment_code_name,payment_code_file_id,expected_time,code_sent_at,urgent,status,approval_token,token_expires_at,created_at)
          values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
          id, code, user.id, amount, Number(b.fee) || 0, Number(b.actual_amount) || amount,
          b.use_food ? 1 : 0, b.food_content || '', b.payment_code_name || '',
          String(b.payment_code_url || '').split('/').pop(),
          b.expected_time, now(), b.urgent ? 1 : 0, 'pending', token, Date.now() + 7 * 24 * 3600 * 1000, now()
        ).run();
        await addAudit(env, user, '提交转账申请', String(amount),
          '手续费 ' + (Number(b.fee) || 0) + '，FOOD ' + (b.food_content || '无'));
        const site = env.SITE_URL || 'https://wechat-d2giwwpfm7bb4552e-1557069459.tcloudbaseapp.com/';
        const link = site.replace(/\/$/, '') + '/404.html?code=' + code + '&t=' + token;
        await notify(env, '新转账申请待审批',
          `申请人：${user.display_name || user.username}<br>目标金额：${amount}<br>手续费：${Number(b.fee) === 0 ? 'FREE' : b.fee}` +
          `<br>实际到账：${b.actual_amount}<br>期望到账：${b.expected_time}` +
          (b.use_food ? `<br>FOOD：${b.food_content}` : '') + (b.urgent ? '<br><b>加急/特批</b>' : '') +
          `<br><br><a href="${link}">【快速审批】</a>`);
        return json({ ok: true, id, short_code: code });
      }

      if (p.startsWith('/api/requests/') && request.method === 'POST') {
        const guard = needAuth(); if (guard) return guard;
        const parts = p.split('/').filter(Boolean);
        const id = parts[3];
        const r = await env.DB.prepare('select * from requests where id=?').bind(id).first();
        if (!r || (r.user_id !== user.id && user.role !== 'admin')) return fail('申请不存在', 404);
        if (parts[4] === 'supplement') {
          if (r.status !== 'pending') return fail('该申请已处理，无法补充');
          const b = await request.json();
          await env.DB.prepare('update requests set payment_code_name=?, payment_code_file_id=?, supplemented_at=?, expected_time=? where id=?')
            .bind(b.name, String(b.url || '').split('/').pop(), now(), b.expected, id).run();
          await addAudit(env, user, '补充收款码', id, '到账时间顺延至 ' + b.expected);
          return json({ ok: true });
        }
        if (parts[4] === 'complete') {
          if (user.role !== 'admin') return fail('需要管理员权限', 403);
          if (r.status !== 'approved') return fail('只有已批准的申请才能标记到账');
          const min = Math.min(500, Number(user.min_amount) + 50);
          await env.DB.prepare("update requests set status='completed', completed_at=? where id=?").bind(now(), id).run();
          clearUserCache();
        await env.DB.prepare('update users set success_count=success_count+1, min_amount=? where id=?')
            .bind(min, r.user_id).run();
          const target = await env.DB.prepare('select display_name,username from users where id=?').bind(r.user_id).first();
          await addAudit(env, user, '标记到账', id, `${target?.display_name || target?.username || ''} 已完成，最低起始额度升至 ${min}`);
          await notify(env, '转账已完成到账',
            `${target?.display_name || target?.username || ''}，到账金额 ${r.actual_amount}。最低起始额度已升至 ${min} 元。`);
          return json({ ok: true, min_amount: min });
        }
      }

      if (p.startsWith('/api/requests/') && request.method === 'PATCH' && p.endsWith('/read')) {
        const guard = needAdmin() || needAuth(); if (guard) return guard;
        const id = p.split('/')[3];
        await env.DB.prepare('update requests set read_at=? where id=?').bind(now(), id).run();
        return json({ ok: true });
      }

      if (p === '/api/audit' && request.method === 'GET') {
        const guard = needAdmin() || needAuth(); if (guard) return guard;
        const rows = await env.DB.prepare('select * from audit order by id desc limit 300').all();
        return json(rows.results.map(r => ({ ...r, created_at: r.created_at })));
      }

      // 管理员删除单条或全部审计日志（删除行为本身不再记日志，避免删了又生成）
      if (p.startsWith('/api/audit/') && request.method === 'DELETE') {
        const guard = needAdmin() || needAuth(); if (guard) return guard;
        const id = p.split('/')[3];
        await env.DB.prepare('delete from audit where id=?').bind(id).run();
        return json({ ok: true });
      }
      if (p === '/api/audit' && request.method === 'DELETE') {
        const guard = needAdmin() || needAuth(); if (guard) return guard;
        await env.DB.prepare('delete from audit').run();
        return json({ ok: true });
      }

      // 快速审批链接：凭一次性 token 免登录访问
      if (p === '/api/public/request' && request.method === 'GET') {
        const token = url.searchParams.get('token') || '';
        const r = await env.DB.prepare('select * from requests where approval_token=? and token_expires_at>?')
          .bind(token, Date.now()).first();
        if (!r) return fail('链接无效或已超过 7 天有效期');
        const u = await env.DB.prepare('select display_name,username from users where id=?').bind(r.user_id).first();
        const origin = new URL(request.url).origin;
        return json({ ok: true, ...r, user_name: u?.display_name || u?.username || '',
          use_food: !!r.use_food, urgent: !!r.urgent,
          payment_code_url: origin + '/api/file/' + r.payment_code_file_id });
      }

      if (p === '/api/public/read' && request.method === 'POST') {
        const b = await request.json();
        const r = await env.DB.prepare('select id from requests where approval_token=? and token_expires_at>?')
          .bind(String(b.token || ''), Date.now()).first();
        if (!r) return fail('链接无效');
        await env.DB.prepare('update requests set read_at=? where id=?').bind(now(), r.id).run();
        return json({ ok: true });
      }

      if (p === '/api/public/decide' && request.method === 'POST') {
        const b = await request.json();
        const token = String(b.token || '');
        const r = await env.DB.prepare('select * from requests where approval_token=? and token_expires_at>?')
          .bind(token, Date.now()).first();
        if (!r) return fail('链接无效或已超过 7 天有效期');
        if (r.status !== 'pending') return fail('该申请已处理');
        const action = b.action;
        if (!['approved', 'rejected'].includes(action)) return fail('操作无效');
        if (action === 'rejected' && !String(b.reason || '').trim()) return fail('请填写打回原因');
        if (r.urgent && action === 'approved' && !b.confirm) return fail('该申请为加急特批，请二次确认');
        await env.DB.prepare('update requests set status=?, reject_reason=?, processed_at=?, read_at=?, approval_token=null where id=?')
          .bind(action, action === 'rejected' ? b.reason : '', now(), r.read_at || now(), r.id).run();
        await addAudit(env, null, action === 'approved' ? '批准申请' : '打回申请', r.id,
          `快速审批链接：金额 ${r.amount}` + (action === 'rejected' ? '，原因：' + b.reason : ''));
        const u = await env.DB.prepare('select display_name,username from users where id=?').bind(r.user_id).first();
        await notify(env, '转账申请' + (action === 'approved' ? '已批准' : '已打回'),
          `${u?.display_name || u?.username || ''}，目标金额 ${r.amount}。` +
          (action === 'approved' ? '已批准，请等待到账。' : '已打回，原因：' + b.reason));
        return json({ ok: true, status: action });
      }

      return fail('接口不存在: ' + p, 404);
    } catch (e) {
      return fail(e.message || '服务器错误', 500);
    }
}

const http = require('http');
const PORT = 9000;
const NODE_CORS = {
  // Access-Control-Allow-Origin 由腾讯云 HTTP 网关自动添加，不要再写，否则重复导致 CORS 失败
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers': '*'
};

http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, NODE_CORS); res.end(); return; }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  const headers = { ...req.headers };
  delete headers.host;
  delete headers['content-length'];
  let path = req.url || '/';
  if (!path.startsWith('/api/')) path = '/api' + (path === '/' ? '' : path);
  try {
    // 用真实网关域名构造请求，保证返回的头像/收款码 URL 可在浏览器加载
    const request = new Request('https://wechat-d2giwwpfm7bb4552e-1557069459.ap-shanghai.app.tcloudbase.com' + path, {
      method: req.method,
      headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : body
    });
    const response = await handle(request, {
      DB: D1,
      ADMIN_PASSWORD,
      SITE_URL
    });
    const buffer = Buffer.from(await response.arrayBuffer());
    const out = { ...NODE_CORS };
    response.headers.forEach((v, k) => {
      if (k.startsWith('access-control-')) return;
      if (['content-encoding', 'content-length', 'transfer-encoding'].includes(k)) return;
      out[k] = v;
    });
    res.writeHead(response.status, out);
    res.end(buffer);
  } catch (err) {
    res.writeHead(500, { ...NODE_CORS, 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, msg: err.message }));
  }
}).listen(PORT, () => console.log('proxy listening on ' + PORT));
// 直接用 Supabase 的 HTTP 接口，无需引入任何第三方库
import { SUPABASE_URL, SUPABASE_ANON_KEY, USERNAME_EMAIL_DOMAIN, STORAGE_KEY } from './config.js';

function emailOf(input) {
  const v = String(input || '').trim();
  return v.includes('@') ? v : v + USERNAME_EMAIL_DOMAIN;
}

function loadSession() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    return s && s.access_token ? s : null;
  } catch { return null; }
}

let session = loadSession();
let refreshPromise = null;

export function getSession() { return session; }
export function currentUserId() { return session?.user?.id || null; }

export function setSession(s) {
  session = {
    ...s,
    expires_at: Number(s.expires_at) || Math.floor(Date.now() / 1000) + Number(s.expires_in || 3600)
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

export function clearSession() {
  session = null;
  localStorage.removeItem(STORAGE_KEY);
}

function errorText(data, status) {
  const msg = data && (data.msg || data.message || data.error_description ||
    (typeof data.error === 'string' ? data.error : data.error?.message)) || '';
  const friendly = {
    'Invalid login credentials': '用户名或密码错误',
    'Email not confirmed': '账号未激活，请在 Supabase 后台关闭邮箱确认',
    'User already registered': '该用户名已存在',
    'User not found': '用户不存在'
  };
  return friendly[msg] || msg || `请求失败（${status}）`;
}

async function request(path, { method = 'GET', body, auth = true, prefer } = {}) {
  const headers = { apikey: SUPABASE_ANON_KEY, Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth && session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
  if (prefer) headers.Prefer = prefer;

  let res;
  try {
    res = await fetch(SUPABASE_URL + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    throw new Error('无法连接服务器，请检查网络或 config.js 的配置');
  }

  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error(errorText(data, res.status));
  return data;
}

export async function ensureAuth() {
  if (!session) throw new Error('登录已失效，请重新登录');
  const exp = Number(session.expires_at) || 0;
  if (Date.now() / 1000 < exp - 60) return true;

  if (!refreshPromise) {
    const token = session.refresh_token;
    refreshPromise = (async () => {
      const data = await request('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST', body: { refresh_token: token }, auth: false
      });
      setSession({ ...session, ...data });
    })().finally(() => { refreshPromise = null; });
  }
  await refreshPromise;
  return true;
}

export async function login(username, password) {
  const data = await request('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: { email: emailOf(username), password },
    auth: false
  });
  setSession(data);
  return data;
}

export async function logout() {
  try {
    if (session?.access_token) await request('/auth/v1/logout', { method: 'POST' });
  } catch { /* 退出时忽略网络错误 */ }
  clearSession();
}

export async function changePassword(newPassword) {
  await ensureAuth();
  return request('/auth/v1/user', { method: 'PUT', body: { password: newPassword } });
}

// ---------- 用户资料 ----------
export async function getProfile(userId) {
  await ensureAuth();
  const rows = await request(`/rest/v1/profiles?select=*&id=eq.${encodeURIComponent(userId)}`);
  return rows[0] || null;
}

export async function listProfiles() {
  await ensureAuth();
  return request('/rest/v1/profiles?select=*&order=username.asc');
}

export async function updateProfile(id, patch) {
  await ensureAuth();
  const rows = await request(`/rest/v1/profiles?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH', body: patch, prefer: 'return=representation'
  });
  return rows[0] || null;
}

// ---------- 兑换记录 ----------
export async function listExchanges({ userId, from, to } = {}) {
  await ensureAuth();
  const params = ['select=*,profiles(username,display_name)', 'order=occurred_at.desc'];
  if (userId) params.push(`user_id=eq.${encodeURIComponent(userId)}`);
  if (from) params.push(`occurred_at=gte.${encodeURIComponent(from)}`);
  if (to) params.push(`occurred_at=lt.${encodeURIComponent(to)}`);
  return request('/rest/v1/exchanges?' + params.join('&'));
}

export async function createExchange({ amount, occurred_at, note }) {
  await ensureAuth();
  const rows = await request('/rest/v1/exchanges', {
    method: 'POST',
    body: { amount: Number(amount), occurred_at, note: note || '' },
    prefer: 'return=representation'
  });
  return rows[0] || null;
}

export async function updateExchange(id, patch) {
  await ensureAuth();
  const rows = await request(`/rest/v1/exchanges?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH', body: patch, prefer: 'return=representation'
  });
  return rows[0] || null;
}

export async function deleteExchange(id) {
  await ensureAuth();
  return request(`/rest/v1/exchanges?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
}

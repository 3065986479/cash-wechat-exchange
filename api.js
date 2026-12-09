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

// ============ 转账申请模块 ============
export function randomCode(len = 6) {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const arr = new Uint32Array(len);
  crypto.getRandomValues(arr);
  return Array.from(arr, n => chars[n % chars.length]).join('');
}

export function randomToken() {
  const arr = new Uint32Array(8);
  crypto.getRandomValues(arr);
  return Array.from(arr, n => n.toString(16).padStart(8, '0')).join('');
}

async function rpc(name, args = {}, auth = true) {
  if (auth) await ensureAuth();
  return request(`/rest/v1/rpc/${name}`, { method: 'POST', body: args, auth });
}

// ---------- 配置 ----------
export async function getConfig() {
  await ensureAuth();
  const rows = await request('/rest/v1/app_config?select=*&id=eq.true');
  return rows[0] || null;
}

export async function updateConfig(patch) {
  await ensureAuth();
  const rows = await request('/rest/v1/app_config?id=eq.true', {
    method: 'PATCH', body: { ...patch, updated_at: new Date().toISOString() }, prefer: 'return=representation'
  });
  return rows[0] || null;
}

export async function setSecret(key, value) {
  return rpc('set_secret', { p_key: key, p_value: value });
}

export async function updateAvatar(url) {
  return rpc('update_own_avatar', { p_url: url });
}

// ---------- 收款码 ----------
export async function listPaymentCodes() {
  await ensureAuth();
  return request(`/rest/v1/payment_codes?select=*&user_id=eq.${encodeURIComponent(currentUserId())}&order=created_at.desc`);
}

export async function createPaymentCode(name, url) {
  await ensureAuth();
  const rows = await request('/rest/v1/payment_codes', {
    method: 'POST', body: { name, url }, prefer: 'return=representation'
  });
  return rows[0] || null;
}

export async function deletePaymentCode(id) {
  await ensureAuth();
  return request(`/rest/v1/payment_codes?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function uploadFile(file, bucket, folder) {
  await ensureAuth();
  const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
  const path = `${folder}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}/${path}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': file.type || 'application/octet-stream',
      'x-upsert': 'true'
    },
    body: file
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`上传失败：${text || res.status}`);
  }
  return `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${path}`;
}

// ---------- 申请 ----------
export async function listRequests({ userId, from, to } = {}) {
  await ensureAuth();
  const params = ['select=*,profiles(username,display_name,avatar_url)', 'order=created_at.desc'];
  if (userId) params.push(`user_id=eq.${encodeURIComponent(userId)}`);
  if (from) params.push(`created_at=gte.${encodeURIComponent(from)}`);
  if (to) params.push(`created_at=lt.${encodeURIComponent(to)}`);
  return request('/rest/v1/requests?' + params.join('&'));
}

export async function createRequest(payload) {
  await ensureAuth();
  const rows = await request('/rest/v1/requests', {
    method: 'POST',
    body: {
      ...payload,
      short_code: randomCode(6),
      approval_token: randomToken(),
      token_expires_at: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString()
    },
    prefer: 'return=representation'
  });
  return rows[0] || null;
}

export async function getRequestByCode(code) {
  await ensureAuth();
  const rows = await request(`/rest/v1/requests?select=*,profiles(username,display_name,avatar_url)&short_code=eq.${encodeURIComponent(code)}`);
  return rows[0] || null;
}

export async function markRead(id) {
  await ensureAuth();
  return request(`/rest/v1/requests?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH', body: { read_at: new Date().toISOString() }, prefer: 'return=representation'
  });
}

export async function supplementCode(id, name, url, expected) {
  return rpc('supplement_payment_code', { p_id: id, p_name: name, p_url: url, p_expected: expected });
}

export async function approveByToken(token, action, reason = '', confirm = false) {
  return rpc('approve_request', { p_token: token, p_action: action, p_reason: reason, p_confirm: confirm }, false);
}

export async function markCompleted(id) {
  return rpc('mark_completed', { p_request_id: id });
}

// ---------- 管理员操作 ----------
export async function adjustMinAmount(userId) {
  return rpc('adjust_min_amount', { p_user_id: userId });
}

export async function adminCreateUser(username, password, displayName = '') {
  return request('/auth/v1/signup', {
    method: 'POST',
    body: { email: emailOf(username), password, data: { display_name: displayName || username } },
    auth: false
  });
}

export async function adminDeleteUser(id) {
  return rpc('admin_delete_user', { p_user_id: id });
}

export async function adminResetPassword(id, password) {
  return rpc('admin_reset_password', { p_user_id: id, p_password: password });
}

export async function logAction(action, target = '', detail = '') {
  try { await rpc('log_action', { p_action: action, p_target: target, p_detail: detail }); }
  catch { /* 审计失败不影响主流程 */ }
}

export async function getAuditLogs() {
  await ensureAuth();
  return request('/rest/v1/audit_logs?select=*&order=created_at.desc&limit=300');
}

// 快速审批链接：无需登录，凭一次性 token 访问
export async function getRequestByToken(token) {
  return rpc('get_request_by_token', { p_token: token }, false);
}

export async function markRequestRead(token) {
  return rpc('mark_request_read', { p_token: token }, false);
}


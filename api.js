// 前端 API 层：对接 Cloudflare Worker（D1 后端），函数名保持不变
import { API_BASE, STORAGE_KEY } from './config.js';

function loadSession() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    return s && s.access_token ? s : null;
  } catch { return null; }
}

let session = loadSession();

export function getSession() { return session; }
export function currentUserId() { return session?.user?.id || null; }

export function setSession(s) {
  session = s;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
}

export function clearSession() {
  session = null;
  localStorage.removeItem(STORAGE_KEY);
}

async function request(path, { method = 'GET', body, auth = true } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
  if (auth && session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
  let res;
  try {
    res = await fetch(API_BASE.replace(/\/$/, '') + path, {
      method,
      headers,
      body: body === undefined ? undefined : (body instanceof FormData ? body : JSON.stringify(body))
    });
  } catch {
    throw new Error('无法连接服务器，请检查网络或 config.js 的 API_BASE');
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new Error(data?.msg || data?.message || `请求失败（${res.status}）`);
  return data;
}

export async function ensureAuth() {
  if (!session) throw new Error('登录已失效，请重新登录');
  return true;
}

export async function login(username, password) {
  const data = await request('/api/auth/login', {
    method: 'POST', body: { username, password }, auth: false
  });
  setSession(data);
  return data;
}

export async function logout() {
  try { await request('/api/auth/logout', { method: 'POST' }); } catch { /* 忽略 */ }
  clearSession();
}

export async function changePassword(oldPassword, newPassword) {
  return request('/api/auth/password', { method: 'POST', body: { oldPassword, newPassword } });
}

export async function getProfile() {
  return request('/api/auth/me');
}

// 首页一次性取齐资料/配置/申请记录/收款码
export async function bootstrap() {
  return request('/api/bootstrap');
}

export async function listProfiles() {
  return request('/api/admin/profiles');
}

export async function updateProfile(id, patch) {
  return request('/api/admin/users/' + encodeURIComponent(id), { method: 'PATCH', body: patch });
}

// 旧的兑换记录接口保留空实现，避免历史代码报错
export async function listExchanges() { return []; }
export async function createExchange() { return null; }
export async function updateExchange() { return null; }
export async function deleteExchange() { return null; }

export async function getConfig() {
  return request('/api/config');
}

export async function updateConfig(patch) {
  return request('/api/config', { method: 'PATCH', body: patch });
}

export async function setSecret(key, value) {
  if (key !== 'pushplus_token') return;
  return request('/api/secrets/pushplus', { method: 'POST', body: { token: value } });
}

export async function updateAvatar(url) {
  return request('/api/me/avatar', { method: 'PATCH', body: { url } });
}

export async function listPaymentCodes() {
  return request('/api/codes');
}

export async function createPaymentCode(name, url) {
  return request('/api/codes', { method: 'POST', body: { name, url } });
}

export async function deletePaymentCode(id) {
  return request('/api/codes/' + encodeURIComponent(id), { method: 'DELETE' });
}

export async function uploadFile(file) {
  const form = new FormData();
  form.append('file', file);
  const res = await request('/api/upload', { method: 'POST', body: form });
  return res.url;
}

export async function listRequests({ userId, from, to } = {}) {
  let rows = await request('/api/requests');
  if (userId) rows = rows.filter(r => r.user_id === userId);
  if (from) rows = rows.filter(r => r.created_at >= from);
  if (to) rows = rows.filter(r => r.created_at < to);
  return rows;
}

export async function createRequest(payload) {
  return request('/api/requests', { method: 'POST', body: payload });
}

export async function getRequestByCode(code) {
  const rows = await request('/api/requests');
  return rows.find(r => r.short_code === code) || null;
}

export async function markRead(id) {
  return request('/api/requests/' + encodeURIComponent(id) + '/read', { method: 'PATCH' });
}

export async function supplementCode(id, name, url, expected) {
  return request('/api/requests/' + encodeURIComponent(id) + '/supplement', {
    method: 'POST', body: { name, url, expected }
  });
}

export async function approveByToken(token, action, reason = '', confirm = false) {
  return request('/api/public/decide', {
    method: 'POST', body: { token, action, reason, confirm }, auth: false
  });
}

export async function markCompleted(id) {
  return request('/api/requests/' + encodeURIComponent(id) + '/complete', { method: 'POST' });
}

export async function adjustMinAmount(userId, min) {
  const body = min === undefined || min === null || min === '' ? undefined : { min: Number(min) };
  return request('/api/admin/users/' + encodeURIComponent(userId) + '/adjust', { method: 'POST', body });
}

export async function adminCreateUser(username, password, displayName = '') {
  return request('/api/admin/users', { method: 'POST', body: { username, password, displayName } });
}

export async function adminDeleteUser(id) {
  return request('/api/admin/users/' + encodeURIComponent(id), { method: 'DELETE' });
}

export async function adminResetPassword(id, password) {
  return request('/api/admin/users/' + encodeURIComponent(id) + '/password', {
    method: 'POST', body: { password }
  });
}

export async function logAction(action, target = '', detail = '') {
  try { await request('/api/audit', { method: 'POST', body: { action, target, detail } }); }
  catch { /* 审计失败不影响主流程 */ }
}

export async function getAuditLogs() {
  return request('/api/audit');
}

export async function deleteAuditLog(id) {
  return request('/api/audit/' + encodeURIComponent(id), { method: 'DELETE' });
}

export async function clearAuditLogs() {
  return request('/api/audit', { method: 'DELETE' });
}

export async function getRequestByToken(token) {
  return request('/api/public/request?token=' + encodeURIComponent(token), { auth: false });
}

export async function markRequestRead(token) {
  return request('/api/public/read', { method: 'POST', body: { token }, auth: false });
}

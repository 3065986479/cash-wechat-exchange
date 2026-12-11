// /s/:short_code?t=<token> 快速审批页（由 GitHub Pages 的 404.html 承载）
import * as api from './api.js';
import { $, escapeHtml, money, fmtTime, toast, showModal } from './ui.js';

const params = new URLSearchParams(location.search);
const pathMatch = location.pathname.match(/\/s\/([^/?#]+)/);
const code = pathMatch ? decodeURIComponent(pathMatch[1]) : params.get('code') || '';
const token = params.get('t') || '';
let current = null;

function shell(title, body) {
  $('#quick-root').innerHTML = `<div class="login-card" style="max-width:520px;text-align:left">
    <div class="brand-mark small" style="margin-bottom:12px">¥</div>
    <h1 style="font-size:19px">${title}</h1><div style="margin-top:16px">${body}</div>
    <p class="hint">最终解释权归平台所有</p></div>`;
}

function renderError(msg) {
  shell('链接不可用', `<p class="form-error">${escapeHtml(msg)}</p>
    <p class="muted">审批链接有效期 7 天，且只能审批一次。如有需要请登录管理后台处理。</p>
    <a class="btn ghost block" style="display:block;text-align:center;text-decoration:none" href="/cash-wechat-exchange/">返回登录页</a>`);
}

function renderDone(r) {
  const text = { approved: '已批准', rejected: '已打回', completed: '已完成到账' }[r.status] || r.status;
  shell('该申请已处理', `<p>申请人：<b>${escapeHtml(r.user_name || '')}</b></p>
    <p>目标金额：<b>${money(r.amount)}</b> · 状态：<span class="tag ok">${text}</span></p>
    ${r.reject_reason ? `<p>打回原因：${escapeHtml(r.reject_reason)}</p>` : ''}
    <p class="muted">此链接已失效，重复操作不会产生任何结果。</p>
    <a class="btn ghost block" style="display:block;text-align:center;text-decoration:none" href="/cash-wechat-exchange/">返回登录页</a>`);
}

function renderRequest(r) {
  current = r;
  const rows = [
    ['申请人', escapeHtml(r.user_name || '')],
    ['目标金额', money(r.amount)],
    ['手续费', Number(r.fee) === 0 ? '<span class="tag ok">FREE</span>' : money(r.fee)],
    ['实际到账', money(r.actual_amount)],
    ['是否用 FOOD', r.use_food ? `<span class="tag">${escapeHtml(r.food_content)}</span>` : '否'],
    ['收款码', `${escapeHtml(r.payment_code_name)} <a href="${escapeHtml(r.payment_code_url)}" target="_blank">查看图片</a>`],
    ['期望到账', fmtTime(r.expected_time) + ' 前'],
    ['提交时间', fmtTime(r.created_at)],
    ['状态', '<span class="tag">待审批</span>'],
    ['加急/特批', r.urgent ? '<span class="tag warn">是，需二次确认</span>' : '否']
  ];
  shell('待审批申请', rows.map(([k, v]) => `<p style="margin:6px 0"><span class="muted">${k}：</span>${v}</p>`).join('') +
    `<div style="display:flex;gap:10px;margin-top:20px">
      <button class="btn primary" style="flex:1" id="q-approve">批准</button>
      <button class="btn danger" style="flex:1" id="q-reject">打回</button>
    </div>`);
  $('#q-approve').onclick = () => act('approved');
  $('#q-reject').onclick = () => act('rejected');
  api.markRequestRead(token).catch(() => {});
}

async function askReason() {
  return showModal({
    title: '打回申请',
    bodyHtml: '<label class="field"><span>打回原因（必填）</span><input id="q-reason" type="text" maxlength="100" placeholder="请说明原因"></label>',
    confirmText: '确认打回', danger: true,
    onConfirm: async modal => {
      const v = $('#q-reason', modal).value.trim();
      if (!v) throw new Error('请填写打回原因');
      return v;
    }
  });
}

async function askUrgentConfirm() {
  return showModal({
    title: '加急/特批二次确认',
    bodyHtml: '<p>该申请超过 500 元上限，属于加急/特批申请。确认要批准吗？</p>',
    confirmText: '确认特批',
    onConfirm: async () => true
  });
}

async function act(action) {
  if (!current) return;
  let reason = '';
  if (action === 'rejected') {
    reason = await askReason();
    if (!reason) return;
  }
  let confirm = false;
  if (current.urgent && action === 'approved') {
    confirm = await askUrgentConfirm();
    if (!confirm) return;
  }
  try {
    const res = await api.approveByToken(token, action, reason, confirm);
    if (!res.ok) {
      toast(res.msg, 'err');
      if (res.msg === '该申请已处理') renderDone(current);
      return;
    }
    toast(action === 'approved' ? '已批准' : '已打回', 'ok');
    renderDone({ ...current, status: res.status, reject_reason: reason });
  } catch (err) { toast(err.message, 'err'); }
}

async function load() {
  if (!code || !token) return renderError('链接缺少短码或 token');
  try {
    const r = await api.getRequestByToken(token);
    if (!r.ok) return renderError(r.msg);
    if (r.short_code && r.short_code !== code) return renderError('短码与 token 不匹配');
    if (r.status !== 'pending') return renderDone(r);
    renderRequest(r);
  } catch (err) { renderError(err.message); }
}

load();

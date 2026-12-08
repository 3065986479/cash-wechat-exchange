import * as api from './api.js';
import {
  $, $$, escapeHtml, money, fmtTime, localInputValue, currentMonth, monthBounds,
  toast, showModal, confirmBox
} from './ui.js';
import { renderAdmin } from './admin.js';

const state = {
  profile: null,
  view: 'dashboard',
  month: currentMonth(),
  records: [],
  adminTab: 'users'
};

let renderToken = 0;

function stats() {
  const limit = Number(state.profile?.monthly_limit) || 0;
  const countLimit = Number(state.profile?.monthly_count_limit) || 0;
  const used = state.records.reduce((sum, r) => sum + Number(r.amount || 0), 0);
  const usedCount = state.records.length;
  return {
    limit, countLimit, used, usedCount,
    remaining: limit > 0 ? limit - used : null,
    remainingCount: countLimit > 0 ? countLimit - usedCount : null
  };
}

function dashboardHtml() {
  const s = stats();
  const label = monthBounds(state.month).label;
  const rows = state.records.map(r => `
    <tr>
      <td>${fmtTime(r.occurred_at)}</td>
      <td class="amount">${money(r.amount)}</td>
      <td class="muted">${escapeHtml(r.note || '—')}</td>
      <td><div class="row-actions">
        <button class="btn ghost small" data-edit="${escapeHtml(r.id)}">编辑</button>
        <button class="btn danger small" data-del="${escapeHtml(r.id)}">删除</button>
      </div></td>
    </tr>`).join('');

  return `
    <div class="page-head">
      <div><h2>登记管理</h2><p>你好，${escapeHtml(state.profile.display_name || state.profile.username)}。每登记一笔，本月剩余额度与次数会自动扣减。</p></div>
    </div>
    <div class="cards">
      <div class="card"><div class="card-label">本月剩余额度</div>
        <div class="card-value ${s.remaining !== null && s.remaining <= 0 ? 'red' : 'blue'}">${s.remaining === null ? '未设置' : money(s.remaining)}</div>
        <div class="card-sub">${label} · 上限 ${s.limit > 0 ? money(s.limit) : '未设置'}</div></div>
      <div class="card"><div class="card-label">本月剩余次数</div>
        <div class="card-value ${s.remainingCount !== null && s.remainingCount <= 0 ? 'red' : 'green'}">${s.remainingCount === null ? '未设置' : s.remainingCount + ' 次'}</div>
        <div class="card-sub">上限 ${s.countLimit > 0 ? s.countLimit + ' 次' : '未设置'}</div></div>
      <div class="card"><div class="card-label">本月已登记</div>
        <div class="card-value">${s.usedCount} 笔</div><div class="card-sub">${label}</div></div>
      <div class="card"><div class="card-label">本月已用金额</div>
        <div class="card-value">${money(s.used)}</div><div class="card-sub">累计兑换金额</div></div>
    </div>
    <div class="grid-2">
      <section class="panel">
        <div class="panel-head"><h3>新增一笔兑换登记</h3></div>
        <div class="panel-body">
          <form id="add-form" class="grid-form">
            <label class="field"><span>时间</span><input id="f-time" type="datetime-local" value="${localInputValue()}" required></label>
            <label class="field"><span>单次金额（元）</span><input id="f-amount" type="number" step="0.01" min="0.01" placeholder="0.00" required></label>
            <label class="field full"><span>备注（选填）</span><input id="f-note" type="text" maxlength="100" placeholder="例如：现金 500 换微信零钱"></label>
            <div class="form-actions full"><button class="btn primary" type="submit">提交登记</button></div>
          </form>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h3>我的额度设置</h3></div>
        <div class="panel-body">
          <p style="margin:0 0 10px">以下额度由管理员设置，登记后自动扣减对应金额和次数。</p>
          <div style="display:flex;gap:30px;flex-wrap:wrap">
            <div><div class="card-label">本月额度</div><div style="font-size:18px;font-weight:600">${s.limit > 0 ? money(s.limit) : '未设置'}</div></div>
            <div><div class="card-label">本月次数</div><div style="font-size:18px;font-weight:600">${s.countLimit > 0 ? s.countLimit + ' 次' : '未设置'}</div></div>
          </div>
        </div>
      </section>
    </div>
    <section class="panel">
      <div class="panel-head">
        <h3>登记记录</h3>
        <div class="month-nav">
          <input type="month" id="month-picker" value="${escapeHtml(state.month)}" aria-label="选择月份">
          <span class="muted">${label}</span>
        </div>
      </div>
      <div class="table-wrap">${rows ? `<table>
        <thead><tr><th>时间</th><th>金额</th><th>备注</th><th>操作</th></tr></thead>
        <tbody>${rows}</tbody></table>` : '<div class="empty">本月还没有登记记录</div>'}</div>
    </section>`;
}

async function refreshRecords() {
  const token = ++renderToken;
  const container = $('#content');
  mountDashboard(container);
  try {
    const { from, to } = monthBounds(state.month);
    const rows = await api.listExchanges({ userId: api.currentUserId(), from, to });
    if (token !== renderToken || state.view !== 'dashboard') return;
    state.records = rows;
    if (state.view === 'dashboard') mountDashboard(container);
  } catch (err) {
    toast(err.message, 'err');
  }
}

function mountDashboard(container) {
  container.innerHTML = dashboardHtml();
  $('#month-picker', container).onchange = e => {
    state.month = e.target.value || currentMonth();
    refreshRecords();
  };
  $('#add-form', container).onsubmit = async e => {
    e.preventDefault();
    const amount = Number($('#f-amount', container).value);
    const time = $('#f-time', container).value;
    const note = $('#f-note', container).value.trim();
    if (!(amount > 0)) return toast('请输入有效的金额', 'err');
    if (!time) return toast('请选择时间', 'err');

    const s = stats();
    if (s.remaining !== null && amount > s.remaining) {
      const ok = await confirmBox('超出剩余额度', `本月剩余额度为 ${money(s.remaining)}，本次登记 ${money(amount)} 已超出，是否继续？`, { confirmText: '继续登记' });
      if (!ok) return;
    }
    if (s.remainingCount !== null && s.usedCount >= s.countLimit) {
      const ok = await confirmBox('超出剩余次数', `本月剩余次数为 0，本次登记将超出设定次数，是否继续？`, { confirmText: '继续登记' });
      if (!ok) return;
    }
    try {
      await api.createExchange({ amount, occurred_at: new Date(time).toISOString(), note });
      toast('登记成功', 'ok');
      refreshRecords();
    } catch (err) { toast(err.message, 'err'); }
  };

  $$('[data-del]', container).forEach(btn => btn.onclick = async () => {
    const id = btn.dataset.del;
    if (!await confirmBox('删除记录', '确定删除这笔登记吗？删除后本月额度会相应恢复。')) return;
    try { await api.deleteExchange(id); toast('已删除', 'ok'); refreshRecords(); }
    catch (err) { toast(err.message, 'err'); }
  });

  $$('[data-edit]', container).forEach(btn => btn.onclick = () => {
    const record = state.records.find(r => r.id === btn.dataset.edit);
    if (!record) return;
    showModal({
      title: '编辑登记记录',
      bodyHtml: `
        <label class="field"><span>时间</span><input id="e-time" type="datetime-local" value="${localInputValue(new Date(record.occurred_at))}" required></label>
        <label class="field"><span>金额（元）</span><input id="e-amount" type="number" step="0.01" min="0.01" value="${Number(record.amount)}" required></label>
        <label class="field"><span>备注</span><input id="e-note" type="text" maxlength="100" value="${escapeHtml(record.note || '')}"></label>`,
      onConfirm: async modal => {
        const amount = Number($('#e-amount', modal).value);
        const time = $('#e-time', modal).value;
        if (!(amount > 0) || !time) throw new Error('请填写有效的时间和金额');
        await api.updateExchange(record.id, { amount, occurred_at: new Date(time).toISOString(), note: $('#e-note', modal).value.trim() });
        toast('已保存', 'ok');
        refreshRecords();
      }
    });
  });
}

function settingsHtml() {
  const p = state.profile;
  return `
    <div class="page-head"><div><h2>账号设置</h2><p>修改登录密码后，下次登录请使用新密码。</p></div></div>
    <div class="grid-2">
      <section class="panel"><div class="panel-head"><h3>账号信息</h3></div><div class="panel-body">
        <p><span class="muted">用户名：</span>${escapeHtml(p.username)}</p>
        <p><span class="muted">显示名称：</span>${escapeHtml(p.display_name || '—')}</p>
        <p><span class="muted">角色：</span><span class="badge ${p.role === 'admin' ? 'admin' : ''}">${p.role === 'admin' ? '管理员' : '普通用户'}</span></p>
      </div></section>
      <section class="panel"><div class="panel-head"><h3>修改登录密码</h3></div><div class="panel-body">
        <form id="pwd-form">
          <label class="field"><span>当前密码</span><input id="p-old" type="password" autocomplete="current-password" required></label>
          <label class="field"><span>新密码（至少 6 位）</span><input id="p-new" type="password" autocomplete="new-password" minlength="6" required></label>
          <label class="field"><span>确认新密码</span><input id="p-confirm" type="password" autocomplete="new-password" minlength="6" required></label>
          <div class="form-actions"><button class="btn primary" type="submit">保存新密码</button></div>
        </form>
      </div></section>
    </div>`;
}

function mountSettings(container) {
  container.innerHTML = settingsHtml();
  $('#pwd-form', container).onsubmit = async e => {
    e.preventDefault();
    const oldPwd = $('#p-old', container).value;
    const newPwd = $('#p-new', container).value;
    if (newPwd !== $('#p-confirm', container).value) return toast('两次输入的新密码不一致', 'err');
    if (newPwd.length < 6) return toast('新密码至少 6 位', 'err');
    try {
      await api.login(state.profile.username, oldPwd); // 同时验证当前密码并刷新会话
      await api.changePassword(newPwd);
      toast('密码修改成功', 'ok');
      e.target.reset();
    } catch (err) { toast(err.message, 'err'); }
  };
}

function setView(view) {
  state.view = view;
  renderToken++;
  $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  render();
}

function render() {
  const container = $('#content');
  if (state.view === 'dashboard') refreshRecords();
  else if (state.view === 'settings') mountSettings(container);
  else if (state.view === 'admin') renderAdmin(container, state, api);
}

async function start() {
  if (!api.getSession()) return showLogin();
  try {
    state.profile = await api.getProfile(api.currentUserId());
    if (!state.profile) throw new Error('账号资料不存在，请检查数据库初始化是否完成');
    $('#login-view').classList.add('hidden');
    $('#main-view').classList.remove('hidden');
    $('#user-chip').innerHTML = `${escapeHtml(state.profile.display_name || state.profile.username)}
      <span class="badge ${state.profile.role === 'admin' ? 'admin' : ''}">${state.profile.role === 'admin' ? '管理员' : '用户'}</span>`;
    $('#nav-admin').classList.toggle('hidden', state.profile.role !== 'admin');
    render();
  } catch (err) {
    api.clearSession();
    showLogin();
    $('#login-error').textContent = err.message;
    $('#login-error').classList.remove('hidden');
  }
}

function showLogin() {
  $('#login-view').classList.remove('hidden');
  $('#main-view').classList.add('hidden');
}

$('#login-form').onsubmit = async e => {
  e.preventDefault();
  const btn = $('#login-btn');
  const errEl = $('#login-error');
  errEl.classList.add('hidden');
  btn.disabled = true;
  try {
    await api.login($('#login-username').value.trim(), $('#login-password').value);
    e.target.reset();
    await start();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.classList.remove('hidden');
  } finally { btn.disabled = false; }
};

$('#logout-btn').onclick = async () => {
  await api.logout();
  state.profile = null;
  state.records = [];
  showLogin();
};

$$('.nav-btn').forEach(btn => btn.onclick = () => setView(btn.dataset.view));

start();

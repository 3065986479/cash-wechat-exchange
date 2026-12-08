// 管理员后台：设置每个用户的本月额度/次数，查看全部登记记录
import { $, $$, escapeHtml, money, fmtTime, toast, showModal } from './ui.js';

let renderToken = 0;

function head(tab) {
  return `
    <div class="page-head"><div><h2>管理后台</h2><p>设置用户额度与次数，查看全部兑换登记记录。</p></div></div>
    <div class="tabs">
      <button class="tab ${tab === 'users' ? 'active' : ''}" data-tab="users">用户管理</button>
      <button class="tab ${tab === 'records' ? 'active' : ''}" data-tab="records">全部记录</button>
    </div>`;
}

function usersHtml(profiles) {
  const rows = profiles.map(p => `
    <tr>
      <td>${escapeHtml(p.username)}</td>
      <td>${escapeHtml(p.display_name || '—')}</td>
      <td><span class="badge ${p.role === 'admin' ? 'admin' : ''}">${p.role === 'admin' ? '管理员' : '用户'}</span></td>
      <td>${Number(p.monthly_limit) > 0 ? money(p.monthly_limit) : '<span class="muted">未设置</span>'}</td>
      <td>${Number(p.monthly_count_limit) > 0 ? p.monthly_count_limit + ' 次' : '<span class="muted">未设置</span>'}</td>
      <td><button class="btn ghost small" data-edit-user="${escapeHtml(p.id)}">设置</button></td>
    </tr>`).join('');
  return `
    <div class="panel">
      <div class="panel-head"><h3>用户列表（${profiles.length} 人）</h3></div>
      <div class="table-wrap">${rows ? `<table>
        <thead><tr><th>用户名</th><th>显示名称</th><th>角色</th><th>本月额度</th><th>本月次数</th><th>操作</th></tr></thead>
        <tbody>${rows}</tbody></table>` : '<div class="empty">暂无用户</div>'}</div>
    </div>
    <p class="muted" style="font-size:12px">新用户请先在 Supabase 控制台 → Authentication → Users 添加账号（邮箱格式：用户名@ln.local），刷新本页后即可在这里设置额度。</p>`;
}

function recordsHtml(records) {
  const rows = records.map(r => {
    const u = r.profiles || {};
    return `<tr>
      <td>${escapeHtml(u.display_name || u.username || '—')}</td>
      <td>${fmtTime(r.occurred_at)}</td>
      <td class="amount">${money(r.amount)}</td>
      <td class="muted">${escapeHtml(r.note || '—')}</td>
    </tr>`;
  }).join('');
  return `<div class="panel">
    <div class="panel-head"><h3>全部登记记录（${records.length} 笔）</h3></div>
    <div class="table-wrap">${rows ? `<table>
      <thead><tr><th>用户</th><th>时间</th><th>金额</th><th>备注</th></tr></thead>
      <tbody>${rows}</tbody></table>` : '<div class="empty">暂无登记记录</div>'}</div>
  </div>`;
}

export async function renderAdmin(container, state, api) {
  const id = ++renderToken;
  const tab = state.adminTab;
  container.innerHTML = head(tab) + '<div class="panel"><div class="empty">加载中…</div></div>';

  const bindTabs = () => $$('[data-tab]', container).forEach(btn => btn.onclick = () => {
    state.adminTab = btn.dataset.tab;
    renderAdmin(container, state, api);
  });
  bindTabs();

  try {
    if (tab === 'users') {
      const profiles = await api.listProfiles();
      if (id !== renderToken || state.view !== 'admin') return;
      container.innerHTML = head(tab) + usersHtml(profiles);
      bindTabs();
      $$('[data-edit-user]', container).forEach(btn => btn.onclick = () => {
        const p = profiles.find(x => x.id === btn.dataset.editUser);
        if (!p) return;
        showModal({
          title: `设置 · ${p.username}`,
          bodyHtml: `
            <label class="field"><span>显示名称</span><input id="u-name" type="text" maxlength="30" value="${escapeHtml(p.display_name || '')}"></label>
            <label class="field"><span>本月额度（元，0 表示不限制）</span><input id="u-limit" type="number" step="0.01" min="0" value="${Number(p.monthly_limit)}"></label>
            <label class="field"><span>本月次数（0 表示不限制）</span><input id="u-count" type="number" step="1" min="0" value="${Number(p.monthly_count_limit)}"></label>
            <label class="field"><span>角色</span><select id="u-role">
              <option value="user" ${p.role === 'user' ? 'selected' : ''}>普通用户</option>
              <option value="admin" ${p.role === 'admin' ? 'selected' : ''}>管理员</option>
            </select></label>`,
          onConfirm: async modal => {
            const patch = {
              display_name: $('#u-name', modal).value.trim(),
              monthly_limit: Number($('#u-limit', modal).value),
              monthly_count_limit: Number($('#u-count', modal).value),
              role: $('#u-role', modal).value
            };
            if (!Number.isFinite(patch.monthly_limit) || patch.monthly_limit < 0) throw new Error('额度无效');
            if (!Number.isInteger(patch.monthly_count_limit) || patch.monthly_count_limit < 0) throw new Error('次数无效');
            if (p.id === api.currentUserId() && patch.role !== 'admin') throw new Error('不能取消自己的管理员权限');
            await api.updateProfile(p.id, patch);
            toast('已保存', 'ok');
            renderAdmin(container, state, api);
          }
        });
      });
    } else {
      const records = await api.listExchanges();
      if (id !== renderToken || state.view !== 'admin') return;
      container.innerHTML = head(tab) + recordsHtml(records);
      bindTabs();
    }
  } catch (err) {
    toast(err.message, 'err');
  }
}

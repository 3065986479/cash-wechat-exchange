// 管理后台路由：账号 / 审批 / 配置 / 统计 / 日志
import { $, $$, escapeHtml, toast } from './ui.js';
import { renderUsers } from './admin-users.js';
import { renderRequests, renderStats } from './admin-requests.js';
import { renderConfig } from './admin-config.js';
import { renderLogs } from './admin-logs.js';

let renderToken = 0;

const TABS = [
  ['requests', '审批列表'],
  ['users', '账号管理'],
  ['config', '全局配置'],
  ['stats', '月度统计'],
  ['logs', '审计日志']
];

function head(tab) {
  return `<div class="page-head"><div><h2>管理后台</h2><p>审批转账申请、管理账号与配置、查看审计日志。</p></div></div>
    <div class="tabs">${TABS.map(([key, label]) =>
      `<button class="tab ${tab === key ? 'active' : ''}" data-tab="${key}">${label}</button>`).join('')}</div>`;
}

export async function renderAdmin(container, state, api) {
  const id = ++renderToken;
  const tab = state.adminTab;
  const refresh = () => renderAdmin(container, state, api);
  container.innerHTML = head(tab) + '<div class="panel"><div class="empty">加载中…</div></div>';
  const bindTabs = () => $$('[data-tab]', container).forEach(btn => btn.onclick = () => {
    state.adminTab = btn.dataset.tab;
    refresh();
  });
  bindTabs();

  const h = head(tab);
  try {
    if (id !== renderToken || state.view !== 'admin') return;
    bindTabs();
    if (tab === 'users') await renderUsers(container, state, api, refresh, h);
    else if (tab === 'config') await renderConfig(container, state, api, refresh, h);
    else if (tab === 'stats') await renderStats(container, state, api, refresh, h);
    else if (tab === 'logs') await renderLogs(container, state, api, refresh, h);
    else await renderRequests(container, state, api, refresh, h);
    bindTabs();
  } catch (err) {
    toast(err.message, 'err');
    if (id === renderToken && state.view === 'admin') container.innerHTML = h + `<div class="panel"><div class="empty">${escapeHtml(err.message)}</div></div>`;
  }
}

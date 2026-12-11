// 审批列表与月度统计
import { $, $$, escapeHtml, money, fmtTime, toast, showModal, downloadCsv } from './ui.js';

const STATUS = {
  pending: ['待审批', ''], approved: ['已批准', 'ok'], rejected: ['已打回', 'warn'], completed: ['已完成到账', 'ok']
};
function tag(s) { const [t, c] = STATUS[s] || [s, '']; return `<span class="tag ${c}">${t}</span>`; }
function bounds(ym) {
  const [y, m] = ym.split('-').map(Number);
  return { from: new Date(y, m - 1, 1).toISOString(), to: new Date(y, m, 1).toISOString() };
}

async function askReason() {
  return showModal({
    title: '打回申请', danger: true, confirmText: '确认打回',
    bodyHtml: '<label class="field"><span>打回原因（必填）</span><input id="rj-reason" type="text" maxlength="100" placeholder="请说明打回原因"></label>',
    onConfirm: async modal => {
      const v = $('#rj-reason', modal).value.trim();
      if (!v) throw new Error('打回原因必填');
      return v;
    }
  });
}

async function decide(api, r, action, refresh) {
  let reason = '';
  if (action === 'rejected') {
    reason = await askReason();
    if (!reason) return;
  }
  let confirm = false;
  if (r.urgent && action === 'approved') {
    confirm = await showModal({
      title: '加急/特批二次确认',
      bodyHtml: `<p>申请人 ${escapeHtml(r.user_name || r.profiles?.display_name || r.profiles?.username || '')}，金额 ${money(r.amount)} 超过 500 元上限。确认批准吗？</p>`,
      confirmText: '确认特批', onConfirm: async () => true
    });
    if (!confirm) return;
  }
  try {
    const res = await api.approveByToken(r.approval_token, action, reason, confirm);
    if (!res.ok) throw new Error(res.msg || '操作失败');
    toast(action === 'approved' ? '已批准' : '已打回', 'ok');
    refresh();
  } catch (err) { toast(err.message, 'err'); }
}

export async function renderRequests(container, state, api, refresh, h) {
  const rows = await api.listRequests();
  const filter = state.requestFilter || 'all';
  const shown = filter === 'all' ? rows : rows.filter(r => r.status === filter);
  container.innerHTML = h + `
    <section class="panel"><div class="panel-head"><h3>审批列表（${shown.length} 条）</h3>
      <select id="req-filter" style="border:1px solid var(--line);border-radius:8px;padding:6px">
        <option value="all" ${filter === 'all' ? 'selected' : ''}>全部</option>
        <option value="pending" ${filter === 'pending' ? 'selected' : ''}>待审批</option>
        <option value="approved" ${filter === 'approved' ? 'selected' : ''}>已批准</option>
        <option value="rejected" ${filter === 'rejected' ? 'selected' : ''}>已打回</option>
        <option value="completed" ${filter === 'completed' ? 'selected' : ''}>已完成到账</option>
      </select></div>
      <div class="table-wrap">${shown.length ? `<table>
        <thead><tr><th>申请人</th><th>目标金额</th><th>手续费</th><th>实际到账</th><th>FOOD</th><th>收款码</th><th>期望到账</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>${shown.map(r => `<tr>
          <td>${escapeHtml(r.profiles?.display_name || r.profiles?.username || '—')}</td>
          <td class="amount">${money(r.amount)}${r.urgent ? ' <span class="tag warn">特批</span>' : ''}</td>
          <td>${Number(r.fee) === 0 ? '<span class="tag ok">FREE</span>' : money(r.fee)}</td>
          <td class="amount">${money(r.actual_amount)}</td>
          <td class="muted">${r.use_food ? escapeHtml(r.food_content) : '—'}</td>
          <td>${escapeHtml(r.payment_code_name)} <a href="${escapeHtml(r.payment_code_url)}" target="_blank">查看</a></td>
          <td class="muted">${fmtTime(r.expected_time)}</td>
          <td>${tag(r.status)}</td>
          <td><div class="row-actions">
            ${r.status === 'pending' ? `<button class="btn primary small" data-ok="${escapeHtml(r.id)}">批准</button>
              <button class="btn danger small" data-no="${escapeHtml(r.id)}">打回</button>
              <button class="btn ghost small" data-link="${escapeHtml(r.id)}">复制链接</button>
              ${r.read_at ? '<span class="tag ok">已读</span>' : `<button class="btn ghost small" data-read="${escapeHtml(r.id)}">标记已读</button>`}` : ''}
            ${r.status === 'approved' ? `<button class="btn ghost small" data-done="${escapeHtml(r.id)}">标记到账</button>` : ''}
            ${r.reject_reason ? `<span class="muted" title="${escapeHtml(r.reject_reason)}">原因：${escapeHtml(r.reject_reason.slice(0, 8))}</span>` : ''}
          </div></td>
        </tr>`).join('')}</tbody></table>` : '<div class="empty">暂无申请</div>'}</div>
    </section>`;

  $('#req-filter', container).onchange = e => { state.requestFilter = e.target.value; refresh(); };
  const find = id => rows.find(r => r.id === id);
  $$('[data-ok]', container).forEach(b => b.onclick = () => decide(api, find(b.dataset.ok), 'approved', refresh));
  $$('[data-no]', container).forEach(b => b.onclick = () => decide(api, find(b.dataset.no), 'rejected', refresh));
  $$('[data-read]', container).forEach(b => b.onclick = async () => {
    try { await api.markRead(b.dataset.read); toast('已标记已读', 'ok'); refresh(); }
    catch (err) { toast(err.message, 'err'); }
  });
  $$('[data-done]', container).forEach(b => b.onclick = async () => {
    try {
      const res = await api.markCompleted(b.dataset.done);
      if (!res.ok) throw new Error(res.msg);
      toast('已标记到账，额度已上涨 50 元', 'ok');
      refresh();
    } catch (err) { toast(err.message, 'err'); }
  });
  $$('[data-link]', container).forEach(b => b.onclick = async () => {
    const r = find(b.dataset.link);
    const url = `${location.origin}${location.pathname.replace(/\/$/, '')}/s/${r.short_code}?t=${r.approval_token}`;
    try { await navigator.clipboard.writeText(url); toast('审批链接已复制（7 天内有效）', 'ok'); }
    catch { showModal({ title: '快速审批链接', bodyHtml: `<p style="word-break:break-all">${escapeHtml(url)}</p>`, confirmText: '关闭', onConfirm: async () => true }); }
  });
}

export async function renderStats(container, state, api, refresh, h) {
  const month = state.statMonth || new Date().toISOString().slice(0, 7);
  const { from, to } = bounds(month);
  const rows = await api.listRequests({ from, to });
  const profiles = await api.listProfiles();
  const map = {};
  rows.forEach(r => {
    if (r.status === 'rejected') return;
    const key = r.user_id;
    map[key] = map[key] || { count: 0, amount: 0, fee: 0, name: r.profiles?.display_name || r.profiles?.username || '' };
    map[key].count++;
    map[key].amount += Number(r.amount || 0);
    map[key].fee += Number(r.fee || 0);
  });
  const list = Object.entries(map).map(([id, v]) => ({ id, ...v }));
  container.innerHTML = h + `<section class="panel"><div class="panel-head"><h3>${month} 月度统计</h3>
    <div style="display:flex;gap:8px"><input type="month" id="stat-month" value="${month}" style="border:1px solid var(--line);border-radius:8px;padding:6px">
    <button class="btn ghost small" id="stat-csv">导出 CSV</button></div></div>
    <div class="table-wrap">${list.length ? `<table><thead><tr><th>用户</th><th>次数</th><th>目标总额</th><th>手续费合计</th></tr></thead>
      <tbody>${list.map(v => `<tr><td>${escapeHtml(v.name || profiles.find(p => p.id === v.id)?.username || '')}</td><td>${v.count}</td>
      <td class="amount">${money(v.amount)}</td><td>${money(v.fee)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">本月暂无数据</div>'}</div></section>`;
  $('#stat-month', container).onchange = e => { state.statMonth = e.target.value; refresh(); };
  $('#stat-csv', container).onclick = () => {
    downloadCsv(['用户', '次数', '目标总额', '手续费合计'], list.map(v => [v.name, v.count, v.amount, v.fee]), `月度统计_${month}.csv`);
  };
}

// 审计日志与按月 CSV 导出
import { $, $$, escapeHtml, fmtTime, money, toast, downloadCsv, confirmBox } from './ui.js';

function bounds(ym) {
  const [y, m] = ym.split('-').map(Number);
  return { from: new Date(y, m - 1, 1).toISOString(), to: new Date(y, m, 1).toISOString() };
}

export async function renderLogs(container, state, api, refresh, h) {
  const logs = await api.getAuditLogs();
  const month = state.logMonth || new Date().toISOString().slice(0, 7);
  container.innerHTML = h + `
    <section class="panel"><div class="panel-head" style="align-items:center"><h3>审计日志（最近 ${logs.length} 条）</h3><button class="btn danger small" id="log-clear">清空日志</button></div>
      <div class="table-wrap">${logs.length ? `<table><thead><tr><th>时间</th><th>操作人</th><th>动作</th><th>对象</th><th>详情</th><th>管理</th></tr></thead>
        <tbody>${logs.map(l => `<tr><td class="muted">${fmtTime(l.created_at)}</td><td>${escapeHtml(l.actor_name)}</td>
        <td><span class="tag">${escapeHtml(l.action)}</span></td><td class="muted">${escapeHtml(l.target || '—')}</td>
        <td class="muted">${escapeHtml(l.detail || '—')}</td>
        <td><button class="btn danger small" data-del-log="${l.id}">删除</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty">暂无日志</div>'}</div>
    </section>
    <section class="panel"><div class="panel-head"><h3>按月份导出对账 CSV</h3></div><div class="panel-body">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <input type="month" id="log-month" value="${month}" style="border:1px solid var(--line);border-radius:8px;padding:8px">
        <button class="btn primary" id="log-export">导出 ${month} CSV</button>
      </div>
      <p class="muted" style="font-size:12px;margin:10px 0 0">导出字段：申请人、目标金额、手续费、实际到账、状态、提交时间、FOOD 内容。</p>
    </div></section>`;

  $$('[data-del-log]', container).forEach(btn => btn.onclick = async () => {
    if (!await confirmBox('删除日志', '确定删除这条审计日志吗？')) return;
    try { await api.deleteAuditLog(btn.dataset.delLog); toast('日志已删除', 'ok'); refresh(); }
    catch (err) { toast(err.message, 'err'); }
  });
  $('#log-clear', container).onclick = async () => {
    if (!await confirmBox('清空日志', '确定清空全部审计日志吗？此操作不可撤销。')) return;
    try { await api.clearAuditLogs(); toast('日志已清空', 'ok'); refresh(); }
    catch (err) { toast(err.message, 'err'); }
  };

  $('#log-month', container).onchange = e => { state.logMonth = e.target.value; refresh(); };
  $('#log-export', container).onclick = async () => {
    try {
      const { from, to } = bounds(month);
      const rows = await api.listRequests({ from, to });
      const data = rows.map(r => [
        r.profiles?.display_name || r.profiles?.username || '',
        Number(r.amount || 0).toFixed(2),
        Number(r.fee || 0) === 0 ? 'FREE' : Number(r.fee).toFixed(2),
        Number(r.actual_amount || 0).toFixed(2),
        r.status,
        fmtTime(r.created_at),
        r.use_food ? r.food_content : ''
      ]);
      downloadCsv(['申请人', '目标金额', '手续费', '实际到账', '状态', '提交时间', 'FOOD 内容'], data, `对账_${month}.csv`);
      toast('CSV 已导出', 'ok');
    } catch (err) { toast(err.message, 'err'); }
  };
}

// 账号管理：创建/删除账号、重置密码、额度微调
import { $, $$, escapeHtml, money, fmtTime, toast, showModal, confirmBox } from './ui.js';

export async function renderUsers(container, state, api, refresh, h) {
  const profiles = await api.listProfiles();
  const { from, to } = (() => {
    const d = new Date();
    return { from: new Date(d.getFullYear(), d.getMonth(), 1).toISOString(), to: new Date(d.getFullYear(), d.getMonth() + 1, 1).toISOString() };
  })();
  const requests = await api.listRequests({ from, to });
  const used = {};
  requests.forEach(r => { used[r.user_id] = (used[r.user_id] || 0) + 1; });

  container.innerHTML = h + `
    <section class="panel"><div class="panel-head"><h3>新建账号（不开放注册）</h3></div><div class="panel-body">
      <form id="u-create" class="grid-form">
        <label class="field"><span>用户名（创建后不可修改）</span><input id="uc-name" type="text" required placeholder="例如 zhangsan"></label>
        <label class="field"><span>显示名称</span><input id="uc-display" type="text" placeholder="例如 张三"></label>
        <label class="field"><span>初始密码（至少 6 位）</span><input id="uc-pwd" type="password" minlength="6" required></label>
        <div class="form-actions full"><button class="btn primary" type="submit">创建账号</button></div>
      </form>
    </div></section>
    <section class="panel"><div class="panel-head"><h3>用户列表（${profiles.length} 人）</h3></div>
      <div class="table-wrap"><table>
        <thead><tr><th>用户</th><th>角色</th><th>最低起始额度</th><th>成功次数</th><th>本月申请</th><th>操作</th></tr></thead>
        <tbody>${profiles.map(p => `<tr>
          <td><div style="display:flex;align-items:center;gap:8px">
            ${p.avatar_url ? `<img src="${escapeHtml(p.avatar_url)}" style="width:28px;height:28px;border-radius:50%;object-fit:cover">` : ''}
            <div><b>${escapeHtml(p.display_name || p.username)}</b><br><span class="muted">${escapeHtml(p.username)}</span></div></div></td>
          <td><span class="badge ${p.role === 'admin' ? 'admin' : ''}">${p.role === 'admin' ? '管理员' : '用户'}</span></td>
          <td class="amount">${money(p.min_amount)}</td>
          <td>${Number(p.success_count) || 0}</td>
          <td>${used[p.id] || 0} 次</td>
          <td><div class="row-actions">
            <input type="number" min="0" max="500" step="1" id="min-${escapeHtml(p.id)}" value="${Number(p.min_amount)}" title="直接输入额度" style="width:76px;border:1px solid var(--line);border-radius:8px;padding:6px">
            <button class="btn ghost small" data-setmin="${escapeHtml(p.id)}">设为额度</button>
            <button class="btn ghost small" data-plus="${escapeHtml(p.id)}">额度 +2</button>
            <button class="btn ghost small" data-pwd="${escapeHtml(p.id)}">重置密码</button>
            <button class="btn ghost small" data-role="${escapeHtml(p.id)}">角色</button>
            <button class="btn danger small" data-del="${escapeHtml(p.id)}">删除</button>
          </div></td>
        </tr>`).join('')}</tbody></table></div>
    </section>
    <p class="muted" style="font-size:12px">最低起始额度每成功到账一次自动 +50 元（封顶 500）。可直接在输入框填写 0~500 的额度并点「设为额度」，也可用「额度 +2」微调；所有调整都会写入审计日志。</p>`;

  $('#u-create', container).onsubmit = async e => {
    e.preventDefault();
    const name = $('#uc-name', container).value.trim();
    const pwd = $('#uc-pwd', container).value;
    const display = $('#uc-display', container).value.trim();
    try {
      await api.adminCreateUser(name, pwd, display);
      toast('账号已创建', 'ok');
      refresh();
    } catch (err) { toast(err.message, 'err'); }
  };

  $$('[data-setmin]', container).forEach(btn => btn.onclick = async () => {
    const input = $('#min-' + btn.dataset.setmin, container);
    const val = input ? input.value.trim() : '';
    const n = Number(val);
    if (val === '' || !Number.isFinite(n) || n < 0 || n > 500) return toast('请输入 0~500 之间的额度', 'err');
    try {
      const v = await api.adjustMinAmount(btn.dataset.setmin, n);
      toast('最低起始额度已设为 ' + money(v.min_amount ?? v), 'ok');
      refresh();
    } catch (err) { toast(err.message, 'err'); }
  });

  $$('[data-plus]', container).forEach(btn => btn.onclick = async () => {
    try {
      const v = await api.adjustMinAmount(btn.dataset.plus);
      toast('最低起始额度已 +2，当前 ' + money(v.min_amount ?? v), 'ok');
      refresh();
    } catch (err) { toast(err.message, 'err'); }
  });

  $$('[data-pwd]', container).forEach(btn => btn.onclick = () => {
    showModal({
      title: '重置密码',
      bodyHtml: '<label class="field"><span>新密码（至少 6 位）</span><input id="rp-pwd" type="password" minlength="6" required></label>',
      onConfirm: async modal => {
        const pwd = $('#rp-pwd', modal).value;
        if (pwd.length < 6) throw new Error('密码至少 6 位');
        const res = await api.adminResetPassword(btn.dataset.pwd, pwd);
        if (!res.ok) throw new Error(res.msg || '重置失败');
        toast('密码已重置', 'ok');
      }
    });
  });

  $$('[data-role]', container).forEach(btn => btn.onclick = () => {
    const p = profiles.find(x => x.id === btn.dataset.role);
    if (!p) return;
    showModal({
      title: '设置角色',
      bodyHtml: `<label class="field"><span>${escapeHtml(p.username)}</span><select id="r-role">
        <option value="user" ${p.role === 'user' ? 'selected' : ''}>普通用户</option>
        <option value="admin" ${p.role === 'admin' ? 'selected' : ''}>管理员</option></select></label>`,
      onConfirm: async modal => {
        const role = $('#r-role', modal).value;
        if (p.id === api.currentUserId() && role !== 'admin') throw new Error('不能取消自己的管理员权限');
        await api.updateProfile(p.id, { role });
        toast('角色已更新', 'ok');
        refresh();
      }
    });
  });

  $$('[data-del]', container).forEach(btn => btn.onclick = async () => {
    const p = profiles.find(x => x.id === btn.dataset.del);
    if (!p) return;
    if (p.id === api.currentUserId()) return toast('不能删除自己', 'err');
    if (!await confirmBox('删除账号', `确定删除 ${p.username} 吗？该用户的数据也会一并删除。`)) return;
    try {
      const res = await api.adminDeleteUser(p.id);
      if (!res.ok) throw new Error(res.msg || '删除失败');
      toast('账号已删除', 'ok');
      refresh();
    } catch (err) { toast(err.message, 'err'); }
  });
}

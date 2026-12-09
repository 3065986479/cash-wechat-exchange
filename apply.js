// 转账申请：实时手续费、FOOD、次数限制、收款码、历史记录
import { $, $$, escapeHtml, money, fmtTime, toast, showModal } from './ui.js';

function bounds(ym) {
  const [y, m] = ym.split('-').map(Number);
  return { from: new Date(y, m - 1, 1).toISOString(), to: new Date(y, m, 1).toISOString() };
}

export function calcFee(amount, minAmount, rate) {
  if (amount >= minAmount) return { fee: 0, actual: amount, free: true };
  const fee = Math.round(amount * rate * 100) / 100;
  return { fee, actual: Math.round((amount - fee) * 100) / 100, free: false };
}

function statusTag(status) {
  const map = { pending: ['待审批', ''], approved: ['已批准', 'ok'], rejected: ['已打回', 'warn'], completed: ['已完成到账', 'ok'] };
  const [text, cls] = map[status] || [status, ''];
  return `<span class="tag ${cls}">${text}</span>`;
}

function expectedText(r) {
  const base = new Date(r.created_at);
  const start = r.supplemented_at ? new Date(r.supplemented_at) : base;
  const end = new Date(start.getTime() + 24 * 3600 * 1000);
  return `${fmtTime(end.toISOString())} 前（最长 3 个工作日）`;
}

export async function renderApply(container, state, api, reload) {
  const p = state.profile;
  const cfg = state.config || { max_single_amount: 500, fee_rate: 0.01 };
  const { from, to } = bounds(state.month);
  const monthRequests = state.requests.filter(r => r.created_at >= from && r.created_at < to && r.status !== 'rejected');
  const usedCount = monthRequests.length;
  const remaining = Math.max(0, 1 - usedCount);
  const pending = state.requests.find(r => r.status === 'pending');
  const minAmount = Number(p.min_amount) || 50;
  const maxSingle = Number(cfg.max_single_amount) || 500;
  const usedAmount = monthRequests.reduce((s, r) => s + Number(r.amount || 0), 0);

  container.innerHTML = `
    <div class="page-head">
      <div><h2>转账申请</h2><p>提交后进入审批流程，到账后最低起始额度自动上涨 50 元（封顶 500）。</p></div>
    </div>
    <div class="cards">
      <div class="card"><div class="card-label">剩余次数</div><div class="card-value blue">${remaining} 次</div><div class="card-sub">每月 1 次，每月 1 号自动重置</div></div>
      <div class="card"><div class="card-label">当前最低起始额度</div><div class="card-value green">${money(minAmount)}</div><div class="card-sub">已成功 ${Number(p.success_count) || 0} 次</div></div>
      <div class="card"><div class="card-label">最高单次申请额度</div><div class="card-value">${money(maxSingle)}</div><div class="card-sub">超出需走加急/特批</div></div>
      <div class="card"><div class="card-label">本月已申请</div><div class="card-value">${money(usedAmount)}</div><div class="card-sub">${usedCount} 笔 · ${state.month}</div></div>
    </div>
    <div class="grid-2">
      <section class="panel">
        <div class="panel-head"><h3>发起申请</h3></div>
        <div class="panel-body">
          ${pending ? `<div class="form-error">你有一笔待审批申请，处理完成前不能再次提交。${statusTag('pending')}</div>` : ''}
          <form id="apply-form" class="grid-form">
            <label class="field"><span>目标金额（必须是 10 的倍数）</span>
              <input id="a-amount" type="number" step="10" min="10" placeholder="例如 200" ${pending || remaining <= 0 ? 'disabled' : ''}></label>
            <label class="field"><span>加急/特批（超过 ${money(maxSingle)} 需勾选）</span>
              <span style="display:flex;align-items:center;gap:8px;height:42px"><input id="a-urgent" type="checkbox" ${pending || remaining <= 0 ? 'disabled' : ''}> 我申请加急/特批，接受人工确认</span></label>
            <div class="field full" id="food-box" style="display:none">
              <label class="field"><span style="display:flex;align-items:center;gap:8px"><input id="a-food" type="checkbox"> 用 FOOD 代替手续费</span></label>
              <div id="food-input" style="display:none"><input id="a-food-text" type="text" maxlength="100" placeholder="例如：带两箱奶 / 请一顿饭（必填）"></div>
            </div>
            <div class="panel full" style="box-shadow:none;background:#f8fafc;padding:12px 14px;margin:0">
              <div style="display:flex;justify-content:space-between"><span>手续费</span><b id="a-fee" style="color:var(--ok)">FREE</b></div>
              <div style="display:flex;justify-content:space-between"><span>实际到账金额</span><b id="a-actual" style="font-size:18px">¥0.00</b></div>
              <div style="display:flex;justify-content:space-between"><span>期望到账时间</span><span class="muted">提交后 24 小时内</span></div>
            </div>
            <label class="field full"><span>选择收款码</span>
              <select id="a-code" ${pending || remaining <= 0 ? 'disabled' : ''}>
                <option value="">请选择收款码</option>
                ${state.codes.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('')}
              </select></label>
            <div class="field full"><span>临时上传收款码（未保存的可上传后使用）</span>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <input id="a-code-name" type="text" placeholder="名称，例如 微信" style="flex:1;min-width:120px;border:1px solid var(--line);border-radius:9px;padding:10px 12px">
                <input id="a-code-file" type="file" accept="image/*">
              </div></div>
            <div class="form-actions full"><button class="btn primary" id="a-submit" type="submit" ${pending || remaining <= 0 ? 'disabled' : ''}>提交申请</button></div>
          </form>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h3>申请规则</h3></div>
        <div class="panel-body" style="font-size:13px;color:var(--muted)">
          <p>1. 目标金额必须是 10 的倍数，单次不超过 ${money(maxSingle)}；超出请勾选加急/特批，由管理员人工确认。</p>
          <p>2. 金额 ≥ 当前最低起始额度（${money(minAmount)}）免手续费，显示 FREE；低于则收取 1% 手续费。</p>
          <p>3. 可用 FOOD（具体物品/请客内容）代替手续费，必须填写内容。</p>
          <p>4. 已发送收款码后一般 24 小时内到账；若之后补充收款码造成延误，在 y 分钟 + 24 小时基础上顺延，最长 3 个工作日。</p>
          <p>5. 单月限 1 次，每月 1 号自动重置；已有待审批申请时不能重复提交。</p>
          <p><b>提交申请即视为同意以上全部条款，最终解释权归平台所有。</b></p>
        </div>
      </section>
    </div>
    <section class="panel">
      <div class="panel-head"><h3>我的申请历史</h3><span class="muted">${state.requests.length} 条</span></div>
      <div class="table-wrap">${state.requests.length ? `<table>
        <thead><tr><th>提交时间</th><th>目标金额</th><th>手续费</th><th>实际到账</th><th>FOOD</th><th>期望到账</th><th>状态</th><th>操作</th></tr></thead>
        <tbody>${state.requests.map(r => `<tr>
          <td>${fmtTime(r.created_at)}</td><td class="amount">${money(r.amount)}</td>
          <td>${Number(r.fee) === 0 ? '<span class="tag ok">FREE</span>' : money(r.fee)}</td>
          <td class="amount">${money(r.actual_amount)}</td>
          <td class="muted">${r.use_food ? escapeHtml(r.food_content || '是') : '—'}</td>
          <td class="muted">${expectedText(r)}</td><td>${statusTag(r.status)}</td>
          <td><div class="row-actions"><button class="btn ghost small" data-detail="${escapeHtml(r.id)}">详情</button>
          ${r.status === 'pending' ? `<button class="btn ghost small" data-code="${escapeHtml(r.id)}">补充收款码</button>` : ''}</div></td>
        </tr>`).join('')}</tbody></table>` : '<div class="empty">还没有申请记录</div>'}</div>
    </section>`;

  bindApply(container, state, api, reload, { minAmount, maxSingle, rate: Number(cfg.fee_rate) || 0.01 });
}

function bindApply(container, state, api, reload, ctx) {
  const amountEl = $('#a-amount', container);
  const foodBox = $('#food-box', container);
  const foodCheck = $('#a-food', container);
  const foodInput = $('#food-input', container);
  const updateFee = () => {
    const amount = Number(amountEl.value) || 0;
    const r = calcFee(amount, ctx.minAmount, ctx.rate);
    $('#a-fee', container).textContent = r.fee === 0 ? 'FREE' : money(r.fee);
    $('#a-fee', container).style.color = r.fee === 0 ? 'var(--ok)' : 'var(--warn)';
    $('#a-actual', container).textContent = money(r.actual);
    foodBox.style.display = r.free || amount <= 0 ? 'none' : 'block';
    if (r.free || amount <= 0) { foodCheck.checked = false; foodInput.style.display = 'none'; }
  };
  amountEl.oninput = updateFee;
  foodCheck.onchange = () => { foodInput.style.display = foodCheck.checked ? 'block' : 'none'; };
  updateFee();

  $('#apply-form', container).onsubmit = async e => {
    e.preventDefault();
    const amount = Number(amountEl.value);
    const urgent = $('#a-urgent', container).checked;
    const useFood = foodCheck.checked;
    const foodText = $('#a-food-text', container).value.trim();
    let codeId = $('#a-code', container).value;
    if (!(amount > 0) || Math.round(amount * 100) % 1000 !== 0) return toast('金额必须是 10 的倍数且大于 0', 'err');
    if (amount > ctx.maxSingle && !urgent) return toast(`单次金额超过 ${money(ctx.maxSingle)}，请勾选加急/特批`, 'err');
    if (useFood && !foodText) return toast('请填写用什么 FOOD 代替手续费', 'err');
    if (!codeId) return toast('请选择或上传一张收款码', 'err');

    const r = calcFee(amount, ctx.minAmount, ctx.rate);
    const code = state.codes.find(c => c.id === codeId);
    const btn = $('#a-submit', container);
    btn.disabled = true;
    try {
      await api.createRequest({
        amount,
        fee: r.fee,
        actual_amount: r.actual,
        use_food: useFood,
        food_content: useFood ? foodText : '',
        payment_code_name: code.name,
        payment_code_url: code.url,
        expected_time: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
        urgent
      });
      await api.logAction('提交转账申请', amount + '', `手续费 ${r.fee}，FOOD ${useFood ? foodText : '无'}`);
      toast('申请已提交，等待管理员审批', 'ok');
      await reload();
      renderApply(container, state, api, reload);
    } catch (err) { toast(err.message, 'err'); btn.disabled = false; }
  };

  $$('[data-detail]', container).forEach(btn => btn.onclick = () => {
    const r = state.requests.find(x => x.id === btn.dataset.detail);
    if (!r) return;
    showModal({
      title: '申请详情',
      bodyHtml: `<p>目标金额：${money(r.amount)}</p><p>手续费：${Number(r.fee) === 0 ? 'FREE' : money(r.fee)}</p>
        <p>实际到账：${money(r.actual_amount)}</p><p>FOOD：${r.use_food ? escapeHtml(r.food_content) : '无'}</p>
        <p>期望到账：${expectedText(r)}</p><p>状态：${statusTag(r.status)}</p>
        ${r.reject_reason ? `<p>打回原因：${escapeHtml(r.reject_reason)}</p>` : ''}
        <p>收款码：${escapeHtml(r.payment_code_name)} <a href="${escapeHtml(r.payment_code_url)}" target="_blank">查看</a></p>`,
      confirmText: '关闭', onConfirm: async () => true
    });
  });

  $$('[data-code]', container).forEach(btn => btn.onclick = () => {
    const r = state.requests.find(x => x.id === btn.dataset.code);
    if (!r) return;
    const code = state.codes[0];
    if (!code) return toast('请先上传一张收款码', 'err');
    const delay = Math.round((Date.now() - new Date(r.created_at).getTime()) / 60000);
    const expected = new Date(Date.now() + (delay + 24 * 60) * 60000).toISOString();
    showModal({
      title: '补充收款码',
      bodyHtml: `<p>已延迟 ${delay} 分钟，到账时间将顺延至 ${fmtTime(expected)}（最长 3 个工作日）。</p>
        <p>将使用你的第一张收款码：${escapeHtml(code.name)}</p>`,
      onConfirm: async () => {
        await api.supplementCode(r.id, code.name, code.url, expected);
        toast('已补充，到账时间已顺延', 'ok');
        await reload();
        renderApply(container, state, api, reload);
      }
    });
  });

  const fileEl = $('#a-code-file', container);
  fileEl.onchange = async () => {
    const file = fileEl.files[0];
    if (!file) return;
    const name = $('#a-code-name', container).value.trim() || file.name.replace(/\.[^.]+$/, '');
    try {
      const url = await api.uploadFile(file, 'payment-codes', api.currentUserId());
      await api.createPaymentCode(name, url);
      toast('收款码已上传', 'ok');
      await reload();
      renderApply(container, state, api, reload);
    } catch (err) { toast(err.message, 'err'); }
  };
}

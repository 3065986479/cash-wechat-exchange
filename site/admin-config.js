// 全局配置：最高单次额度、新用户起始额度、费率、PushPlus token
import { $, money, toast } from './ui.js';

export async function renderConfig(container, state, api, refresh, h) {
  const cfg = state.config || await api.getConfig();
  container.innerHTML = h + `
    <section class="panel"><div class="panel-head"><h3>转账规则配置</h3></div><div class="panel-body">
      <form id="cfg-form" class="grid-form">
        <label class="field"><span>最高单次申请额度（元）</span><input id="c-max" type="number" step="1" min="10" value="${Number(cfg.max_single_amount)}"></label>
        <label class="field"><span>新用户起始额度（元）</span><input id="c-start" type="number" step="1" min="10" value="${Number(cfg.new_user_min_amount)}"></label>
        <label class="field"><span>手续费率（%）</span><input id="c-rate" type="number" step="0.1" min="0" value="${Number(cfg.fee_rate) * 100}"></label>
        <label class="field"><span>最长到账工作日</span><input id="c-days" type="number" step="1" min="1" value="${Number(cfg.max_working_days)}"></label>
        <div class="form-actions full"><button class="btn primary" type="submit">保存配置</button></div>
      </form>
    </div></section>
    <section class="panel"><div class="panel-head"><h3>PushPlus 通知</h3></div><div class="panel-body">
      <p class="muted">申请提交、审批结果、到账提醒都通过 PushPlus 推送。token 只保存在数据库，前端不会明文显示；留空表示不修改。</p>
      <form id="push-form" class="grid-form">
        <label class="field full"><span>PushPlus token</span><input id="p-token" type="password" placeholder="已配置则留空"></label>
        <div class="form-actions full"><button class="btn primary" type="submit">保存 token</button></div>
      </form>
    </div></section>
    <p class="muted" style="font-size:12px">当前生效：最高单次 ${money(cfg.max_single_amount)}，新用户起始 ${money(cfg.new_user_min_amount)}，费率 ${(Number(cfg.fee_rate) * 100).toFixed(1)}%。最终解释权归平台所有。</p>`;

  $('#cfg-form', container).onsubmit = async e => {
    e.preventDefault();
    const patch = {
      max_single_amount: Number($('#c-max', container).value),
      new_user_min_amount: Number($('#c-start', container).value),
      fee_rate: Number($('#c-rate', container).value) / 100,
      max_working_days: Number($('#c-days', container).value)
    };
    if (!(patch.max_single_amount > 0) || !(patch.new_user_min_amount > 0) || patch.fee_rate < 0 || !(patch.max_working_days > 0)) {
      return toast('请填写有效的配置值', 'err');
    }
    try {
      await api.updateConfig(patch);
      await api.logAction('修改全局配置', 'app_config', JSON.stringify(patch));
      toast('配置已保存', 'ok');
      refresh();
    } catch (err) { toast(err.message, 'err'); }
  };

  $('#push-form', container).onsubmit = async e => {
    e.preventDefault();
    const token = $('#p-token', container).value.trim();
    if (!token) return toast('请输入 token', 'err');
    try {
      await api.setSecret('pushplus_token', token);
      await api.logAction('修改 PushPlus token', 'secrets', '已更新推送 token');
      toast('PushPlus token 已保存', 'ok');
      e.target.reset();
    } catch (err) { toast(err.message, 'err'); }
  };
}

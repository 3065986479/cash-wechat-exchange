// 通用界面小工具
export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

export function money(n) {
  return '¥' + Number(n || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d)) return '—';
  const p = v => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function localInputValue(date = new Date()) {
  const p = v => String(v).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`;
}

export function currentMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function monthBounds(ym) {
  const [y, m] = String(ym).split('-').map(Number);
  const from = new Date(y, m - 1, 1);
  const to = new Date(y, m, 1);
  return { from: from.toISOString(), to: to.toISOString(), label: `${y} 年 ${m} 月` };
}

let toastTimer = null;
export function toast(message, type = '') {
  const el = $('#toast');
  el.textContent = message;
  el.className = 'toast ' + type;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

// 返回 Promise：确认返回 true，取消返回 null
export function showModal({ title, bodyHtml, confirmText = '保存', danger = false, onConfirm }) {
  return new Promise(resolve => {
    const el = document.createElement('div');
    el.className = 'modal-backdrop';
    el.innerHTML = `
      <div class="modal">
        <div class="modal-head">${escapeHtml(title)}</div>
        <div class="modal-body">${bodyHtml}<div class="modal-error"></div></div>
        <div class="modal-foot">
          <button class="btn ghost modal-cancel" type="button">取消</button>
          <button class="btn ${danger ? 'danger' : 'primary'} modal-confirm" type="button">${escapeHtml(confirmText)}</button>
        </div>
      </div>`;
    $('#modal-root').appendChild(el);
    const close = value => { el.remove(); resolve(value); };
    el.addEventListener('click', e => { if (e.target === el) close(null); });
    $('.modal-cancel', el).onclick = () => close(null);
    $('.modal-confirm', el).onclick = async e => {
      const btn = e.currentTarget;
      btn.disabled = true;
      $('.modal-error', el).textContent = '';
      try {
        const result = await onConfirm(el);
        if (result !== false) close(result ?? true);
      } catch (err) {
        $('.modal-error', el).textContent = err.message || '操作失败';
      } finally {
        btn.disabled = false;
      }
    };
  });
}

export function confirmBox(title, message, { danger = true, confirmText = '确认' } = {}) {
  return showModal({
    title, confirmText, danger,
    bodyHtml: `<p style="margin:0 0 6px">${escapeHtml(message)}</p>`,
    onConfirm: async () => true
  });
}

export function downloadCsv(headers, rows, filename) {
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [headers.map(esc).join(','), ...rows.map(r => r.map(esc).join(','))].join('\r\n');
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

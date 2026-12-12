'use strict';
// 鼠标滚轮调整：数字框（线程数、同时下载数、限速）和下拉框（线程数）
// 鼠标停在上面就能用滚轮改，不用先点进去
(() => {
  const STEPS = { sLimit: 256 }; // 限速每格 256 KB/s
  document.addEventListener('wheel', (e) => {
    const el = e.target.closest && e.target.closest('input[type=number], select');
    if (!el || el.disabled || el.readOnly) return;
    e.preventDefault();
    const dir = e.deltaY < 0 ? 1 : -1;
    if (el.tagName === 'SELECT') {
      const i = Math.max(0, Math.min(el.options.length - 1, el.selectedIndex + dir));
      if (i !== el.selectedIndex) { el.selectedIndex = i; el.dispatchEvent(new Event('change', { bubbles: true })); }
      return;
    }
    const step = STEPS[el.id] || Number(el.step) || 1;
    const min = el.min !== '' ? Number(el.min) : -Infinity;
    const max = el.max !== '' ? Number(el.max) : Infinity;
    const cur = Number(el.value) || 0;
    const next = Math.max(min, Math.min(max, cur + dir * step));
    if (next !== cur || el.value === '') {
      el.value = String(next);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }, { passive: false });
})();

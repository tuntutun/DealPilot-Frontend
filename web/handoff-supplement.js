(function (root) {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  function validate(files, current = []) {
    const result = [...current];
    let bytes = result.reduce((sum, item) => sum + item.file.size, 0);
    for (const file of Array.from(files)) {
      if (result.length >= 7) throw new Error('补充截图最多 7 张');
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('补充截图支持 PNG、JPEG、WebP');
      if (!file.size || file.size > 8 * 1024 * 1024 || bytes + file.size > 16 * 1024 * 1024) throw new Error('每张不超过 8 MiB，合计不超过 16 MiB');
      bytes += file.size;
      result.push({file});
    }
    return result;
  }
  function render(items = [], {busy = false} = {}) {
    return `<div class="handoff-note"><label class="field-label" for="handoff-images">补充截图 <span class="optional">可选，最多 7 张</span></label>
      <input id="handoff-images" type="file" accept="image/png,image/jpeg,image/webp" multiple${busy ? ' disabled' : ''}>
      ${items.map((item, index) => `<p class="small">${esc(item.file.name)} <button type="button" class="button secondary" data-remove-supplement="${index}"${busy ? ' disabled' : ''}>移除</button></p>`).join('')}
      <p class="small muted">补充文字或截图后，会先结合手机当前页面重新分析下一步。每一步失败最多重试 2 次；补充不会清零次数。</p></div>`;
  }
  const api = {validate, render};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HandoffSupplement = api;
})(typeof globalThis === 'object' ? globalThis : this);

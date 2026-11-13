(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ProductProposal = factory();
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const list = value => Array.isArray(value) ? value : [];
  function sourceLink(source) {
    try {
      const url = new URL(source.url);
      if (url.protocol !== 'https:' || url.username || url.password) return '';
      return `<a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${esc(source.title || url.hostname)}</a>`;
    } catch (_) { return ''; }
  }
  function render(request, {busy = false, note = '', query = ''} = {}) {
    const options = list(request.options).slice(0, 3);
    return `<div class="handoff-header"><div><h2>${esc(request.title || '你想买的是哪一种？')}</h2><p>${esc(request.instructions)}</p></div></div>
      <div class="candidate-list product-goal-list">${options.map((option, index) => `<article class="candidate-card">
        <span class="candidate-rank">${index + 1}</span><div class="candidate-body">
        <h3 class="candidate-title">${esc(option.name || option.title)}</h3>
        <p class="candidate-attributes">${list(option.attributes).map(a => `${esc(a.key)}：${esc(a.value)}`).join(' · ') || '具体规格待商品页面核实'}</p>
        <p class="candidate-shop">${esc(option.category)} · 整理日期：${esc(option.checked_as_of)}</p>
        <p class="candidate-reason">${esc(option.reason)}</p>
        ${list(option.unknowns).length ? `<p class="candidate-reason">待核实：${list(option.unknowns).map(esc).join('；')}</p>` : ''}
        <p class="product-goal-sources">${list(option.sources).length ? '检索来源：' + list(option.sources).map(sourceLink).filter(Boolean).join(' · ') : '需求理解建议'}</p>
        </div><button class="button secondary" data-choose-product-goal="${esc(option.id)}"${busy ? ' disabled' : ''}>选这个目标并搜索</button></article>`).join('')}</div>
      <div class="handoff-note"><label class="field-label" for="direct-search-query">或直接搜索关键词</label>
      <input id="direct-search-query" type="text" maxlength="512" value="${esc(query)}" placeholder="输入你想搜索的商品关键词">
      <button class="button primary" id="direct-search-task"${busy ? ' disabled' : ''}>都不符合，直接搜索</button></div>
      <details><summary>修改需求，让模型重新理解</summary>
      <div class="handoff-note"><label class="field-label" for="handoff-note">修改需求 <span class="optional">可选</span></label>
      <textarea id="handoff-note" rows="2" maxlength="10000" placeholder="需要改目标时写在这里，再点重新检索">${esc(note)}</textarea></div>
      <div class="handoff-actions"><span class="small">选定目标后，搜索购物 App 中的真实商品。</span>
      <button class="button secondary" id="continue-task"${busy ? ' disabled' : ''}>按补充重新检索</button></div></details>`;
  }
  function selectionPayload(request, id, note = '') {
    if (request.type !== 'choose_product_goal' || !request.research_id || !list(request.options).some(o => o.id === id)) throw new Error('请选择当前展示的商品目标');
    return {action: 'choose', research_id: request.research_id, product_option_id: id, note};
  }
  function directSearchPayload(query, note = '') {
    query = String(query || '').trim();
    if (!query || query.length > 512) throw new Error('请输入1至512字的搜索关键词');
    return {action: 'direct_search', search_query: query, note};
  }
  return {render, selectionPayload, directSearchPayload};
});

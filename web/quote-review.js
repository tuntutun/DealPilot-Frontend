(function (root) {
  'use strict';

  const strings = value => Array.isArray(value) ? [...new Set(value.filter(item => typeof item === 'string' && item.trim()))] : [];
  const escape = value => String(value == null ? '' : value).replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));
  const headlines = {CONFLICT: '当前报价存在待核对的冲突。', INSUFFICIENT: '当前报价证据不足，需补充信息后重新复核。', UNCONFIRMED: '当前报价尚未通过复核，需确认以下信息。'};
  const nextStep = '请在手机上展示待核实信息，并在补充说明中写明确认结果或本次商品要求，再继续重新截图复核。当前草稿不会用于平台切换或最终报价。';

  function forTask(task) {
    const request = task.manual_request, context = task.context || {}, runtime = context.runtime || {};
    if (!request || request.type !== 'platform_verification' || runtime.stage !== 'cart' || runtime.cart_step !== 'quote_review') return null;
    if (request.review_feedback && typeof request.review_feedback === 'object') return request.review_feedback;
    const side = String(runtime.side || task.side || '').toLowerCase();
    const draft = context[side + '_cart_quote_draft'];
    if (!draft || !draft.review) return null;
    if (draft.review_feedback) return draft.review_feedback;
    // Older waiting tasks still have the raw draft, even though their stored
    // instructions use the old generic conflict message.
    const review = draft.review, evidence = review.data || {}, cart = draft.cart || {};
    const conflicts = strings(review.conflicts), missing = strings(review.missing_fields);
    const issues = strings(evidence.issues), confirmed = [];
    const category = conflicts.length || evidence.verdict === 'CONFLICT' ? 'CONFLICT' : evidence.verdict === 'INSUFFICIENT' ? 'INSUFFICIENT' : 'UNCONFIRMED';
    if (cart.target_found && evidence.target_identity_supported) confirmed.push('目标商品身份已确认');
    if (cart.selected_target_only && cart.selected_count === 1 && evidence.selected_target_only) confirmed.push('仅勾选目标商品');
    if (Number.isInteger(cart.quantity) && cart.quantity > 0 && evidence.quantity_supported) confirmed.push(`数量 ${cart.quantity} 件`);
    if (Number.isInteger(cart.total_minor) && cart.total_minor >= 0 && evidence.total_supported) confirmed.push(`购物车合计 ¥${(cart.total_minor / 100).toLocaleString('zh-CN', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`);
    if (!issues.length && !missing.length && !conflicts.length) {
      for (const [key, label] of [['target_identity_supported', '目标商品身份尚未证实'], ['configuration_supported', '完整配置尚未核实'], ['quantity_supported', '数量尚未获得证据支持'], ['total_supported', '购物车合计尚未获得证据支持'], ['selected_target_only', '仅勾选目标商品尚未证实']]) {
        if (!evidence[key]) issues.push(label);
      }
      if (!Number.isInteger(cart.total_minor) || cart.total_minor < 0) issues.push('购物车合计尚未读到有效金额');
      if (!issues.length) issues.push('复核未通过，暂未返回具体原因，请继续重新复核。');
    }
    return {category, headline: headlines[category], summary: review.summary || '', confirmed_facts: confirmed,
      issues, missing_fields: missing, conflicts, next_step: nextStep};
  }

  function render(feedback) {
    if (!feedback) return '';
    const groups = [['confirmed_facts', '已确认', 'confirmed'], ['issues', '复核说明', ''], ['missing_fields', '待补证据', ''], ['conflicts', '冲突详情', 'conflict']];
    const sections = groups.map(([key, title, tone]) => {
      const values = strings(feedback[key]);
      return values.length ? `<div class="cart-review-group ${tone}"><h3>${title}</h3><ul>${values.map(value => `<li>${escape(value)}</li>`).join('')}</ul></div>` : '';
    }).join('');
    const labels = {CONFLICT: '存在冲突', INSUFFICIENT: '证据不足', UNCONFIRMED: '待复核'};
    return `<section class="cart-review" aria-label="购物车报价复核详情"><span class="badge orange">${labels[feedback.category] || labels.UNCONFIRMED}</span>${feedback.summary ? `<p class="cart-review-summary">${escape(feedback.summary)}</p>` : ''}<div class="cart-review-groups">${sections}</div><p class="cart-review-next"><strong>下一步：</strong>${escape(feedback.next_step || nextStep)}</p></section>`;
  }

  const api = {forTask, render};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CartQuoteReview = api;
})(typeof globalThis === 'object' ? globalThis : this);

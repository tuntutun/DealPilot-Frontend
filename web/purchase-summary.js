(function (root) {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const list = value => Array.isArray(value) ? value : [];
  function render(purchase) {
    if (!purchase?.baseline) return '';
    const base = purchase.baseline;
    const verified = base.status === 'verified' && Number.isInteger(base.amount_minor) && base.amount_minor >= 0 && base.evidence_ref;
    const basket = base.price_basis === 'user_selected_cart_total';
    const facts = [basket && Number.isInteger(base.selected_count) ? `平台显示已选 ${base.selected_count} 件` : '', base.configuration, base.quantity ? `数量 ${base.quantity}` : '', base.shop].filter(Boolean);
    const time = base.observed_at && Number.isFinite(Date.parse(base.observed_at)) ? new Date(base.observed_at).toLocaleString('zh-CN') : '';
    const gaps = list(purchase.missing_information);
    const blocking = [...new Set(gaps.filter(g => g.blocks_cart_quote).map(g => g.field))];
    const yuan = value => Number.isInteger(value) ? '¥' + (value / 100).toFixed(2) : '';
    const promo = purchase.cart_promotions || {};
    const promoStatus = {threshold_met: ['已满足', 'teal'], threshold_not_met: ['未满足', 'orange'], listed: ['页面可见', '']};
    const promoRows = list(promo.items).map(item => {
      const [state, tone] = promoStatus[item.status] || ['待核', 'orange'];
      const threshold = Number.isInteger(item.threshold_minor) ? '满 ' + yuan(item.threshold_minor) : Number.isInteger(item.threshold_items) ? `满 ${item.threshold_items} 件` : '';
      const rule = threshold && Number.isInteger(item.reduction_minor) ? `${item.every ? '每' : ''}${threshold} 减 ${yuan(item.reduction_minor)}` : '';
      const gap = Number.isInteger(item.gap_minor) ? '还差 ' + yuan(item.gap_minor) : Number.isInteger(item.gap_items) ? `还差 ${item.gap_items} 件` : '';
      const detail = [rule, Number.isInteger(item.applied_minor) ? '已减 ' + yuan(item.applied_minor) : '',
        gap && Number.isInteger(item.gap_saving_minor) ? `${gap} 可减 ${yuan(item.gap_saving_minor)}` : gap].filter(Boolean);
      return `<li><strong>${escape(item.text)}</strong><span class="badge ${tone}">${state}</span>${detail.length ? '<br><span class="muted">' + escape(detail.join(' · ')) + '</span>' : ''}</li>`;
    }).join('');
    const promoTotal = Number.isInteger(promo.discount_total_minor) ? `<p>购物车底部显示共优惠 ${yuan(promo.discount_total_minor)}，已包含在上方合计中。</p>` : '';
    const promotions = promoRows || promoTotal ? `<div class="purchase-promotions"><h4>购物车满减</h4>${promoRows ? '<ul>' + promoRows + '</ul>' : ''}${promoTotal}<p class="muted">已满足的满减由平台计入合计，不重复扣减；未满足的满减不计入省钱金额。</p></div>` : '';
    const opportunities = list(purchase.opportunities).map(item => `<article class="purchase-opportunity"><strong>${escape(item.label)}</strong><span class="badge orange">条件待核实</span><p>${escape(item.condition)}</p><p class="muted">还需确认：${escape(list(item.missing).join('、'))}。暂不计入省钱金额。</p></article>`).join('');
    return `<section class="purchase-summary" aria-label="本次购买方案"><div class="purchase-baseline"><span>${escape(base.label)}</span><span class="badge ${verified ? 'teal' : 'orange'}">${verified ? (basket ? '已核实待结算合计' : '已核实购物车价') : '核价未完成'}</span><div class="purchase-amount">${verified ? '¥' + (base.amount_minor / 100).toFixed(2) : '等待核价'}</div>${base.product ? `<strong>${escape(base.product)}</strong>` : ''}<p>${escape(facts.join(' · '))}</p><p class="muted">${verified ? (basket ? '合计对应你在购物车勾选的整组商品，优惠不重复扣减。' + (base.observing ? '正在观测购物车变化。' : '') : '当前只勾选本次商品。优惠不再重复扣减；结算费用以平台后续页面为准。') : blocking.length ? '正在核对：' + escape(blocking.join('、')) + '。已完成的加购记录会保留。' : '已保存的优惠与选择证据可在下方查看。'}${time ? '<br>核价时间：' + escape(time) : ''}</p></div>${basket ? '<div class="purchase-items"><h4>已读取的勾选商品</h4>' + list(base.items).map(item => '<p><strong>' + escape(item.title) + '</strong><br>' + escape([item.spec, item.quantity ? '数量 ' + item.quantity : '', item.shop].filter(Boolean).join(' · ')) + '</p>').join('') + (!base.item_details_complete ? '<p class="muted">部分商品明细尚未读全；上方金额为平台底部显示的整组待结算合计，不代表单品价格。</p>' : '') + '</div>' : ''}${promotions}${opportunities ? '<h4>还可核实的优惠机会</h4>' + opportunities : ''}${list(purchase.benefits).length ? '<p class="purchase-benefits">积分、赠品或后返奖励单独记录，不抵扣本次现金支出。</p>' : ''}${gaps.some(g => !g.blocks_cart_quote) ? '<p class="muted">部分优惠条款待补读，不影响已核实的购物车价格。</p>' : ''}</section>`;
  }
  const api = {render};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PurchaseSummary = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

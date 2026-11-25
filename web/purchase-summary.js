(function (root) {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const list = value => Array.isArray(value) ? value : [];
  const text = value => typeof value === 'string' ? value.trim() : '';
  const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  function benefits(purchase) {
    const rows = [], seen = new Set();
    for (const [value, declared] of [...list(purchase?.benefits).map(row => [row, true]), ...list(purchase?.offer_ledger).map(row => [row, false])]) {
      const row = object(value), reward = object(row.reward);
      const source = text(row.source_text) || text(row.text), label = text(row.label);
      const semantics = [source, label, text(row.condition)].join(' ');
      const type = text(row.benefit_type);
      const points = type === 'points' || ['POINTS', 'COINS'].includes(row.kind) || /积分|京豆|淘金币/.test(semantics);
      if (!declared && !points && !(type && type !== 'cash_discount') && !/返现|返利|返红包|返.{0,8}券|赠品|赠送|息费|贴息/.test(semantics)) continue;
      const refs = [...new Set([...list(reward.evidence_refs), ...list(row.evidence_refs), row.evidence_ref].map(text).filter(Boolean))];
      const key = text(row.fact_id) || [source || label, refs.slice().sort().join(',')].join('|');
      if (seen.has(key) || !source && !label && !text(reward.unit)) continue;
      seen.add(key);
      const quantity = Number.isSafeInteger(reward.quantity) && reward.quantity >= 0 ? reward.quantity : null;
      const unit = text(reward.unit);
      const basis = ['up_to', 'estimated', 'stated'].includes(reward.quantity_basis) ? reward.quantity_basis : 'unknown';
      const credited = reward.status === 'credited' && row.verification === 'image_verified' && refs.length > 0 && !['up_to', 'estimated'].includes(basis);
      const conditional = reward.status === 'conditional';
      const state = credited ? '已到账' : conditional ? '满足条件后获得' : '到账情况待核实';
      const prefix = basis === 'up_to' ? '最高 ' : basis === 'estimated' ? '预计 ' : '';
      const amount = quantity !== null && unit ? prefix + quantity.toLocaleString('zh-CN') + ' ' + unit : '';
      const title = label || (points ? '积分与京豆奖励' : type === 'financing_benefit' ? '分期息费权益' : '其他权益');
      rows.push({title, source, type, points, amount, quantity, unit, state, credited,
        condition: text(reward.condition) || text(row.condition), expiry: text(reward.expiry_text), redemption: text(reward.redemption_text), evidenceRefs: refs});
    }
    return rows.sort((a, b) => Number(b.points) - Number(a.points));
  }
  function renderBenefits(purchase, {compact = false} = {}) {
    const rows = benefits(purchase);
    if (!rows.length) return '';
    const shown = compact ? rows.slice(0, 2) : rows;
    return `<section class="purchase-benefits ${compact ? 'benefits-preview' : 'benefits-detail'}" aria-label="积分与其他权益"><div class="benefits-heading"><h4>积分与其他权益</h4><span>${rows.length} 项已记录</span></div>${shown.map(row => `<article class="benefit-item"><div class="benefit-top"><strong>${escape(row.amount || row.title)}</strong><span class="badge ${row.credited ? 'teal' : 'orange'}">${row.state}</span></div>${row.amount ? `<p class="benefit-label">${escape(row.title)}</p>` : ''}<p class="benefit-condition">${escape(row.condition || row.source || '获得条件尚未读到')}</p>${compact ? '' : `<dl class="benefit-rules">${!row.amount ? '<div><dt>数量</dt><dd>尚未读到可确认的数量与单位</dd></div>' : ''}<div><dt>有效期</dt><dd>${escape(row.expiry || '尚未读到')}</dd></div><div><dt>使用 / 抵扣规则</dt><dd>${escape(row.redemption || '尚未读到')}</dd></div></dl><details class="benefit-source"><summary>来源原文与证据</summary><p>${escape(row.source || '来源原文尚未记录')}</p><p class="benefit-refs">${row.evidenceRefs.length ? '截图引用：' + row.evidenceRefs.map(escape).join('、') : '来源截图引用尚未记录'}</p></details>`}</article>`).join('')}${compact && rows.length > shown.length ? `<p class="benefits-more">另有 ${rows.length - shown.length} 项权益，可在购买依据中查看。</p>` : ''}<p class="benefits-note">单独记录，不抵扣本次现金支出。${rows.some(row => !row.credited) ? '返还数量与到账情况以平台实际记录为准。' : ''}</p></section>`;
  }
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
    return `<section class="purchase-summary" aria-label="本次购买方案"><div class="purchase-baseline"><span>${escape(base.label)}</span><span class="badge ${verified ? 'teal' : 'orange'}">${verified ? (basket ? '已核实待结算合计' : '已核实购物车价') : '核价未完成'}</span><div class="purchase-amount">${verified ? '¥' + (base.amount_minor / 100).toFixed(2) : '等待核价'}</div>${base.product ? `<strong>${escape(base.product)}</strong>` : ''}<p>${escape(facts.join(' · '))}</p><p class="muted">${verified ? (basket ? '合计对应你在购物车勾选的整组商品，优惠不重复扣减。' + (base.observing ? '正在观测购物车变化。' : '') : '当前只勾选本次商品。优惠不再重复扣减；结算费用以平台后续页面为准。') : blocking.length ? '正在核对：' + escape(blocking.join('、')) + '。已完成的加购记录会保留。' : '已保存的优惠与选择证据可在下方查看。'}${time ? '<br>核价时间：' + escape(time) : ''}</p></div>${renderBenefits(purchase)}${basket ? '<div class="purchase-items"><h4>已读取的勾选商品</h4>' + list(base.items).map(item => '<p><strong>' + escape(item.title) + '</strong><br>' + escape([item.spec, item.quantity ? '数量 ' + item.quantity : '', item.shop].filter(Boolean).join(' · ')) + '</p>').join('') + (!base.item_details_complete ? '<p class="muted">部分商品明细尚未读全；上方金额为平台底部显示的整组待结算合计，不代表单品价格。</p>' : '') + '</div>' : ''}${promotions}${opportunities ? '<h4>还可核实的优惠机会</h4>' + opportunities : ''}${gaps.some(g => !g.blocks_cart_quote) ? '<p class="muted">部分优惠条款待补读，不影响已核实的购物车价格。</p>' : ''}</section>`;
  }
  const api = {render, benefits, renderBenefits};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PurchaseSummary = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

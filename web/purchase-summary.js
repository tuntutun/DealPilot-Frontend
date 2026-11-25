(function (root) {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const list = value => Array.isArray(value) ? value : [];
  const text = value => typeof value === 'string' ? value.trim() : '';
  const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const canonical = value => text(value).normalize('NFKC').replace(/[\s；;，,。.:：、|>＞]/g, '').toLowerCase();
  const refsFor = row => [...new Set([...list(row.reward?.evidence_refs), ...list(row.evidence_refs), row.evidence_ref, ...list(row.evidence_regions).map(r => r?.ref), ...list(row.source_variants).flatMap(r => [...list(r?.evidence_refs), r?.evidence_ref])].map(text).filter(Boolean))];
  function benefits(purchase) {
    const rows = [], seen = new Set();
    for (const [value, declared] of [...list(purchase?.benefits).map(row => [row, true]), ...list(purchase?.offer_ledger).map(row => [row, false])]) {
      const row = object(value), reward = object(row.reward);
      const source = text(row.source_text) || text(row.text), label = text(row.label);
      const semantics = [source, label, text(row.condition)].join(' ');
      const type = text(row.benefit_type);
      const points = type === 'points' || !type && (['POINTS', 'COINS'].includes(row.kind) || /积分|京豆|淘金币/.test(semantics));
      if (!declared && type === 'cash_discount') continue;
      if (!declared && !points && !(type && type !== 'cash_discount') && !/返现|返利|返红包|返.{0,8}券|赠品|赠送|息费|贴息/.test(semantics)) continue;
      const refs = [...new Set([...list(reward.evidence_refs).map(text), ...refsFor(row)].filter(Boolean))];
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
      const title = text(row.display?.title) || label || (source.length <= 28 ? source : '') || (points ? '积分与京豆奖励' : type === 'financing_benefit' ? '分期息费权益' : '其他权益');
      rows.push({raw:row,title, source, type, points, amount, quantity, unit, state, credited,
        condition: text(reward.condition) || text(row.condition), expiry: text(reward.expiry_text), redemption: text(reward.redemption_text), evidenceRefs: refs});
    }
    return rows.sort((a, b) => Number(b.points) - Number(a.points));
  }
  function sourceDetails(row, options = {}) {
    const variants = [text(row.source_text) || text(row.text), ...list(row.source_variants).map(v => typeof v === 'string' ? v : text(v?.text) || text(v?.source_text))].filter(Boolean);
    const seen = new Set(), sources = variants.filter(value => {const key=canonical(value);if(seen.has(key))return false;seen.add(key);return true;});
    const images = typeof options.renderEvidence === 'function' ? refsFor(row).map((ref, i) => options.renderEvidence(ref, `来源截图 ${i + 1}`)).join('') : '';
    return `<details class="offer-source"><summary>查看原文与截图</summary>${sources.map(value => `<p class="offer-original">${escape(value)}</p>`).join('') || '<p>原始条款尚未记录</p>'}${images || '<p class="small">'+(refsFor(row).length?'来源截图已随本次记录保存。':'本条记录尚未关联来源截图。')+'</p>'}</details>`;
  }
  function renderBenefits(purchase, options = {}) {
    const compact = options.compact === true, rows = benefits(purchase);
    if (!rows.length) return '';
    const shown = compact ? rows.slice(0, 2) : rows;
    const items = shown.map(row => {
      const title = row.amount || row.title;
      const state = row.points || ['gift','later_reward'].includes(row.type) ? row.state : '适用条件待核实';
      const heading = `<span class="offer-title">${escape(title)}</span><span class="badge ${row.credited ? 'teal' : 'orange'}">${state}</span>`;
      if (compact) return `<div class="benefit-item offer-mini"><div class="benefit-top">${heading}</div></div>`;
      const condition = row.condition || row.source || '获得条件尚未读到';
      return `<details class="offer-detail benefit-item"><summary><div class="benefit-top">${heading}</div><span class="offer-expand-hint">查看条件与来源</span></summary><div class="offer-expanded"><dl class="benefit-rules"><div><dt>获得条件</dt><dd>${escape(condition === row.source ? '以原始条款为准，详见下方' : condition)}</dd></div>${!row.amount ? '<div><dt>数量</dt><dd>尚未读到可确认的数量与单位</dd></div>' : ''}<div><dt>有效期</dt><dd>${escape(row.expiry || '尚未读到')}</dd></div><div><dt>使用 / 抵扣规则</dt><dd>${escape(row.redemption || '尚未读到')}</dd></div></dl>${sourceDetails(row.raw, options)}</div></details>`;
    }).join('');
    return `<section class="purchase-benefits ${compact ? 'benefits-preview' : 'benefits-detail'}" aria-label="积分与其他权益"><div class="benefits-heading"><h4>积分等其他权益</h4><span>${rows.length} 项</span></div>${items}${compact && rows.length > shown.length ? `<p class="benefits-more">另有 ${rows.length - shown.length} 项权益，展开查看。</p>` : ''}<p class="benefits-note">单独记录，不抵扣本次现金支出。</p></section>`;
  }
  function offerRows(purchase) {
    const rows=[], ids=new Set(), seen=new Set();
    for (const value of [...list(purchase?.offer_ledger), ...list(purchase?.opportunities).map(item => ({...item, fact_id:item.id, opportunity:true}))]) {
      const row=object(value), id=text(row.fact_id), source=text(row.source_text)||text(row.text), label=text(row.label);
      const key=[row.kind||'',row.scope||'',canonical(source||label),canonical(row.condition)].join('|');
      if (id ? ids.has(id) : seen.has(key)) continue;
      if (!source && !label) continue;
      if (id) ids.add(id);else seen.add(key);
      if (benefits({offer_ledger:[row]}).length) continue;
      const verified=row.verification==='image_verified' && refsFor(row).length>0;
      const applied=verified && (['cart','detail_display'].includes(row.application_basis) || row.application==='applied' && ['cart','detail_display'].includes(row.applied_in));
      const basis=row.application_basis||row.applied_in;
      const unavailable=verified && (row.eligibility==='unavailable'||['EXPIRED','SOLD_OUT'].includes(row.state));
      const group=applied?'applied':!unavailable&&(verified||row.opportunity)?'conditional':'pending';
      const status=applied?(basis==='cart'?'已含在合计中':'商品页已享'):unavailable?'当前不可用':group==='conditional'?'适用待核实':'条款待核实';
      let title=text(row.display?.title)||label;
      if (!title) title=({SHOP_COUPON:'店铺优惠券',PLATFORM_COUPON:'平台优惠券',DIRECT_DISCOUNT:'商品立减',PAYMENT:'支付优惠',SUBSIDY:'补贴优惠'})[row.kind]||'页面优惠';
      const terms=list(row.display?.terms).map(text).filter(Boolean);
      const details=terms.length?terms:[...new Set((text(row.condition)||source).split(/[；;\n]/).map(text).filter(value=>value&&canonical(value)!==canonical(title)&&!/^([¥￥]\s*[\d.]+|领取|已[享亨]优惠)$/.test(value)))];
      rows.push({raw:row,id,title,group,status,details,source,verified});
    }
    return rows;
  }
  function renderOffers(purchase, options = {}) {
    const compact=options.compact===true, rows=offerRows(purchase);
    const groups=[['applied','页面已计入'],['conditional','满足条件可用'],['pending','优惠待核实']];
    const sections=groups.map(([key,initialLabel])=>{
      let label=initialLabel;
      const group=rows.filter(row=>row.group===key);if(!group.length)return '';
      const shown=compact?group.slice(0,2):group;
      if(key==='applied')label=group.every(row=>row.status==='已含在合计中')?'已计入当前价':group.every(row=>row.status==='商品页已享')?'商品页已享':'平台已显示优惠';
      return `<section class="offer-group offer-group-${key}"><div class="benefits-heading"><h4>${label}</h4><span>${group.length} 项</span></div>${shown.map(row=>{
        const heading=`<span class="offer-title">${escape(row.title)}</span><span class="badge ${key==='applied'?'teal':'orange'}">${row.status}</span>`;
        if(compact)return `<div class="offer-mini"><div class="offer-top">${heading}</div></div>`;
        return `<details class="offer-detail"><summary><div class="offer-top">${heading}</div><span class="offer-expand-hint">查看条件与来源</span></summary><div class="offer-expanded">${row.details.length?`<ul class="offer-terms">${row.details.map(term=>`<li>${escape(term)}</li>`).join('')}</ul>`:'<p>适用条件尚未读全。</p>'}${row.raw.opportunity&&list(row.raw.missing).length?`<p class="small">还需确认：${escape(row.raw.missing.join('、'))}</p>`:''}${row.status==='商品页已享'?'<p class="small">商品页标明已享，是否计入本次购物车合计仍以平台核价为准。</p>':''}${sourceDetails({...row.raw,source_text:row.source},options)}</div></details>`;
      }).join('')}${compact&&group.length>shown.length?`<p class="small">另有 ${group.length-shown.length} 项，展开查看。</p>`:''}</section>`;
    }).join('');
    const supplemental=list(purchase?.missing_information).filter(g=>!g.blocks_cart_quote);
    const gaps=supplemental.length?`<div class="offer-pending-note"><span>部分条款待核对</span>${compact?'':`<p>已保存的优惠会保留，暂不计入额外省钱金额。</p>`}</div>`:'';
    const rewards=renderBenefits(purchase,options);
    return sections||rewards||gaps?`<div class="purchase-offers ${compact?'offers-preview':'offers-detail'}">${sections}${rewards}${gaps}</div>`:'';
  }
  function render(purchase, options = {}) {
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
    return `<section class="purchase-summary" aria-label="本次购买方案"><div class="purchase-baseline"><span>${escape(base.label)}</span><span class="badge ${verified ? 'teal' : 'orange'}">${verified ? (basket ? '已核实待结算合计' : '已核实购物车价') : '核价未完成'}</span><div class="purchase-amount">${verified ? '¥' + (base.amount_minor / 100).toFixed(2) : '等待核价'}</div>${base.product ? `<strong>${escape(base.product)}</strong>` : ''}<p>${escape(facts.join(' · '))}</p><p class="muted">${verified ? (basket ? '合计对应你在购物车勾选的整组商品，优惠不重复扣减。' + (base.observing ? '正在观测购物车变化。' : '') : '当前只勾选本次商品。优惠不再重复扣减；结算费用以平台后续页面为准。') : blocking.length ? '正在核对：' + escape(blocking.join('、')) + '。已完成的加购记录会保留。' : '已保存的优惠与选择证据可在下方查看。'}${time ? '<br>核价时间：' + escape(time) : ''}</p>${text(base.checkout_condition)||text(base.checkout_label)?`<p class="checkout-note">${escape(text(base.checkout_condition)||'平台结算入口：'+text(base.checkout_label))}</p>`:''}</div>${renderOffers(purchase, options)}${basket ? '<div class="purchase-items"><h4>'+(list(base.items).length?'已读取的勾选商品':'勾选商品明细')+'</h4>' + list(base.items).map(item => '<p><strong>' + escape(item.title) + '</strong><br>' + escape([item.spec, item.quantity ? '数量 ' + item.quantity : '', item.shop].filter(Boolean).join(' · ')) + '</p>').join('') + (!base.item_details_complete ? '<p class="muted">'+(verified?'部分商品明细尚未读全；上方金额为平台底部显示的整组待结算合计，不代表单品价格。':'勾选商品明细尚未读全，待结算合计仍需核对。')+'</p>' : '') + '</div>' : ''}${promotions}</section>`;
  }
  const api = {render, benefits, renderBenefits, offerRows, renderOffers};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PurchaseSummary = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

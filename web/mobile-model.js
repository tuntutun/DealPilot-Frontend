(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MobileModel = factory();
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  // This module projects recorded facts; it neither performs shopping actions nor
  // promotes matching text, a plausible amount or a coupon into verified evidence.
  const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const list = value => Array.isArray(value) ? value : [];
  const text = value => typeof value === 'string' ? value.trim() : '';
  const amount = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
  const quantity = value => Number.isSafeInteger(value) && value > 0 ? value : null;
  const has = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
  const platformNames = {JD: '京东', TAOBAO_FAMILY: '淘宝 / 天猫', AUTO: '自动判断', UNKNOWN: '平台待确认'};
  const waiting = new Set(['HUMAN_WAIT', 'WAITING_HUMAN', 'WAITING_USER', 'NEEDS_HUMAN']);
  const terminal = new Set(['DONE', 'COMPLETED', 'PARTIAL', 'FAILED', 'ERROR', 'CANCELLED', 'CANCELED']);
  const platformLabel = value => platformNames[value] || text(value) || '平台待确认';

  function attributes(value) {
    if (typeof value === 'string') return value.trim();
    if (Array.isArray(value)) return value.map(entry => {
      if (typeof entry === 'string') return entry.trim();
      const item = object(entry), key = text(item.key) || text(item.name), val = text(item.value);
      return [key, val].filter(Boolean).join('：');
    }).filter(Boolean).join(' · ');
    return Object.entries(object(value)).map(([key, val]) => {
      const content = typeof val === 'string' || typeof val === 'number' ? String(val) : '';
      return content ? key + '：' + content : '';
    }).filter(Boolean).join(' · ');
  }

  function title(value) {
    const task = object(value), context = object(task.context), guide = object(context.guided);
    const review = object(object(task.manual_request).review), confirmed = object(guide.confirmed_review), input = object(task.input);
    return text(confirmed.product) || text(review.product) || text(guide.title) || text(input.text) || text(input.url) ||
      (list(input.images).length ? `${input.images.length} 张商品图片` : '未命名比价');
  }

  function comparisonFinished(value) {
    const task=object(value),context=object(task.context),reports=object(context.platform_reports);
    return task.status==='COMPLETED' && !!context.guided && !!text(reports.source?.platform) && !!text(reports.target?.platform);
  }

  function invitation(value) {
    const task = object(value), context = object(task.context), guide = object(context.guided);
    if (task.archived_at || task.status === 'PAUSED' || comparisonFinished(task)) return null;
    if (has(context, 'guided') && context.guided) {
      const closed = task.status === 'COMPLETED';
      const request = closed ? guide.result_actions : waiting.has(task.status) ? task.manual_request : null;
      if (!request || !text(request.id) || !Array.isArray(request.buttons)) return null;
      // Ignore retained, stale invitations from a preceding execution phase.
      if (closed && guide.step !== 'result') return null;
      const buttons = request.buttons.filter(b => b && text(b.id) && text(b.label)).map(b => ({...b}));
      return buttons.length ? {...request, buttons} : null;
    }
    return waiting.has(task.status) && !terminal.has(task.status) && task.manual_request && typeof task.manual_request === 'object' && !Array.isArray(task.manual_request)
      ? {...task.manual_request} : null;
  }

  function stage(value) {
    const task = object(value), context = object(task.context), guide = object(context.guided), request = object(task.manual_request);
    if (['COMPLETED', 'DONE', 'PARTIAL'].includes(task.status) && (task.result || task.phase === 'DONE')) return 2;
    const step = guide.step === 'blocked' ? guide.resume_step : guide.step;
    if (task.phase === 'DEMAND' || ['demand', 'confirm_demand'].includes(step) || request.type === 'guided_demand' ||
        request.type === 'choose_product_goal' || object(context.runtime).stage === 'demand') return 0;
    if (task.phase || step || task.result) return 1;
    return 0;
  }

  function normalizedMissing(value) {
    return list(value).filter(v => v && typeof v === 'object').map(v => ({
      field: text(v.field), message: text(v.message) || text(v.reason), blocksCartQuote: v.blocks_cart_quote === true,
      severity: text(v.severity),
    }));
  }

  function normalizePromotions(value) {
    const promo = object(value);
    return {
      status: text(promo.status), discountTotalMinor: amount(promo.discount_total_minor),
      items: list(promo.items).map(item => {
        const row = object(item);
        return {text: text(row.text), status: ['threshold_met', 'threshold_not_met', 'listed'].includes(row.status) ? row.status : 'unconfirmed',
          every: row.every === true, thresholdMinor: amount(row.threshold_minor), thresholdItems: quantity(row.threshold_items),
          reductionMinor: amount(row.reduction_minor), appliedMinor: amount(row.applied_minor), gapMinor: amount(row.gap_minor),
          gapItems: quantity(row.gap_items), gapSavingMinor: amount(row.gap_saving_minor)};
      }).filter(row => row.text),
    };
  }

  function normalizeGuided(sourceValue, side, task) {
    const source = object(sourceValue), purchase = object(source.purchase), base = object(purchase.baseline);
    if (!has(purchase, 'baseline') || !Object.keys(base).length) return null;
    const cart = object(source.cart), basket = base.price_basis === 'user_selected_cart_total';
    const gaps = normalizedMissing(purchase.missing_information);
    const evidenceRef = text(base.evidence_ref);
    let reason = '';
    if (base.status !== 'verified') reason = '购物车核价尚未完成';
    else if (amount(base.amount_minor) === null) reason = '尚未读到有效的购物车金额';
    else if (!evidenceRef) reason = '缺少本次核价依据';
    else if (!['cart_selected_total', 'user_selected_cart_total'].includes(base.price_basis)) reason = '价格口径尚未确认';
    else if (source.quote_pending === true) reason = '正在重新核对购物车';
    else if (gaps.some(g => g.blocksCartQuote)) reason = '本次核价仍有必要信息待确认';
    else if (text(source.cart_frame_ref) && source.cart_frame_ref !== evidenceRef) reason = '核价依据与当前购物车截图不一致';
    else if (basket && text(cart.quote_scope) && cart.quote_scope !== 'user_selected_cart') reason = '合计与当前勾选范围不一致';
    else if (!basket && cart.quote_scope === 'user_selected_cart') reason = '当前金额对应整组勾选商品';
    const cartAmountKey = basket ? 'basket_total_minor' : 'target_total_minor';
    if (!reason && has(cart, cartAmountKey) && cart[cartAmountKey] !== base.amount_minor) reason = '金额与当前购物车记录不一致';
    if (!reason && !basket && quantity(base.quantity) !== null && quantity(cart.quantity) !== null && base.quantity !== cart.quantity)
      reason = '数量与当前购物车记录不一致';
    const verified = !reason, platform = text(source.platform) || text(purchase.platform) || text(task.context?.[side + '_platform']);
    return {
      side, platform, platformLabel: platformLabel(platform),
      label: basket ? '你勾选的待结算商品合计' : text(base.label) || '本次商品购物车价',
      status: verified ? 'verified' : 'pending', verified, amountMinor: verified ? base.amount_minor : null,
      priceBasis: text(base.price_basis), basket, product: basket ? '' : text(base.product),
      configuration: basket ? '' : attributes(base.configuration), quantity: basket ? null : quantity(base.quantity),
      selectedCount: quantity(base.selected_count), shop: basket ? '' : text(base.shop), evidenceRef,
      observedAt: text(base.observed_at), observing: base.observing === true && source.cart_observing !== false && !comparisonFinished(task),
      items: list(base.items).map(item => ({title: text(item?.title), spec: attributes(item?.spec), quantity: quantity(item?.quantity), shop: text(item?.shop)})),
      itemDetailsComplete: base.item_details_complete === true,
      opportunities: list(purchase.opportunities).map(item => ({
        id: text(item?.id), label: text(item?.label), condition: text(item?.condition),
        status: 'conditions_pending', amountMinor: null, savingsMinor: null,
        missing: list(item?.missing).map(text).filter(Boolean), evidenceRefs: list(item?.evidence_refs).map(text).filter(Boolean),
      })),
      benefits: list(purchase.benefits).map(item => ({text: text(item?.text) || text(item?.source_text), type: text(item?.benefit_type)})),
      missing: gaps, promotions: normalizePromotions(purchase.cart_promotions), verificationReason: reason,
      source, purchase: {...purchase, baseline: {...base, status: verified ? 'verified' : 'pending', amount_minor: verified ? base.amount_minor : null,
        observing: base.observing === true && source.cart_observing !== false && !comparisonFinished(task)}},
    };
  }

  function normalizeLegacy(value, side, task) {
    const source = object(value), quote = object(source.cart || object(source.data).cart || source);
    if (!Object.keys(quote).length) return null;
    const ev = object(quote.evidence), gate = object(quote.review_gate), obs = object(quote.observation);
    const result = object(task.result), expected = quantity(quote.expected_quantity) || quantity(task.input?.quantity);
    const evidenceRef = text(obs.observation_id) || text(quote.observation_id);
    const acceptedReview = has(quote, 'review_gate') ? gate.passed === true : ev.verdict === 'SUPPORTED' && ev.blocking !== true;
    const identitySupported = ev.target_identity_supported === true || gate.identity_source === 'USER';
    const recordedStatus = object(result.price_status)[side];
    let reason = '';
    if (recordedStatus !== 'VERIFIED') reason = recordedStatus === 'CONDITIONAL' ? '条件价格尚待确认' : '报价尚未完整核实';
    else if (amount(quote.total_minor) === null || !evidenceRef) reason = '金额或核价依据不完整';
    else if (!acceptedReview || !identitySupported || ev.selected_target_only !== true || ev.total_supported !== true || ev.quantity_supported !== true)
      reason = '报价复核依据不完整';
    else if (quote.selection_isolated !== true || quote.price_basis !== 'cart_selected_total') reason = '尚未确认仅勾选本次商品';
    else if (!quantity(quote.quantity) || expected && quote.quantity !== expected) reason = '本次购买数量尚未对齐';
    else if (quote.conditional_price || list(quote.missing_fields).length || list(quote.unverified_details).length || ev.blocking === true)
      reason = '报价仍有条件或待核实信息';
    if (!reason && ['CONFLICT', 'INSUFFICIENT'].includes(ev.verdict)) reason = '报价存在未解决的复核冲突';
    const verified = !reason, platform = text(quote.platform) || text(source.platform) || text(task.context?.[side + '_platform']);
    const base = {label: '本次商品购物车价', status: verified ? 'verified' : 'pending', amount_minor: verified ? quote.total_minor : null,
      price_basis: text(quote.price_basis), evidence_ref: evidenceRef, observed_at: text(quote.captured_at),
      product: text(quote.product_title) || text(quote.title), configuration: attributes(quote.configuration), quantity: quantity(quote.quantity), shop: text(quote.shop)};
    return {side, platform, platformLabel: platformLabel(platform), label: base.label, status: base.status, verified,
      amountMinor: base.amount_minor, priceBasis: base.price_basis, basket: quote.price_basis === 'user_selected_cart_total',
      product: base.product, configuration: base.configuration, quantity: base.quantity, selectedCount: quantity(quote.selected_count), shop: base.shop,
      evidenceRef, observedAt: base.observed_at, observing: false, items: [], itemDetailsComplete: false,
      opportunities: [], benefits: [], missing: list(quote.missing_fields).map(field => ({field: text(field), message: '', blocksCartQuote: true})),
      promotions: normalizePromotions(null), verificationReason: reason, source,
      purchase: {baseline: base, opportunities: [], benefits: [], missing_information: []}};
  }

  function purchase(value) {
    const task = object(value), context = object(task.context), result = object(task.result), guide = object(context.guided);
    const rows = [];
    if (context.guided || result.result_kind === 'GUIDED_SHOPPING') {
      // Context is the live state; a result can be an older snapshot after resume.
      // In particular, an empty live report map must not revive an old result map.
      const reports = {...object(has(context, 'platform_reports') ? context.platform_reports : result.platform_reports)};
      const activeSide = String(object(context.runtime).side || task.side || '').toLowerCase();
      if (['source', 'target'].includes(activeSide) && has(object(guide.purchase), 'baseline')) {
        const saved=object(reports[activeSide]), interpretation=saved.interpretation;
        const ref=text(object(guide.purchase.baseline).evidence_ref);
        // Live cart facts remain authoritative. Reattach only the completed
        // report's explanation of this exact cart and offer snapshot.
        const currentBase=guide.purchase.baseline,savedBase=saved.purchase?.baseline||{};
        const sameSnapshot=normalizeGuided(guide,activeSide,task)?.verified&&
          interpretation?.version===1&&currentBase.status===savedBase.status&&
          currentBase.amount_minor===savedBase.amount_minor&&currentBase.amount_minor===interpretation.baseline?.amount_minor&&
          currentBase.price_basis===savedBase.price_basis&&text(guide.cart_frame_ref)===text(saved.cart_frame_ref)&&
          ref&&ref===text(savedBase.evidence_ref)&&ref===text(interpretation.baseline?.evidence_ref)&&
          ['offers','offer_rules','offer_evidence'].every(field=>JSON.stringify(guide[field]||[])===JSON.stringify(saved[field]||[]))&&
          ['offer_ledger','offer_rules','cart_promotions','offer_capture'].every(field=>
            JSON.stringify(guide.purchase?.[field]??null)===JSON.stringify(saved.purchase?.[field]??null))&&
          ['offer_coverage','offer_status','offer_capture','detail_facts','title'].every(field=>
            JSON.stringify(guide[field]??null)===JSON.stringify(saved[field]??null))&&
          JSON.stringify(guide.cart?.threshold_promotions??null)===JSON.stringify(saved.cart?.threshold_promotions??null)&&
          ['items','product','configuration','quantity','shop'].every(field=>
            JSON.stringify(currentBase[field]??null)===JSON.stringify(savedBase[field]??null));
        reports[activeSide] = sameSnapshot ? {...guide,interpretation} : guide;
      }
      for (const [side, report] of Object.entries(reports)) {
        let current = report;
        if (side === activeSide && guide.quote_pending === true && !has(object(guide.purchase), 'baseline')) current = {...object(report), quote_pending: true};
        const row = normalizeGuided(current, side, task);
        if (row) rows.push(row);
      }
    } else {
      for (const side of ['source', 'target']) {
        // A null live quote is an explicit invalidation; don't resurrect its result copy.
        const raw = has(context, side + '_quote') ? context[side + '_quote'] : result[side];
        const row = normalizeLegacy(raw, side, task);
        if (row) rows.push(row);
      }
    }
    return rows;
  }

  function comparison(task) {
    const quotes = purchase(task);
    const reason = quotes.length < 2 ? '另一个平台尚未完成核价' : quotes.some(q => q.basket) ?
      '包含整组待结算合计，暂不计算单品价差' : quotes.some(q => !q.verified) ?
      '仍有报价待核实，暂不比较价差' : '已记录各平台报价；跨平台同款与完整规格尚未核实';
    // Current backend contracts deliberately deliver independent observations and
    // do not assert cross-platform identity. Matching titles/amounts are not proof.
    return {comparable: false, reason, quotes, winner: null, differenceMinor: null};
  }

  function statusLabel(value) {
    const task = object(value);
    if (task.archived_at) return '已归档';
    if (task.status === 'PAUSED') return '已暂停';
    if (['ERROR', 'FAILED'].includes(task.status)) return '已中断';
    if (['CANCELLED', 'CANCELED'].includes(task.status)) return '已结束';
    if (['DONE', 'COMPLETED', 'PARTIAL'].includes(task.status)) {
      const quotes = purchase(task), verified = quotes.filter(q => q.verified).length;
      if (!verified) return '已结束 · 核价未完成';
      return verified < quotes.length ? '部分报价已核实' : '报价已记录';
    }
    if (waiting.has(task.status)) return '等你接力';
    return ({QUEUED: '准备开始', RUNNING: '助手处理中', ACTIVE: '助手处理中', IDLE: '尚未开始', READY: '准备就绪'})[task.status] || '正在同步状态';
  }

  function summarize(task) {
    const quotes = purchase(task);
    return {title: title(task), status: statusLabel(task), stage: stage(task), invitation: invitation(task), quotes,
      verifiedCount: quotes.filter(q => q.verified).length, platform: platformLabel(task?.platform || task?.context?.guided?.platform)};
  }

  return {title, statusLabel, stage, invitation, purchase, comparison, comparisonFinished, summarize, platformLabel, attributes};
});

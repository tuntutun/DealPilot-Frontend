const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../web/mobile-model');
const clone = value => JSON.parse(JSON.stringify(value));
const ref = 'a'.repeat(32), newerRef = 'b'.repeat(32);
const quoteSourceFixture = require('./fixtures/quote-source-b9.json');
function report(platform = 'JD', amount = 169900, basket = false) {
  return {platform, cart_frame_ref: ref, cart_observed_at: '2026-11-25T01:38:00Z', quote_pending: false,
    cart: basket ? {quote_scope: 'user_selected_cart', basket_total_minor: amount, selected_count: 2}
      : {target_total_minor: amount, quantity: 1},
    purchase: {baseline: {status: 'verified', amount_minor: amount, price_basis: basket ? 'user_selected_cart_total' : 'cart_selected_total',
      evidence_ref: ref, observed_at: '2026-11-25T01:38:00Z', product: basket ? null : '耳机', configuration: basket ? null : '黑色',
      quantity: basket ? null : 1, selected_count: basket ? 2 : null, items: basket ? [{title: '耳机', quantity: 1, spec: '黑色'}] : [],
      item_details_complete: !basket}, opportunities: [], missing_information: []}};
}
function task(reports = {source: report()}) {
  return {id: 'task-1', status: 'COMPLETED', phase: 'DONE', side: 'SOURCE', platform: 'JD',
    input: {text: '想买一副耳机', quantity: 1},
    context: {runtime: {side: 'SOURCE'}, guided: {step: 'result'}, platform_reports: reports},
    result: {result_kind: 'GUIDED_SHOPPING', quote_status: 'verified', platform_reports: clone(reports)}};
}
function legacy() {
  const quote = {platform: 'JD', total_minor: 169900, quantity: 1, expected_quantity: 1,
    price_basis: 'cart_selected_total', selection_isolated: true,
    observation: {observation_id: ref}, captured_at: '2026-11-25T01:38:00Z',
    product_title: '耳机', configuration: [{key: '颜色', value: '黑色'}],
    review_gate: {passed: true}, evidence: {verdict: 'SUPPORTED', blocking: false, target_identity_supported: true,
      selected_target_only: true, total_supported: true, quantity_supported: true}, missing_fields: [], unverified_details: []};
  return {status: 'COMPLETED', phase: 'DONE', input: {quantity: 1}, context: {source_quote: quote},
    result: {result_kind: 'CART_QUOTES', source: clone(quote), price_status: {source: 'VERIFIED'}}};
}

test('completed comparisons hide old cart invitations and observing labels without changing saved prices', () => {
  const t=task({source:report('TAOBAO_FAMILY',38000,true),target:report('JD',23900,true)});
  t.context.guided.result_actions={id:'old-watch',buttons:[{id:'refresh',label:'更新价格'},{id:'stop_observing',label:'停止观测'}]};
  for(const r of Object.values(t.context.platform_reports)){r.cart_observing=true;r.purchase.baseline.observing=true;}
  t.result.platform_reports=clone(t.context.platform_reports);const original=JSON.stringify(t);
  assert.equal(M.comparisonFinished(t),true);assert.equal(M.invitation(t),null);
  const quotes=M.purchase(t);assert.deepEqual(quotes.map(q=>q.amountMinor),[38000,23900]);
  assert.ok(quotes.every(q=>!q.observing&&!q.purchase.baseline.observing));assert.equal(JSON.stringify(t),original);
  delete t.context.platform_reports.target;delete t.result.platform_reports.target;
  assert.equal(M.comparisonFinished(t),false);assert.equal(M.invitation(t).id,'old-watch');
});

test('projects actual guided purchase fields and leaves input untouched', () => {
  const t = task(), before = clone(t), rows = M.purchase(t);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].verified, rows[0].amountMinor, rows[0].platformLabel, rows[0].quantity], [true, 169900, '京东', 1]);
  assert.equal(rows[0].evidenceRef, ref);
  assert.equal(rows[0].observedAt, '2026-11-25T01:38:00Z');
  assert.equal(rows[0].configuration, '黑色');
  assert.deepEqual(t, before);
});

test('actual b9 source amount remains Taobao while active JD target has no quote', () => {
  const t=clone(quoteSourceFixture),before=clone(t),rows=M.purchase(t);
  assert.equal(t.platform,'JD');assert.equal(t.context.runtime.side,'TARGET');
  assert.deepEqual(rows.map(row=>[row.side,row.platform,row.verified,row.amountMinor]),[
    ['source','TAOBAO_FAMILY',true,789900],['target','JD',false,null]]);
  assert.equal(rows[0].platformLabel,'淘宝 / 天猫');
  assert.equal(rows[0].evidenceRef,t.context.platform_reports.source.cart_frame_ref);
  assert.deepEqual(t,before);
  t.result.platform_reports=clone(t.context.platform_reports);delete t.context.platform_reports;
  assert.deepEqual(M.purchase(t).map(row=>[row.platform,row.amountMinor]),[['TAOBAO_FAMILY',789900],['JD',null]]);
});

test('quote platform uses its own report or same-side metadata, never the active target', () => {
  const t=clone(quoteSourceFixture);
  t.context.source_platform='JD';
  assert.equal(M.purchase(t)[0].platform,'TAOBAO_FAMILY','explicit report platform takes precedence');
  delete t.context.platform_reports.source.platform;t.context.source_platform='TAOBAO_FAMILY';
  assert.equal(M.purchase(t)[0].platform,'TAOBAO_FAMILY');
  delete t.context.source_platform;
  assert.equal(M.purchase(t)[0].platformLabel,'平台待确认');
  assert.equal(M.purchase(t)[0].amountMinor,789900,'unknown provenance cannot relabel this amount as JD');
  t.context.platform_reports.source.purchase.platform='TAOBAO_FAMILY';
  assert.equal(M.purchase(t)[0].platform,'TAOBAO_FAMILY');
});

test('zero is an observed price; strings, booleans, negative or unsafe integers are not', () => {
  for (const n of [0, 169900]) assert.equal(M.purchase(task({source: report('JD', n)}))[0].amountMinor, n);
  for (const n of ['169900', true, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const row = M.purchase(task({source: report('JD', n)}))[0];
    assert.equal(row.verified, false, String(n));
    assert.equal(row.amountMinor, null);
    assert.equal(row.purchase.baseline.amount_minor, null);
  }
});

test('a plausible amount and a global quote flag cannot make a pending price verified', () => {
  const t = task();t.context.platform_reports.source.purchase.baseline.status = 'pending';
  const row = M.purchase(t)[0];
  assert.equal(row.verified, false);
  assert.equal(row.amountMinor, null);
  assert.equal(M.statusLabel(t), '已结束 · 核价未完成');
});

test('cart evidence is required and must correspond to the current capture', () => {
  for (const evidence of ['', null, newerRef]) {
    const t = task();t.context.platform_reports.source.purchase.baseline.evidence_ref = evidence;
    const row = M.purchase(t)[0];
    assert.equal(row.verified, false);
    assert.equal(row.amountMinor, null);
    assert.equal(row.purchase.baseline.status, 'pending');
  }
});

test('inconsistent current amount, quantity or quote scope cannot be displayed as verified', () => {
  const cases = [{target_total_minor: 180000}, {target_total_minor: null}, {quantity: 2}, {quote_scope: 'user_selected_cart'}];
  for (const patch of cases) {
    const t = task();Object.assign(t.context.platform_reports.source.cart, patch);
    assert.equal(M.purchase(t)[0].verified, false, JSON.stringify(patch));
  }
});

test('blocking cart gaps downgrade price while supplemental offer gaps do not', () => {
  const t = task(), purchase = t.context.platform_reports.source.purchase;
  purchase.missing_information = [{field: '会员资格', blocks_cart_quote: false}];
  assert.equal(M.purchase(t)[0].verified, true);
  purchase.missing_information.push({field: '勾选范围', blocks_cart_quote: true});
  assert.equal(M.purchase(t)[0].verified, false);
});

test('resumed pending live guide replaces an older verified report and result', () => {
  const t = task();t.status = 'RUNNING';t.phase = 'CART';
  t.context.guided = {...report(), step: 'cart_reading', quote_pending: true};
  const row = M.purchase(t)[0];
  assert.equal(row.verified, false);
  assert.match(row.verificationReason, /重新核对/);
  assert.equal(row.purchase.baseline.status, 'pending');
  assert.equal(t.result.platform_reports.source.purchase.baseline.status, 'verified');
});

test('live invalidation does not resurrect a saved result snapshot', () => {
  const t = task();t.context.platform_reports = {};
  assert.deepEqual(M.purchase(t), []);
  delete t.context.platform_reports;
  assert.equal(M.purchase(t)[0].verified, true);
  t.context.platform_reports = {source: null};
  assert.deepEqual(M.purchase(t), []);
});

test('basket total remains a basket even if one known item or a product title exists', () => {
  const t = task({source: report('JD', 173800, true)});
  t.context.platform_reports.source.purchase.baseline.product = '耳机';
  const row = M.purchase(t)[0];
  assert.equal(row.verified, true);
  assert.equal(row.amountMinor, 173800);
  assert.equal(row.basket, true);
  assert.equal(row.product, '');
  assert.equal(row.quantity, null);
  assert.equal(row.itemDetailsComplete, false);
  assert.equal(row.selectedCount, 2);
  assert.equal(row.items[0].title, '耳机');
});

test('cash opportunities and later rewards never change the observed total', () => {
  const t = task(), p = t.context.platform_reports.source.purchase;
  p.opportunities = [{label: '会员券', amount_minor: 5000, savings_minor: 5000, status: 'verified', condition: '会员资格待核', missing: ['账户资格']}];
  p.benefits = [{text: '500 积分', benefit_type: 'points', amount_minor: 50000}];
  const row = M.purchase(t)[0];
  assert.equal(row.amountMinor, 169900);
  assert.deepEqual([row.opportunities[0].status, row.opportunities[0].amountMinor, row.opportunities[0].savingsMinor], ['conditions_pending', null, null]);
  assert.deepEqual(row.benefits, [{text: '500 积分', type: 'points'}]);
});

test('threshold reductions remain recorded explanations without subtracting twice', () => {
  const t = task(), p = t.context.platform_reports.source.purchase;
  p.cart_promotions = {status: 'recorded', discount_total_minor: 3000, items: [
    {text: '每满300减30 已减30', status: 'threshold_met', every: true, threshold_minor: 30000, reduction_minor: 3000, applied_minor: 3000},
    {text: '还差30减50', status: 'threshold_not_met', gap_minor: 3000, gap_saving_minor: 5000}]};
  const row = M.purchase(t)[0];
  assert.equal(row.amountMinor, 169900);
  assert.equal(row.promotions.discountTotalMinor, 3000);
  assert.equal(row.promotions.items[0].appliedMinor, 3000);
  assert.equal(row.promotions.items[1].status, 'threshold_not_met');
  assert.equal(row.promotions.items[1].gapSavingMinor, 5000);
  assert.deepEqual(row.purchase.cart_promotions, p.cart_promotions);
});

test('two independently verified matching texts do not assert a cross-platform match', () => {
  const t = task({source: report(), target: report('TAOBAO_FAMILY', 179900)});
  const compared = M.comparison(t);
  assert.equal(compared.quotes.length, 2);
  assert.equal(compared.comparable, false);
  assert.equal(compared.winner, null);
  assert.equal(compared.differenceMinor, null);
  assert.match(compared.reason, /同款.*尚未核实/);
});

test('basket quantities or identical totals never imply a comparable single product', () => {
  const compared = M.comparison(task({source: report('JD', 169900, true), target: report('TAOBAO_FAMILY', 169900, true)}));
  assert.equal(compared.differenceMinor, null);
  assert.match(compared.reason, /整组/);
});

test('unknown price basis cannot inherit a verified single-product label', () => {
  const t = task();delete t.context.platform_reports.source.purchase.baseline.price_basis;
  assert.equal(M.purchase(t)[0].verified, false);
});

test('legacy quote needs explicit per-side verification and supporting observation', () => {
  const t = legacy();
  assert.equal(M.purchase(t)[0].verified, true);
  assert.equal(M.purchase(t)[0].configuration, '颜色：黑色');
  t.result.price_status.source = 'PARTIAL';
  assert.equal(M.purchase(t)[0].amountMinor, null);
  t.result.price_status.source = 'VERIFIED';
  delete t.context.source_quote.observation;
  assert.equal(M.purchase(t)[0].verified, false);
});

test('nested legacy quote inherits its report platform before unrelated task metadata', () => {
  const t=legacy(),cart=t.context.source_quote;delete cart.platform;
  t.platform='JD';t.context.source_platform='JD';t.context.source_quote={platform:'TAOBAO_FAMILY',cart};
  assert.equal(M.purchase(t)[0].platformLabel,'淘宝 / 天猫');
  assert.equal(M.purchase(t)[0].verified,true);
});

test('legacy review conflicts, missing fields, invalidation and conditional amounts stay unverified', () => {
  for (const change of [q => q.review_gate.passed = false, q => q.evidence.verdict = 'CONFLICT', q => q.evidence.total_supported = false,
    q => q.quantity = 2, q => q.conditional_price = true, q => q.missing_fields = ['configuration'], q => q.selection_isolated = false]) {
    const t = legacy();change(t.context.source_quote);
    assert.equal(M.purchase(t)[0].verified, false);
  }
  const t = legacy();t.context.source_quote = null;
  assert.deepEqual(M.purchase(t), []);
});

test('only current guided invitations expose actions; paused, running and archived copies cannot', () => {
  const t = task();t.status = 'HUMAN_WAIT';t.context.guided.step = 'confirm_demand';
  t.manual_request = {id: 'now', type: 'guided_demand', review: {product: '耳机'}, buttons: [{id: 'confirm_search', label: '去京东选商品'}]};
  assert.equal(M.invitation(t).id, 'now');
  for (const status of ['PAUSED', 'RUNNING', 'CANCELLED', 'ERROR']) {
    t.status = status;assert.equal(M.invitation(t), null, status);
  }
  t.status = 'HUMAN_WAIT';t.archived_at = '2026-11-25';
  assert.equal(M.invitation(t), null);
});

test('completed guided tasks expose only the result invitation for the result step', () => {
  const t = task();t.manual_request = {id: 'old', buttons: [{id: 'finish', label: '结束'}]};
  t.context.guided.result_actions = {id: 'fresh', buttons: [{id: 'compare', label: '查看另一平台'}, {id: 'refresh', label: '更新价格'}]};
  assert.equal(M.invitation(t).id, 'fresh');
  t.context.guided.step = 'cart_reading';
  assert.equal(M.invitation(t), null);
});

test('legacy human requests retain options without enabling stale task actions', () => {
  const t = {status: 'HUMAN_WAIT', manual_request: {type: 'choose_product_goal', options: [{id: 'p1'}]}};
  assert.deepEqual(M.invitation(t), t.manual_request);
  t.status = 'COMPLETED';assert.equal(M.invitation(t), null);
});

test('titles prefer confirmed target, status is honest and progress does not claim error completion', () => {
  const t = task();t.context.guided.confirmed_review = {product: '索尼耳机'};
  assert.equal(M.title(t), '索尼耳机');
  assert.equal(M.statusLabel(t), '报价已记录');
  assert.equal(M.stage(t), 2);
  t.status = 'ERROR';t.phase = 'CART';
  assert.equal(M.stage(t), 1);
  assert.equal(M.statusLabel(t), '已中断');
  t.status = 'HUMAN_WAIT';t.phase = 'DEMAND';
  assert.equal(M.stage(t), 0);
  assert.equal(M.statusLabel(t), '等你接力');
  t.status = 'PAUSED';assert.equal(M.statusLabel(t), '已暂停');
  assert.equal(M.title({input: {images: [{name: 'photo'}]}}), '1 张商品图片');
});

test('missing payloads safely produce no prices or actionable invitations', () => {
  for (const t of [null, undefined, {}, {context: null, result: null}, {context: {guided: true}}]) {
    assert.deepEqual(M.purchase(t), []);
    assert.equal(M.invitation(t), null);
    assert.equal(M.comparison(t).winner, null);
    assert.equal(M.stage(t), 0);
  }
});


test('live guide retains editorial output only for the same saved cart and offers',()=>{
  const report=structuredClone(require('./fixtures/offer-interpretation-087.json'));
  const guide=structuredClone(report);delete guide.interpretation;
  const task={status:'COMPLETED',context:{guided:guide,runtime:{side:'SOURCE'},platform_reports:{source:report}}};
  const model=require('../web/mobile-model');
  assert.equal(model.purchase(task)[0].source.interpretation,report.interpretation);
  for(const patch of [{amount_minor:700000},{status:'pending'},{price_basis:'cart_selected_total'}]){
    Object.assign(guide.purchase.baseline,report.purchase.baseline,patch);
    assert.equal(model.purchase(task)[0].source.interpretation,undefined);
  }
  Object.assign(guide.purchase.baseline,report.purchase.baseline);
  guide.cart_frame_ref='new-frame';
  assert.equal(model.purchase(task)[0].source.interpretation,undefined);
  guide.cart_frame_ref=report.cart_frame_ref;guide.quote_pending=true;
  assert.equal(model.purchase(task)[0].source.interpretation,undefined);
  delete guide.quote_pending;
  guide.purchase.offer_ledger=[{text:'new ledger fact'}];
  assert.equal(model.purchase(task)[0].source.interpretation,undefined);
  guide.purchase.offer_ledger=structuredClone(report.purchase.offer_ledger);
  guide.purchase.offer_rules=[{text:'new rule'}];
  assert.equal(model.purchase(task)[0].source.interpretation,undefined);
  delete guide.purchase.offer_rules;
  guide.cart.threshold_promotions.discount_total_minor=60000;
  assert.equal(model.purchase(task)[0].source.interpretation,undefined);
  guide.cart=structuredClone(report.cart);
  guide.offer_coverage='new-coverage';
  assert.equal(model.purchase(task)[0].source.interpretation,undefined);
  guide.offer_coverage=report.offer_coverage;
  assert.equal(model.purchase(task)[0].source.interpretation,report.interpretation);
  guide.offers=[{source_text:'new offer'}];
  assert.equal(model.purchase(task)[0].source.interpretation,undefined);
  guide.offers=report.offers;guide.purchase.baseline.evidence_ref='new-cart';
  assert.equal(model.purchase(task)[0].source.interpretation,undefined);
});

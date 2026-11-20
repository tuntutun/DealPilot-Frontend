const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('selected SKU, cart presence and the platform receipt remain distinct on the task page', () => {
  const panel = {querySelectorAll: () => [], innerHTML: ''};
  const ctx = {document: {getElementById: id => id === 'comparison-content' ? panel : {}},
    location: {href: 'http://localhost/', origin: 'http://localhost'}, URL};
  const source = fs.readFileSync(require.resolve('../web/app.js'), 'utf8').split('  boot().catch(error => {')[0];
  vm.runInNewContext(source + '  globalThis.ui = {state, renderComparison};\n})();', ctx);
  const ref = 'abcdef'.repeat(5) + '01';
  const report = {add_evidence: {selection_frame_ref: ref, spec: '512GB', quantity: 1, cart_quantity: 1}, platform: 'JD'};
  const task = {id: 'task-1', context: {guided: report}};
  ctx.ui.state.task = task;
  ctx.ui.renderComparison();
  assert.doesNotMatch(panel.innerHTML, /成功回执待核实/);
  assert.match(panel.innerHTML, /购物车可见名称对应，共 1 件/);
  assert.match(panel.innerHTML, /规格以加购前记录为准/);
  assert.ok(panel.innerHTML.includes('/artifacts/task-1/screen-' + ref + '.png'));
  report.add_evidence.receipt = '已加入购物车';
  task.context.platform_reports = {source: report};
  task.result = {};
  ctx.ui.renderComparison();
  assert.match(panel.innerHTML, /平台凭据 · 已加入购物车/);
  assert.doesNotMatch(panel.innerHTML, /成功回执待核实/);
});

test('incomplete result shows observed offers and never prints null SKU or a verified cart price', () => {
  const nodes = {'comparison-content': {querySelectorAll: () => [], innerHTML: ''}, 'result-state': {}};
  const ctx = {document: {getElementById: id => nodes[id] || {}}, location: {href:'http://localhost/',origin:'http://localhost'}, URL};
  const source = fs.readFileSync(require.resolve('../web/app.js'),'utf8').split('  boot().catch(error => {')[0];
  vm.runInNewContext(source+'  globalThis.ui = {state, renderComparison, taskState};\n})();',ctx);
  const report = {platform:'TAOBAO_FAMILY', display_price:{amount_minor:699900},
    add_evidence:{selection_frame_ref:'a'.repeat(32),spec:null,quantity:null,dispatch:'uncertain'},
    offers:[{text:'超级立减71元；已享优惠',verification:'image_verified',application:'applied',applied_in:'detail_display',amount_minor:7100,threshold_minor:0}],
    offer_issues:[{reason:'image_text_unavailable'}],offer_unknowns:['支付条件未知']};
  const task = {id:'task-2',status:'COMPLETED',context:{guided:report,platform_reports:{source:report}},
    result:{result_kind:'GUIDED_SHOPPING',quote_status:'incomplete'}};
  ctx.ui.state.task=task;ctx.ui.renderComparison();
  assert.match(nodes['result-state'].textContent,/核价未完成/);
  assert.match(ctx.ui.taskState(task),/核价未完成/);
  assert.match(nodes['comparison-content'].innerHTML,/6999.00/);
  assert.match(nodes['comparison-content'].innerHTML,/不重复扣减/);
  assert.doesNotMatch(nodes['comparison-content'].innerHTML,/null|成功回执待核实|发现优惠证据冲突/);
  delete task.result.quote_status;
  report.cart_frame_ref='b'.repeat(32);report.cart={target_total_minor:699900};
  ctx.ui.renderComparison();
  assert.match(nodes['result-state'].textContent,/核价已完成/);
  assert.doesNotMatch(ctx.ui.taskState(task),/核价未完成/);
});

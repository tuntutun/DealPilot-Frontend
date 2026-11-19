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

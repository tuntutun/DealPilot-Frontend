const test = require('node:test');
const assert = require('node:assert/strict');
const {validate, render} = require('../web/handoff-supplement');
test('supplements validate limits without losing existing picks', () => {
  const file = {name: 'reference.png', type: 'image/png', size: 200};
  const items = validate([file]);
  assert.equal(items.length, 1);
  assert.throws(() => validate([{...file, type:'image/svg+xml'}], items), /PNG/);
  assert.throws(() => validate(Array(7).fill(file), items), /7/);
  assert.equal(items.length, 1);
});
test('uploaded names are escaped, paused state disables controls, policy is visible', () => {
  const html = render([{file: {name:'<img onerror=bad()>'}}], {busy:true});
  assert.ok(!html.includes('<img onerror'));
  assert.match(html, /disabled/);
  assert.match(html, /失败最多重试 2 次/);
  assert.match(html, /不会清零次数/);
});

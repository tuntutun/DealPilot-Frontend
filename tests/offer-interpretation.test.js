const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const C = require('../web/conversation-results');
const report = require('./fixtures/offer-interpretation-087.json');
const fixture = () => C.purchase({source:structuredClone(report),platform:'JD',purchase:structuredClone(report.purchase)});

test('real cart conclusion is first, with the saved total and saving once',()=>{
  const value=fixture(), html=C.renderConclusion(value);
  assert.ok(html.indexOf('本单已优惠') < html.indexOf('还能怎么省'));
  assert.ok(html.indexOf('6998.00') < html.indexOf('还能怎么省'));
  assert.match(html,/本单已优惠 ¥500\.00/);
  assert.doesNotMatch(html,/¥6498|¥5978|478京豆/);
  assert.equal(value.interpretation.sources.filter(s=>s.reward?.unit==='京豆').length,1);
  assert.match(html,/参考抵扣价值 ¥2\.39/);
  assert.match(html,/不计入本单省钱/);
  assert.match(html,/<details class="interpretation-source"/);
  assert.match(html,/data-reveal-key="interpretation:/);
  assert.doesNotMatch(html,/其他观测原文|仍需核实.*京豆具体数量/);
});
test('model commentary cannot make a stale or unverified amount look verified',()=>{
  for(const patch of [{status:'pending'},{amount_minor:600000},{evidence_ref:'other'}]){
    const value=fixture(); Object.assign(value.baseline,patch);
    const html=C.renderConclusion(value);
    assert.match(html,/当前勾选合计<\/span><strong>待核实/);
    assert.doesNotMatch(html,/本单已优惠 ¥500/);
  }
});
test('identity mismatch precedes conditional offers, membership remains undecided',()=>{
  const value=fixture(); value.interpretation.identity={status:'mismatch',reason:'17 Max / 17 Ultra'};
  const html=C.renderConclusion(value);
  assert.ok(html.indexOf('商品可能不一致')<html.indexOf('还能怎么省'));
  assert.match(html,/详情页权益暂不套用/);
  assert.match(html,/暂不能判断是否值得开通或几单回本/);
});
test('model and original strings cannot execute markup or source URLs',()=>{
  const value=fixture(); value.interpretation.rows[0].description='<img src=x onerror=alert(1)>';
  value.interpretation.rules.push({title:'bad',url:'javascript:alert(1)'});
  const html=C.renderConclusion(value);
  assert.match(html,/&lt;img/); assert.doesNotMatch(html,/<img|javascript:|href="javascript/);
});
test('legacy records preserve their existing renderer, and the mobile page opts into conclusions',()=>{
  const value=fixture(); delete value.interpretation;
  assert.equal(C.renderConclusion(value),''); assert.match(C.renderPolicies(value),/优惠明细/);
  const app=fs.readFileSync(require.resolve('../web/mobile-app.js'),'utf8');
  assert.match(app,/C\.renderConclusion\(benefitPurchase\(q\)\)/);
});

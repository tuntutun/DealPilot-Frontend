const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const C = require('../web/conversation-results');
const report = require('./fixtures/offer-interpretation-087.json');
const fixture = () => C.purchase({source:structuredClone(report),platform:'JD',purchase:structuredClone(report.purchase)});

test('real cart conclusion is first, with the saved total and saving once',()=>{
  const value=fixture(), html=C.renderConclusion(value);
  assert.ok(html.indexOf('本单已省') < html.indexOf('还能怎么省'));
  assert.ok(html.indexOf('6998.00') < html.indexOf('还能怎么省'));
  assert.match(html,/conclusion-saving[^>]*data-reveal-text="¥500\.00"/);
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
    assert.match(html,/待结算合计<\/span><strong>待核实/);
    assert.doesNotMatch(html,/conclusion-saving[^>]*data-reveal-text="¥500/);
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

test('membership acquisition is grouped from cited evidence without moving existing-member coupons',()=>{
  const value=fixture();
  value.interpretation.sources=[{id:'new-member',text:'开通PLUS可享本单优惠500'},{id:'existing-member',text:'PLUS会员专享券 满100减10'}];
  value.interpretation.rows=[{section:'opportunities',title:'本单再享优惠',source_ids:['new-member']},{section:'opportunities',title:'PLUS会员专享券',source_ids:['existing-member']}];
  const html=C.renderConclusion(value),membership=html.indexOf('需要开会员吗');
  assert.ok(html.indexOf('本单再享优惠')>membership);
  assert.ok(html.indexOf('PLUS会员专享券')<membership);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const C = require('../web/conversation-results');
const report = require('./fixtures/offer-interpretation-087.json');
const fixture = () => C.purchase({source:structuredClone(report),platform:'JD',purchase:structuredClone(report.purchase)});

test('real cart conclusion is first, with the saved total and saving once',()=>{
  const value=fixture(), html=C.renderConclusion(value);
  assert.ok(html.indexOf('本单已省') < html.indexOf('其他优惠待确认'));
  assert.ok(html.indexOf('6998.00') < html.indexOf('其他优惠待确认'));
  assert.match(html,/conclusion-saving[^>]*data-reveal-text="¥500\.00"/);
  assert.doesNotMatch(html,/¥6498|¥5978|478京豆/);
  assert.equal(value.interpretation.sources.filter(s=>s.reward?.unit==='京豆').length,1);
  assert.match(html,/参考抵扣 ¥2\.39/);
  assert.doesNotMatch(html,/本单已省[^<]*2\.39/);
  assert.doesNotMatch(html,/interpretation-source|查看原文|原文与取证/);
  assert.match(html,/data-reveal-key="interpretation:/);
  assert.doesNotMatch(html,/其他观测原文|仍需核实.*京豆具体数量/);
});
test('editorial commentary cannot make an unverified cart total look verified',()=>{
  for(const patch of [{status:'pending'},{amount_minor:null},{evidence_ref:''}]){
    const value=fixture(); Object.assign(value.baseline,patch);
    const html=C.renderConclusion(value);
    assert.match(html,/当前购物车合计<\/span><strong>待核价/);
    assert.doesNotMatch(html,/conclusion-saving[^>]*data-reveal-text="¥500/);
  }
});
test('identity mismatch precedes conditional offers, membership remains undecided',()=>{
  const value=fixture(); value.interpretation.identity={status:'mismatch',reason:'17 Max / 17 Ultra'};
  const html=C.renderConclusion(value);
  assert.ok(html.indexOf('商品与购物车可能不一致')<html.indexOf('其他优惠待确认'));
  assert.match(html,/暂不合并计算/);
  assert.doesNotMatch(html,/会员优惠|暂不能判断是否值得开通或几单回本/);
});
test('model and original strings cannot execute markup or source URLs',()=>{
  const value=fixture(); value.interpretation.rows[0].description='<img src=x onerror=alert(1)>';
  value.interpretation.rules.push({title:'bad',url:'javascript:alert(1)'});
  const html=C.renderConclusion(value);
  assert.match(html,/&lt;img/); assert.doesNotMatch(html,/<img|javascript:|href="javascript/);
});
test('legacy records use the same conclusion surface without waiting for editorial output',()=>{
  const value=fixture(); delete value.interpretation;
  assert.match(C.renderConclusion(value),/offer-conclusion/); assert.match(C.renderConclusion(value),/6998\.00/); assert.doesNotMatch(C.renderConclusion(value),/查看原文|interpretation-source/);
  const app=fs.readFileSync(require.resolve('../web/mobile-app.js'),'utf8');
  assert.match(app,/C\.renderConclusion\(value\)/);
});

test('membership acquisition is grouped from cited evidence without moving existing-member coupons',()=>{
  const value=fixture();
  value.interpretation.sources=[{id:'new-member',text:'开通PLUS可享本单优惠500'},{id:'existing-member',text:'PLUS会员专享券 满100减10'}];
  value.interpretation.rows=[{section:'opportunities',title:'本单再享优惠',source_ids:['new-member']},{section:'opportunities',title:'PLUS会员专享券',source_ids:['existing-member']}];
  const html=C.renderConclusion(value),membership=html.indexOf('会员优惠');
  assert.ok(html.indexOf('本单再享优惠')>membership);
  assert.ok(html.indexOf('PLUS会员专享券')<membership);
});


test('empty result roles never create template sections or disclose original evidence',()=>{
  for(const state of ['ready','pending','fallback']){
    const value=fixture();Object.assign(value.interpretation,{state,rows:[],membership:'尚未核实会员费用'});
    const html=C.renderConclusion(value);
    assert.match(html,/6998\.00/);
    assert.doesNotMatch(html,/interpretation-section|interpretation-source|查看原文|截图|会员费用|优惠解读暂不可用/);
  }
});
test('identical editorial rows collapse while distinct qualifications survive',()=>{
  const value=fixture(),row={section:'opportunities',source_ids:['one'],title:'满100减10',description:'满100减10；仅限新客',condition:'仅限新客'};
  value.interpretation.rows=[row,{...row,source_ids:['duplicate']},{...row,source_ids:['different'],description:'满100减10；仅限会员',condition:'仅限会员'}];
  const html=C.renderConclusion(value);
  assert.equal((html.match(/class="interpretation-row"/g)||[]).length,2);
  assert.equal((html.match(/data-reveal-text="仅限新客"/g)||[]).length,1);
  assert.match(html,/仅限会员/);
});
test('reward simplification preserves exclusions and does not invent an arrival date',()=>{
  const value=fixture();value.interpretation.sources=[{id:'beans',reward:{quantity:203,unit:'京豆',quantity_basis:'up_to',direction:'earned',status:'conditional'}}];
  value.interpretation.rows=[{section:'rewards',source_ids:['beans'],title:'返京豆',description:'最高可返203京豆，特殊渠道不参与',condition:''}];
  const html=C.renderConclusion(value);
  assert.match(html,/最高返 203 京豆/);assert.match(html,/特殊渠道不参与/);
  assert.doesNotMatch(html,/订单完成后返还|已到账/);
});

test('structured historical rewards keep their unit literal and cart deductions are not opportunities',()=>{
  const value={baseline:{status:'verified',amount_minor:47000,evidence_ref:'cart'},cart_promotions:{items:[{text:'满300减30',status:'threshold_met',applied_minor:3000}]},
    offer_ledger:[{fact_id:'r',label:'积分',source_text:'最高返2积分(奖励)',verification:'image_verified',evidence_ref:'r',benefit_type:'points',reward:{quantity:2,unit:'积分(奖励)',direction:'earned',quantity_basis:'up_to'}}]};
  const html=C.renderConclusion(value);
  assert.match(html,/470\.00/);assert.match(html,/最高返 2 积分\(奖励\)/);
  assert.doesNotMatch(html,/满300减30|其他优惠待确认|440\.00/);
});

test('a stale editorial role cannot hide or replace the independently verified current total',()=>{
  for(const patch of [{amount_minor:600000},{evidence_ref:'old-cart'}]){
    const value=fixture();Object.assign(value.interpretation.baseline,patch);
    const html=C.renderConclusion(value);
    assert.match(html,/当前购物车合计<\/span><strong>¥6998\.00/);
    assert.doesNotMatch(html,/conclusion-saving[^>]*data-reveal-text="¥500/);
    assert.match(html,/金额待核/);
  }
});

test('one return-coupon promise with OCR and scope disagreement is displayed once without losing its waiting period',()=>{
  const value=fixture();value.interpretation.sources=['a','b'].map(id=>({id,product:'同一商品',verification:'image_verified',application:'conditional',reward:{status:'conditional',direction:'unknown'}}));
  const a={section:'rewards',source_ids:['a'],title:'满30元返5元券',condition:'滿30元返5元券实付满30元；收货后8天返溝30-5元券；先到先得'};
  const b={...a,source_ids:['b'],condition:'「满30元返5元券实付30元；收货后 8天返满30-5元券；先到先得'};
  value.interpretation.rows=[a,b];let html=C.renderConclusion(value);
  assert.equal((html.match(/class="interpretation-row"/g)||[]).length,1);assert.match(html,/8天/);assert.match(html,/适用范围待确认/);
  value.interpretation.rows=[a,{...b,condition:b.condition.replace('8天','9天')}];html=C.renderConclusion(value);
  assert.equal((html.match(/class="interpretation-row"/g)||[]).length,2);
});
test('0.5.100 subsidy rows keep the page wording and amounts while eligibility is unconfirmed',()=>{
  const real=require('./fixtures/offer-subsidy-100.json');
  const value=C.purchase({source:structuredClone(real),platform:'TAOBAO_FAMILY',purchase:structuredClone(real.purchase)});
  const html=C.renderConclusion(value);
  assert.match(html,/国家补贴待确认/);
  assert.match(html,/页面显示：领取国家补贴15%；领国家补贴省50\.85/);
  assert.match(html,/领取资格、实际减免及叠加条件待确认/);
  assert.equal((html.replace(/<[^>]+>/g,' ').match(/国家补贴待确认/g)||[]).length,1);
  assert.doesNotMatch(html,/政府补贴待确认/);
});

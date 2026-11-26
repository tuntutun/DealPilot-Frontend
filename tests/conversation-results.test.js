const test = require('node:test');
const assert = require('node:assert/strict');
const Results = require('../web/conversation-results');
const Model = require('../web/mobile-model');

test('conversation lists all read policies with their conditions without embedding screenshots',()=>{
  const ledger=Array.from({length:5},(_,index)=>({fact_id:'fact-'+index,label:'优惠 '+index,kind:'SHOP_COUPON',source_text:'满 '+(index+1)+' 件可用',condition:'满 '+(index+1)+' 件可用',verification:'image_verified',evidence_refs:['a'.repeat(32)]}));
  const html=Results.renderPolicies({offer_ledger:ledger});assert.equal((html.match(/class="policy-row/g)||[]).length,5);
  for(let index=0;index<5;index++)assert.match(html,new RegExp('满 '+(index+1)+' 件可用'));
  assert.doesNotMatch(html,/<img|screen-|另有/);
});

test('conversation inherits proven coupon dedup and keeps nonstacking restrictions visible',()=>{
  const task=require('./fixtures/offer-rules-48b9.json'),row=Model.purchase(task)[0],value=Results.purchase(row),before=JSON.stringify(task);
  const html=Results.renderPolicies(value);assert.equal((html.match(/class="policy-row/g)||[]).length,1);
  assert.match(html,/不可叠加/);assert.match(html,/天猫积分/);assert.match(html,/范围有分歧/);assert.equal(JSON.stringify(task),before);
});

test('reward and outgoing redemption preserve decimal text without cash conversion',()=>{
  const value={benefits:[{fact_id:'redeem',benefit_type:'coin_redemption',label:'积分抵扣',source_text:'积分可抵259.99元',condition:'积分足够时可抵259.99元',reward:{direction:'redemption'},verification:'image_verified',evidence_refs:['a'.repeat(32)]}]};
  const html=Results.renderPolicies(value);assert.match(html,/259\.99元/);assert.match(html,/抵扣条件待核实/);assert.doesNotMatch(html,/25999元|已到账/);
});

test('horizontal touch respects direction and boundaries while vertical reading stays on the same page',()=>{
  assert.equal(Results.swipeIndex(0,2,-120,15,390),1);assert.equal(Results.swipeIndex(1,2,100,10,390),0);
  assert.equal(Results.swipeIndex(0,2,100,10,390),0);assert.equal(Results.swipeIndex(1,2,-100,10,390),1);
  assert.equal(Results.swipeIndex(0,2,-60,110,390),0);assert.equal(Results.swipeIndex(0,2,-30,2,390),0);
});

test('repeated identities do not create duplicate reconciliation keys',()=>{
  const value={benefits:[{fact_id:'same',label:'积分奖励',benefit_type:'points',source_text:'预计100积分',reward:{quantity:100,unit:'积分',quantity_basis:'estimated'}}],offer_ledger:[{fact_id:'same',label:'积分奖励',benefit_type:'points',source_text:'预计100积分',reward:{quantity:100,unit:'积分',quantity_basis:'estimated'}}]};
  const rows=Results.policies(value);assert.equal(rows.length,1);assert.equal(new Set(rows.map(row=>row.key)).size,rows.length);
});

test('saved Taobao observations remain visible even when the verified ledger is empty',()=>{
  const source=require('./fixtures/observed-offers-076.json');
  const value={...source.purchase,observation_source:source};
  const rows=Results.observedRows(value),html=Results.renderPolicies(value);
  assert.equal(source.purchase.offer_ledger.length,0);
  assert.match(html,/超级立减75元/);assert.match(html,/新品礼金/);
  assert.match(html,/9\.58元起/);assert.match(html,/待核实/);
  assert.equal(rows.filter(r=>r.text.includes('超级立减75元')).length,1);
  assert.doesNotMatch(html,/not_visible_in_saved_image/);
});
test('cart promotions and reward observations retain decimals, minimums and conflicting conditions',()=>{
  const value={observation_source:{offer_issues:[{text:'京豆可抵2.59元'},{text:'京豆可抵2.59元'},{text:'积分可抵259.99元起'}]},cart_promotions:{items:[{text:'满300减50'},{text:'满500减50'},{text:'国补15%，最高1500元'}],discount_summary:[{text:'已优惠50元'}]}};
  const rows=Results.observedRows(value), html=Results.renderPolicies(value);
  assert.equal(rows.length,6);assert.match(html,/259\.99元起/);assert.match(html,/国补15%/);assert.match(html,/满300减50/);assert.match(html,/满500减50/);
  assert.doesNotMatch(html,/25999元|已到账/);
});

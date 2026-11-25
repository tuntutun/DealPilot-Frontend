const test = require('node:test');
const assert = require('node:assert/strict');
const {render, benefits, renderBenefits} = require('../web/purchase-summary');
test('verified baseline stays visible when reward details are missing', () => {
  const html=render({baseline:{label:'按当前选择购买',status:'verified',amount_minor:599900,evidence_ref:'cart',product:'手机'},
    benefits:[{text:'预计599积分'}],missing_information:[{field:'积分条件',blocks_cart_quote:false}]});
  assert.match(html,/¥5999.00/);
  assert.match(html,/已核实购物车价/);
  assert.match(html,/不抵扣本次现金支出/);
  assert.match(html,/不影响已核实/);
});
test('conditional opportunity cannot display or rank a claimed price', () => {
  const html=render({baseline:{status:'pending',amount_minor:599900},opportunities:[{label:'<img onerror=bad()>',
    amount_minor:549900,status:'verified',condition:'需符合补贴资格',missing:['当前账户资格']}]});
  assert.doesNotMatch(html,/¥5999|5499|<img/);
  assert.match(html,/条件待核实/);
  assert.match(html,/&lt;img/);
});

test('user basket labels total and item detail separately', () => {
  const html = render({baseline:{status:'verified',amount_minor:88000,evidence_ref:'fresh',
    label:'你勾选的待结算商品合计',price_basis:'user_selected_cart_total',selected_count:2,
    items:[{title:'商品 <A>',spec:'白色',quantity:1}],item_details_complete:false,observing:true}});
  assert.match(html,/已核实待结算合计/);
  assert.match(html,/商品 &lt;A&gt;/);
  assert.match(html,/部分商品明细尚未读全/);
  assert.doesNotMatch(html,/当前只勾选本次商品/);
});

test('cart threshold reductions are listed beside the total, never subtracted again', () => {
  const html = render({baseline:{status:'verified',amount_minor:47000,evidence_ref:'cart',
    label:'你勾选的待结算商品合计',price_basis:'user_selected_cart_total',selected_count:2,items:[]},
    cart_promotions:{status:'recorded',discount_total_minor:3000,items:[
      {text:'店铺满减 每满300减30 已减30',status:'threshold_met',every:true,threshold_minor:30000,reduction_minor:3000,applied_minor:3000},
      {text:'跨店满减 <b>满500减50</b>',status:'threshold_not_met',threshold_minor:50000,reduction_minor:5000,gap_minor:3000,gap_saving_minor:5000}]}});
  assert.match(html,/¥470.00/);
  assert.match(html,/购物车满减/);
  assert.match(html,/每满 ¥300.00 减 ¥30.00 · 已减 ¥30.00/);
  assert.match(html,/还差 ¥30.00 可减 ¥50.00/);
  assert.match(html,/已满足[\s\S]*未满足/);
  assert.match(html,/共优惠 ¥30.00，已包含在上方合计中/);
  assert.match(html,/&lt;b&gt;/);
  assert.doesNotMatch(html,/¥440.00/);
});

test('no cart promotion block without recorded reductions', () => {
  const html = render({baseline:{status:'verified',amount_minor:100,evidence_ref:'cart'},cart_promotions:{status:'none_visible',items:[]}});
  assert.doesNotMatch(html,/购物车满减/);
});

const beanReward = () => ({fact_id:'jd-beans',kind:'COINS',benefit_type:'points',verification:'image_verified',
  label:'最高返539京豆',source_text:'返京豆 京东购物返京豆，订单完成后最高可返539京豆。特殊渠道订单不参与，以订单实际返豆为准。',
  amount_minor:5390,evidence_refs:['dc2f1c94d8ce4acc92624007d78b557a'],
  reward:{quantity:539,unit:'京豆',quantity_basis:'up_to',status:'conditional',condition:'订单完成后返还，特殊渠道订单不参与',
    expiry_text:null,redemption_text:null,cash_equivalent_minor:null,evidence_refs:['dc2f1c94d8ce4acc92624007d78b557a']}});

test('actual maximum 539 beans stays conditional and separate from the cash total', () => {
  const benefit=beanReward();
  const html=render({baseline:{status:'verified',amount_minor:1078800,evidence_ref:'cart'},benefits:[benefit],offer_ledger:[benefit]});
  assert.match(html,/最高 539 京豆/);
  assert.match(html,/满足条件后获得/);
  assert.match(html,/订单完成后返还，特殊渠道订单不参与/);
  assert.match(html,/有效期<\/dt><dd>尚未读到/);
  assert.match(html,/使用 \/ 抵扣规则<\/dt><dd>尚未读到/);
  assert.match(html,/截图引用：dc2f1c94d8ce4acc92624007d78b557a/);
  assert.match(html,/¥10788\.00/);
  assert.doesNotMatch(html,/已到账|¥53\.90|¥5\.39|10782\.61/);
  assert.equal(benefits({benefits:[benefit],offer_ledger:[benefit]}).length,1);
});

test('legacy benefit text remains visible without invented quantity, expiry or cash equivalent', () => {
  const html=renderBenefits({offer_ledger:[{kind:'COINS',text:'订单完成最高返539京豆，以订单实际返豆为准',amount_minor:5390,state:'AUTO_APPLIED'}]});
  assert.match(html,/最高返539京豆/);
  assert.match(html,/尚未读到可确认的数量与单位/);
  assert.match(html,/到账情况待核实/);
  assert.doesNotMatch(html,/已到账|¥|永久有效|现金等值/);
});

test('only explicit credited reward with evidence may show credited status', () => {
  const item=beanReward();item.reward.status='credited';
  assert.doesNotMatch(renderBenefits({benefits:[item]}),/已到账/,'a maximum promise is not a posted reward');
  item.reward.quantity_basis='stated';
  assert.match(renderBenefits({benefits:[item]}),/已到账/);
  item.verification='unconfirmed';
  assert.doesNotMatch(renderBenefits({benefits:[item]}),/已到账/);
  item.verification='image_verified';item.evidence_refs=[];item.reward.evidence_refs=[];
  assert.doesNotMatch(renderBenefits({benefits:[item]}),/已到账/);
});

test('reward text, rules, units and source refs are escaped in both presentations', () => {
  const attack='<img src=x onerror=alert(1)>',item=beanReward();
  item.label=attack;item.source_text=attack;item.reward.unit=attack;item.reward.condition=attack;
  item.reward.expiry_text=attack;item.reward.redemption_text=attack;item.reward.evidence_refs=[attack];
  for(const compact of [false,true]){
    const html=renderBenefits({benefits:[item]},{compact});
    assert.doesNotMatch(html,/<img/);assert.match(html,/&lt;img/);
  }
});

test('compact preview prioritizes points and keeps unknown quantities explicit in detail', () => {
  const point=beanReward();point.reward.quantity=null;
  const rows=[{text:'白条24期息费5折',benefit_type:'financing_benefit'},point,{text:'赠送保护壳',benefit_type:'gift'}];
  const html=renderBenefits({benefits:rows},{compact:true});
  assert.ok(html.indexOf('最高返539京豆')<html.indexOf('白条24期'));
  assert.match(html,/另有 1 项权益/);
  assert.doesNotMatch(html,/¥|539 京豆/);
});

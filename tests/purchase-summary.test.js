const test = require('node:test');
const assert = require('node:assert/strict');
const {render} = require('../web/purchase-summary');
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

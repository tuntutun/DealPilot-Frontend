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

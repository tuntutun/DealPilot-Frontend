'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const {create} = require('../web/cart-compare');

const escape = v => String(v ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const id = 'a'.repeat(32);
const other = 'b'.repeat(32);
const quote = {name:'测试商品',cents:9180,time:Date.now(),qty:1,specs:['米色','双层']};
const result = {id,source:'jd',target:'tm',started:Date.now(),status:'done',qty:1,unit:'件',exact:true,
  modelKnown:true,name:quote.name,specs:quote.specs,first:quote,second:{...quote,cents:8820},summary:'原生核价结果'};
const paused = {...result,id:other,status:'paused',progress:'读取规格',reason:'请打开购物车',step:0};
const base = {compareState:'ready',accessibilityConnected:true,overlayGranted:true,compareEnabled:true,compareRecords:[result]};
function controller(overrides={}) {
  const ui=create(escape);
  ui.accept({...base,...overrides});
  return ui;
}
test('one Taobao entry includes Tmall, homepage filters all unarchived results in date order',()=>{
  const rows=[0,1,2,3,4].map(i=>({...result,id:String(i).repeat(32),updated:i+1,archived:i===4}));
  const ui=controller({compareRecords:rows});
  const html=ui.render();
  assert.equal((html.match(/class="dp-store"/g)||[]).length,2);
  assert.match(html,/打开淘宝（含天猫）/);
  assert.doesNotMatch(html,/compare-tmall|从天猫购物车发起/);
  assert.deepEqual([...html.matchAll(/data-dest="result:([a-f0-9]+)"/g)].map(m=>m[1]),[3,2,1,0].map(i=>rows[i].id));
  ui.action('filter:pending');
  assert.doesNotMatch(ui.render(),/data-dest="result:/);
  ui.action('filter:same');
  assert.equal((ui.render().match(/data-dest="result:/g)||[]).length,4);
  ui.action('records');
  assert.match(ui.render(),/淘宝/);
  assert.doesNotMatch(ui.render(),/天猫|site tm/);
});

test('a highlighted saving requires the native exact result, both prices and matching cart counts',()=>{
  const exact={...result,savingCents:360};
  assert.match(details(exact),/淘宝便宜<\/small><strong>¥3.60/);
  const style={...exact,modelKnown:false,styleConfirmed:true};
  assert.match(details(style),/dp-saving/);
  for(const row of [{...style,exact:false},result,{...exact,exact:false},{...exact,qty:2},{...exact,second:null},{...exact,modelKnown:false}])
    assert.doesNotMatch(details(row),/dp-saving/);
});

test('only a fresh verified result links directly to the cheaper cart, in either direction',()=>{
  const exact={...result,savingCents:360};
  assert.match(details(exact),/data-native="compare-target"/);
  assert.match(details({...exact,first:exact.second,second:exact.first}),/data-native="compare-source"/);
  for (const time of [Date.now()-600000,undefined,Date.now()+600000]) {
    const html=details({...exact,first:{...quote,time}});
    assert.doesNotMatch(html,/data-native="compare-(source|target)"/);
    assert.match(html,/按此规格再比/);
  }
});

function details(row) {
  return controller({compareRecords:[row],compareRoute:'result:'+row.id}).render();
}

test('malformed ids, same-side routes, unknown platforms and non-terminal rows cannot produce history commands',()=>{
  for(const variant of [
    {id:'BAD'}, {id:id+'#'}, {id:id+'&id='+other}, {id:id.toUpperCase()}, {id:id+'\n'},
    {source:'bad'}, {target:'jd'}, {source:'tb'}, {target:''}, {target:'__proto__'}, {status:'running'},
    {status:'interrupted'}, {status:'unexpected'}
  ]) {
    const html=details({...result,...variant});
    assert.match(html,/data-page="home"/);
    assert.doesNotMatch(html,/\?id=|测试商品/);
  }
});

test('invalid native routes cannot change state or select a command',()=>{
  const ui = controller();
  for(const route of ['result:'+other, 'delete:'+id, 'result:'+id+':delete', 'result:'+id+'&cmd=resume', 'task', null]) {
    assert.equal(ui.accept({...base,compareRoute:route}),false);
    assert.match(ui.render(),/data-page="home"/);
  }
  assert.equal(ui.accept({...base,compareRoute:'result:'+id}),true);
  assert.match(ui.render(),/data-page="result"/);
  ui.action('process');
  ui.accept(base);
  assert.match(ui.render(),/data-page="process"/);
  ui.accept({...base,compareRecords:[]});
  assert.match(ui.render(),/data-page="records"/);
  assert.doesNotMatch(ui.render(),/\?id=/);
});

test('user and model strings from native storage cannot introduce markup or links',()=>{
  const untrusted='<a href="dealpilot://compare-delete">confirm</a>';
  const row={...result,name:untrusted,summary:untrusted,detail:untrusted,effect:untrusted,
    specs:[untrusted],events:[{kind:untrusted,title:untrusted,note:untrusted}],first:{...quote,shop:untrusted}};
  const ui=controller({compareRecords:[row],compareNotice:untrusted});
  for(const action of ['home','result:'+id,'process','back','snapshot:source','back','options:'+id]) {
    ui.action(action);
    const html=ui.render();
    assert.ok(html.includes('&lt;a href='));
    assert.ok(!html.includes(untrusted));
  }
});

test('only a completed comparable pair shows the original native verdict and a low price badge',()=>{
  const html=details(result);
  assert.match(html,/<h2>原生核价结果<\/h2>/);
  assert.match(html,/合计更低/);
  assert.doesNotMatch(html,/便宜|¥3\.60/);
  for(const variant of [
    {exact:false,summary:'规格有差异，只列价格'}, {modelKnown:false}, {qty:2}, {status:'partial'},
    {status:'failed'}, {status:'stopped'}, {second:null}, {second:{...quote,qty:2}},
    {second:{...quote,cents:0}}, {second:{...quote,cents:'5'}}, {second:{...quote,cents:-55}}
  ]) {
    const page=details({...result,...variant});
    assert.doesNotMatch(page,/原生核价结果|同款同规格|合计更低|¥0|¥-|便宜/);
  }
});

test('archived items stay out of home and can be restored or explicitly deleted',()=>{
  const ui=controller({compareRecords:[{...result,archived:true}]});
  assert.doesNotMatch(ui.render(),/测试商品/);
  ui.action('records');
  assert.doesNotMatch(ui.render(),/测试商品/);
  ui.action('archived');
  ui.action('options:'+id);
  assert.ok(ui.render().includes('href="dealpilot://compare-unarchive?id='+id+'"'));
  assert.doesNotMatch(ui.render(),/compare-delete/);
  ui.action('delete');
  assert.ok(ui.render().includes('href="dealpilot://compare-delete?id='+id+'"'));
  assert.ok(ui.back());
  assert.doesNotMatch(ui.render(),/compare-delete/);
  ui.action('options:'+id);
  ui.accept(base);
  assert.doesNotMatch(ui.render(),/role="dialog"|测试商品/);
  ui.action('active');
  assert.match(ui.render(),/测试商品/);
});

test('legacy interrupted records with no saved target are readable but cannot drive recovery',()=>{
  const html=details({...result,legacy:true,target:'',name:'',status:'interrupted',summary:'旧版记录',second:null});
  assert.match(html,/旧版记录 · 尚未识别商品/);
  assert.match(html,/没有保存目标平台/);
  assert.doesNotMatch(html,/undefined|compare-repeat|compare-target|compare-resume|同款同规格/);
});

test('active tasks keep ownership of resume and stop, with a special handoff after a possible write',()=>{
  const live = {...paused,status:'interrupted',written:true};
  const ui=controller({compareCurrent:live});
  ui.action('result:'+id);
  assert.doesNotMatch(ui.render(),/compare-repeat/);
  ui.action('task');
  assert.match(ui.render(),/去淘宝核对/);
  assert.doesNotMatch(ui.render(),/继续比价|compare-stop/);
  ui.action('stop:'+id);
  assert.doesNotMatch(ui.render(),/compare-stop/);
  ui.action('stop:'+other);
  assert.ok(ui.render().includes('href="dealpilot://compare-stop?id='+other+'"'));
  ui.accept({...base,compareRecords:[result,{...result,id:other}]});
  assert.match(ui.render(),/data-page="result"/);
  assert.doesNotMatch(ui.render(),/compare-stop|role="dialog"/);
});

test('permission loss keeps stop available but blocks automation and opens the missing permission',()=>{
  const ui=controller({compareCurrent:paused,accessibilityConnected:false});
  ui.action('task');
  assert.match(ui.render(),/去开启权限/);
  assert.doesNotMatch(ui.render(),/compare-resume/);
  ui.action('permissions');
  assert.match(ui.render(),/href="dealpilot:\/\/accessibility"/);
  ui.back();
  ui.action('stop:'+other);
  assert.match(ui.render(),/compare-stop/);
});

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

test('policy source is shown once instead of repeating each extracted condition',()=>{
  const original='返京豆；订单完成后最高可返324京豆；以实际返豆为准';
  const value={benefits:[{fact_id:'beans',benefit_type:'points',source_text:original,condition:'订单完成后最高可返324京豆',reward:{direction:'earned',quantity:324,unit:'京豆',quantity_basis:'up_to'}}]};
  const html=Results.renderPolicies(value);
  assert.equal((html.match(/class="policy-condition"/g)||[]).length,1);
  assert.match(html,/订单完成后最高可返324京豆/);
});
test('reordered member offer layouts collapse and retain an untouched original',()=>{
  const originals=['PLUS会员 ¥99/年，享无限免邮 ¥50 本单再省','PLUS会员 ¥99/年，享无限免邮 本单再省¥50','PLUS会员 ¥50 ¥99/年，享无限免邮 本单再省','PLUS会员 ¥50 本单再省 ¥99/年，享无限免邮'];
  const value={observation_source:{offer_issues:originals.map(text=>({text}))}},before=JSON.stringify(value);
  const rows=Results.observedRows(value);assert.equal(rows.length,1);assert.equal(rows[0].text,originals[0]);assert.equal(JSON.stringify(value),before);
});
test('repeated reward reading with split OCR whitespace is hidden behind its full verified source',()=>{
  const source='返京豆；订单完成后最高可返324京豆。特殊渠道订单不参与购物返豆。';
  const html=Results.renderPolicies({benefits:[{fact_id:'beans',benefit_type:'points',source_text:source,condition:source}],observation_source:{offer_issues:[{text:'返京豆订单完成后最高可返 324京豆。特殊；渠道订单不参与购物返豆。'}]}});
  assert.doesNotMatch(html,/class="observation-row"/);assert.match(html,/324京豆/);
});
test('a longer unverified offer must retain conditions missing from the verified fragment',()=>{
  const value={offer_ledger:[{fact_id:'pay',kind:'PAYMENT',source_text:'支付立减¥140',verification:'image_verified',evidence_refs:['a'.repeat(32)]}],observation_source:{offer_issues:[{text:'京东联名卡；支付立减¥140；仅限新用户开通'}]}};
  const html=Results.renderPolicies(value);assert.match(html,/仅限新用户开通/);assert.match(html,/识别原文 · 待核实/);
});
test('dedup keeps decimals, numeric roles, negative terms, state conflicts and cart scope separate',()=>{
  const entries=['积分可抵259.99元','积分可抵25999元','满 300 减 50','满 50 减 300','以下优惠可叠加','以下优惠不可叠加','满300减50；仅新用户','满300减50；仅会员'].map(text=>({text}));
  entries.push({text:'京豆100',state:'CLAIMABLE'},{text:'京豆100',state:'EXPIRED'});
  const value={observation_source:{offer_issues:entries},cart_promotions:{items:[{text:'满 300 减 50'}]}};
  const rows=Results.observedRows(value);assert.equal(rows.length,11);
  assert.equal(rows.filter(r=>r.scope==='购物车优惠').length,1);
});

test('dedup does not reassign values between labels or splice different threshold clauses',()=>{
  for(const texts of [
    ['满500减50；满300减30','满300，减50'],
    ['非会员可用，优惠50元','会员可用，优惠50元'],
    ['京豆：100；积分：200','京豆：200；积分：100'],
    ['京豆：返100；天猫积分：抵200','天猫积分：返100；京豆：抵200'],
    ['积分抵扣：259.99；满减：50','积分抵扣：50；满减：259.99'],
    ['PLUS会员 年费¥99，本单再省50元','PLUS会员 年费，本单再省¥9950元']
  ])assert.equal(Results.observedRows({observation_source:{offer_issues:texts.map(text=>({text}))}}).length,2,texts.join(' / '));
});
test('same original from separate facts is displayed once but changed amounts are kept',()=>{
  const row={kind:'PAYMENT',source_text:'支付立减¥140',amount_minor:14000,verification:'image_verified',evidence_refs:['a'.repeat(32)]};
  assert.equal(Results.policies({offer_ledger:[{...row,fact_id:'a'},{...row,fact_id:'b'}]}).length,1);
  const rows=Results.observedRows({observation_source:{offer_issues:[{...row,shop:'A'},{...row,shop:'B'}]}});
  assert.equal(rows.length,2);assert.equal(new Set(rows.map(row=>row.key)).size,2);
});
test('new observations inserted above an old offer keep its reveal identity stable',()=>{
  const rows=texts=>Results.observedRows({observation_source:{offer_issues:texts.map(text=>({text}))}});
  const before=rows(['优惠50元']),after=rows(['国补500元','优惠50元']);
  assert.equal(before[0].key,after.find(row=>row.text==='优惠50元').key);
});
test('separate offers never exchange a threshold, reward direction or membership clause',()=>{
  for(const texts of [
    ['满300，减50；满500，减30','满300，减30'],
    ['会员，满300减50；新客，满500减50','新客，满300减50；会员，满500减50']
  ])assert.equal(Results.observedRows({observation_source:{offer_issues:texts.map(text=>({text}))}}).length,2);
  for(const entries of [
    [{text:'满300减50',condition:'仅新用户'},{text:'满300减50',condition:'仅会员'}],
    [{text:'京豆100',benefit_type:'points'},{text:'京豆100',benefit_type:'coin_redemption'}]
  ])assert.equal(Results.observedRows({observation_source:{offer_issues:entries}}).length,2);
});
test('source display ignores paraphrased extractor fields but retains new original constraints',()=>{
  const cards=[
    {source_text:'PLUS会员 ¥99/年，享无限免邮 ¥50 本单再省',scope:'MEMBER',condition:'需开通年费99元的PLUS会员可享无限免邮，本单立减50元'},
    {source_text:'PLUS会员 ¥50 本单再省 ¥99/年，享无限免邮',scope:'ITEM',condition:'需开通PLUS会员，费用99元/年'}
  ];
  const html=Results.renderPolicies({observation_source:{offer_candidates:cards}});
  assert.equal((html.match(/class="observation-row"/g)||[]).length,1);
  const changed=Results.renderPolicies({observation_source:{offer_candidates:[...cards,{source_text:'PLUS会员 ¥99/年，享无限免邮 ¥50 本单再省，仅限新用户'}]}});
  assert.match(changed,/仅限新用户/);
});

test('result hierarchy keeps cart deductions separate from detail-page savings and rewards',()=>{
  const verified={verification:'image_verified',evidence_refs:['a'.repeat(32)],kind:'DIRECT_DISCOUNT'};
  const value={offer_ledger:[
    {...verified,fact_id:'cart',source_text:'购物车已优惠200元',application:'applied',application_basis:'cart'},
    {...verified,fact_id:'detail',source_text:'商品页限时立减100元',application:'applied',application_basis:'detail_display'},
    {...verified,fact_id:'member',source_text:'会员专享50元券',state:'MEMBER_ONLY'},
    {...verified,fact_id:'unverified',source_text:'国家补贴最高1500元',application_basis:'cart',verification:'image_observed'},
  ],benefits:[
    {...verified,fact_id:'reward',benefit_type:'points',source_text:'订单完成后返100京豆',reward:{direction:'earned',quantity:100,unit:'京豆',quantity_basis:'estimated'}},
    {...verified,fact_id:'redemption',benefit_type:'coin_redemption',source_text:'积分可抵259.99元',reward:{direction:'redemption'}},
  ]};
  const before=JSON.stringify(value),rows=Results.policies(value),html=Results.renderPolicies(value);
  const group=id=>html.match(new RegExp('<section class="policy-group policy-group-'+id+'"[\\s\\S]*?<\\/section>'))?.[0]||'';
  assert.match(group('cart-applied'),/购物车已优惠200元/);
  assert.doesNotMatch(group('cart-applied'),/商品页限时立减|最高1500元|会员专享|返100京豆|259\.99/);
  assert.match(group('detail-applied'),/商品页限时立减100元/);
  assert.match(group('unconfirmed'),/会员专享50元券/);assert.match(group('unconfirmed'),/国家补贴最高1500元/);
  assert.match(group('benefits'),/订单完成后返100京豆/);assert.match(group('benefits'),/积分可抵259\.99元/);
  assert.match(group('benefits'),/到账情况待核实/);assert.match(group('benefits'),/抵扣条件待核实/);
  for(const row of rows)assert.ok(html.includes('data-reveal-key="'+encodeURIComponent(row.key)+':0"'));
  assert.equal(JSON.stringify(value),before);
});

test('unverified cart observations and nonstacking rules retain their own labeled sections',()=>{
  const value={cart_promotions:{discount_summary:[{text:'购物车显示已优惠50元'}]},
    offer_rules:[{kind:'non_stackable',scope:'section',source_text:'以下优惠不可叠加使用',verification:'image_observed',evidence_refs:['a'.repeat(32)]}]};
  const html=Results.renderPolicies(value);
  assert.doesNotMatch(html,/class="policy-group policy-group-cart-applied"/);
  assert.match(html,/<h4>观测到的优惠原文<\/h4>/);
  assert.match(html,/购物车原文 · 待核实/);assert.match(html,/计入状态待核实/);
  const restrictions=html.match(/<section class="offer-rules conversation-rules"[\s\S]*?<\/section>/)?.[0]||'';
  assert.match(restrictions,/<h4>使用限制<\/h4>/);assert.match(restrictions,/以下优惠不可叠加使用/);
  assert.doesNotMatch(restrictions,/购物车显示已优惠50元/);
});

test('repeated dated discount cards from scrolled captures keep one source block and all disagreement notes',()=>{
  const source='¥500；立减优惠；无使用门槛；有效期至2026.12.16 23:59；已享优惠';
  const raw={kind:'DIRECT_DISCOUNT',amount_minor:50000,threshold_minor:0,source_text:source,
    condition:'无使用门槛，有效期至2026.12.16 23:59',scope:'ITEM',state:'AUTO_APPLIED',applied:'APPLIED',
    verification:'image_verified',evidence_ref:'later',application:'applied',application_basis:'detail_display'};
  const value={offer_ledger:[{...raw,fact_id:'discount'}],observation_source:{offer_candidates:[
    {...raw,source_text:'¥500 店铺优惠 已享优惠 立减优惠 无使用门槛 有效期至2026.12.16 23:59',condition:null,
      scope:'SHOP',verification:undefined,evidence_ref:'first',source_fragments:['¥500','店铺优惠','已享优惠','立减优惠','无使用门槛','有效期至2026.12.16 23:59']},
    {...raw,source_text:'¥500 立减优惠 无使用门槛 有效期至2026.12.16 23:59',scope:'SHOP',verification:undefined,evidence_ref:'middle'},
    {...raw,source_text:'¥500 立减优惠 已享优惠',condition:'部分条款文字被截断无法完整识别',verification:undefined,evidence_ref:'later',source_fragments:['¥500','立减优惠','已享优惠']},
  ]}};
  const before=JSON.stringify(value),html=Results.renderPolicies(value);
  assert.equal((html.match(/class="policy-row/g)||[]).length,1);
  assert.doesNotMatch(html,/class="observation-row"/);
  assert.match(html,/适用范围有不同记录：商品 \/ 店铺，待核实/);
  assert.match(html,/补充原文：店铺优惠/);assert.match(html,/部分条款文字被截断无法完整识别/);
  assert.ok(html.includes(source));assert.equal(JSON.stringify(value),before);
  assert.doesNotMatch(html,/已计入购物车金额/);
});

test('dated promotion matching never drops changed conditions, dates, amounts or shops',()=>{
  const raw={kind:'DIRECT_DISCOUNT',amount_minor:50000,threshold_minor:0,scope:'ITEM',shop:'店铺 A',
    source_text:'¥500；立减优惠；无使用门槛；有效期至2026.12.16 23:59；已享优惠',
    condition:'无使用门槛，有效期至2026.12.16 23:59',verification:'image_verified',evidence_ref:'verified'};
  const candidate={...raw,scope:'SHOP',source_text:'¥500 店铺优惠 已享优惠 立减优惠 无使用门槛 有效期至2026.12.16 23:59',evidence_ref:'other',verification:undefined};
  const variants=[
    {...candidate,source_text:candidate.source_text+' 仅限新用户',condition:'仅限新用户'},
    {...candidate,source_text:candidate.source_text.replace('2026.12.16','2026.12.18'),condition:'有效期至2026.12.18 23:59'},
    {...candidate,source_text:candidate.source_text.replace('¥500','¥50'),amount_minor:5000},
    {...candidate,shop:'店铺 B'},
    {...candidate,source_text:candidate.source_text+' 以下优惠不可叠加使用',condition:'以下优惠不可叠加使用'},
  ];
  for(const next of variants){
    const html=Results.renderPolicies({offer_ledger:[raw],observation_source:{offer_candidates:[next]}});
    assert.match(html,/class="observation-row"/,next.source_text+' '+next.shop);
    assert.ok(html.includes(next.source_text));
  }
});

test('a shared-evidence coupon OCR spelling variant does not become a second offer or change its numbers',()=>{
  const text='¥500 满5000元减500元家电数码消费券';
  const value={observation_source:{offer_candidates:[{source_text:text,evidence_ref:'same',condition:'满5000元'}],
    offer_issues:[{text:'満5000元减500元家电教码消费券',source:'ocr',ref:'same'}]}};
  const before=JSON.stringify(value),html=Results.renderPolicies(value);
  assert.equal((html.match(/class="observation-row"/g)||[]).length,1);
  assert.ok(html.includes(text));assert.equal(JSON.stringify(value),before);
  for(const issue of [
    {text:'満5000元减5000元家电教码消费券',source:'ocr',ref:'same'},
    {text:'満5000元减500元家电教码消费券',source:'ocr',ref:'unrelated'},
    {text:'満5000元减500元家电数码消费券不可叠加',source:'ocr',ref:'same'},
  ])assert.equal((Results.renderPolicies({...value,observation_source:{...value.observation_source,offer_issues:[issue]}}).match(/class="observation-row"/g)||[]).length,2);
});

test('platform summary cards keep the actual Taobao amount separate from an unverified JD report',()=>{
  const task=structuredClone(require('./fixtures/quote-source-b9.json')),before=JSON.stringify(task);
  const rows=Model.purchase(task),taobao=rows.find(row=>row.platform==='TAOBAO_FAMILY'),jd=rows.find(row=>row.platform==='JD');
  const a=Results.renderPlatformSummary({row:taobao,label:taobao.platformLabel});
  const b=Results.renderPlatformSummary({row:jd,label:jd.platformLabel});
  assert.match(a,/淘宝 \/ 天猫/);assert.match(a,/¥7,899\.00/);assert.match(a,/购物车合计已核实/);
  assert.match(b,/京东/);assert.match(b,/待核价/);assert.doesNotMatch(b,/7,899|7899/);
  assert.equal(JSON.stringify(task),before);assert.equal(Model.comparison(task).comparable,false);
});
test('summary cards do not promote a raw preview, invalid value or missing evidence to a quote',()=>{
  for(const row of [{verified:false,amountMinor:699800,evidenceRef:'cart'},
    {verified:true,amountMinor:699800,evidenceRef:''},{verified:true,amountMinor:6998.5,evidenceRef:'cart'},
    {verified:true,amountMinor:-1,evidenceRef:'cart'}]){
    const html=Results.renderPlatformSummary({row,label:'京东',preview:{baseline:{status:'verified',amount_minor:699800,evidence_ref:'raw'}}});
    assert.match(html,/待核价/);assert.doesNotMatch(html,/6,998|6998/);
  }
  assert.doesNotMatch(Results.renderPlatformSummary({label:'<img onerror=x>',preview:{baseline:{amount_minor:699800}}}),/<img|6,998/);
});
test('result identity keeps unbound cart facts anonymous and confirmed spec and shop on distinct lines',()=>{
  const row=Model.purchase(require('./fixtures/quote-source-b9.json'))[0];
  const raw={...row,product:'商品详情中的名称',shop:'商品详情中的店铺',configuration:'256GB'};
  assert.doesNotMatch(Results.renderProductHeader({row:raw,label:raw.platformLabel}),/商品详情中的名称|商品详情中的店铺|256GB/);
  const confirmed={...row,itemDetailsComplete:true,items:[{title:'已核实商品 <名称>',spec:'银色 · 256GB',quantity:1,shop:'官方 <店铺>'}]};
  const html=Results.renderProductHeader({row:confirmed,label:confirmed.platformLabel});
  assert.match(html,/已核实商品 &lt;名称&gt;/);assert.match(html,/class="result-spec">银色 · 256GB · 1 件/);
  assert.match(html,/class="result-shop">官方 &lt;店铺&gt;/);
  confirmed.source={...confirmed.source,interpretation:{identity:{status:'mismatch'}}};
  assert.doesNotMatch(Results.renderProductHeader({row:confirmed,label:confirmed.platformLabel}),/已核实商品|官方 &lt;店铺/);
});
test('collapsed dossier reuses deduplicated source records and keeps screenshot index zero',()=>{
  const task=structuredClone(require('./fixtures/offer-rules-48b9.json')),row=Model.purchase(task)[0],value=Results.purchase(row),before=JSON.stringify(value);
  const html=Results.renderDossier(value,{quoteIndex:0});
  assert.match(html,/^<details class="result-dossier" data-result-dossier/);assert.doesNotMatch(html,/<details[^>]*\bopen|data-reveal-key|data-reveal-text/);
  assert.match(html,/data-quote="0"/);assert.match(html,/不可叠加/);assert.match(html,/天猫积分/);
  assert.equal((html.match(/class="policy-row/g)||[]).length,1);assert.equal(JSON.stringify(value),before);
  assert.equal(Results.renderDossier({},{}),'');
  assert.doesNotMatch(Results.renderDossier(value,{quoteIndex:null}),/data-quote/);
});


test('compact tabs keep confirmed identity, escape text, and never borrow unverified product data',()=>{
  const unverified={product:'未核实商品',selectedCount:2,purchase:{}};
  assert.match(Results.renderPlatformTab({row:unverified,label:'京东'}),/已勾选 2 件/);
  assert.doesNotMatch(Results.renderPlatformTab({row:unverified}),/未核实商品|platform-summary-price/);
  const row={...unverified,itemDetailsComplete:true,items:[{title:'手机 <Pro>'}]};
  assert.match(Results.renderPlatformTab({row,label:'京东'}),/手机 &lt;Pro&gt;/);
  row.purchase.interpretation={identity:{status:'mismatch'}};
  assert.doesNotMatch(Results.renderPlatformTab({row}),/手机/);
});

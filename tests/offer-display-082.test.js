const test=require('node:test');
const assert=require('node:assert/strict');
const Results=require('../web/conversation-results');
const captures=require('./fixtures/offer-display-082.json');
const source='a'.repeat(32);
const cash=overrides=>({kind:'SHOP_COUPON',label:'优惠',benefit_type:'cash_discount',platform:'JD',product:'同一商品',source_text:'满300减50',condition:'满300减50',amount_minor:5000,threshold_minor:30000,scope:'ITEM',state:'CLAIMABLE',verification:'image_verified',evidence_ref:source,...overrides});

test('four saved platform reports collapse repeated policies without altering stored evidence',()=>{
  const before=JSON.stringify(captures);
  const expected={phone_source:3,phone_target:4,band_source:3,band_target:7};
  for(const [name,value] of Object.entries(captures)){
    const rows=Results.policies(value);
    assert.equal(rows.length,expected[name],name);
    assert.equal(new Set(rows.map(row=>row.key)).size,rows.length);
    assert.deepEqual(Results.policies(value),rows,'reopening is stable');
  }
  assert.equal(JSON.stringify(captures),before);
});

test('OCR variants of one reward prefer the clearest saved original and retain all source references',()=>{
  const phone=Results.policies(captures.phone_source).filter(row=>row.kind==='benefit');
  assert.equal(phone.length,1);assert.equal(phone[0].original,'天猫积分购买预计可得799积分');
  assert.equal(phone[0].raw.presentation_fact_ids.length,3);
  assert.equal(phone[0].raw.evidence_refs.length,3);
  const band=Results.policies(captures.band_source).filter(row=>row.kind==='benefit');
  assert.equal(band.length,1);assert.equal(band[0].raw.verification,'image_verified');
  assert.equal(band[0].original,'天猫积分；购买预计可得28积分');
});

test('a complete member card absorbs its repeated layout and unqualified saving fragment',()=>{
  const rows=Results.policies(captures.phone_target).filter(row=>/支付立减/.test(row.original));
  assert.equal(rows.length,1);assert.equal(rows[0].raw.presentation_fact_ids.length,3);
  assert.match(rows[0].original,/免费开通，送PLUS会员等特权/);
  assert.equal(rows[0].status,'入会条件待核实');
});

test('complete bean, financing and subsidy readings keep restrictions and the original price equation',()=>{
  const rows=Results.policies(captures.band_target);
  const beans=rows.filter(row=>/12 京豆/.test(row.title));assert.equal(beans.length,1);assert.match(beans[0].original,/特殊渠道订单不参与/);
  const interest=rows.filter(row=>/国家贴息/.test(row.original));assert.equal(interest.length,1);assert.match(interest[0].original,/白条购买$/);
  const subsidy=rows.filter(row=>/限时立减/.test(row.original));assert.equal(subsidy.length,1);assert.match(subsidy[0].original,/¥289 - 支付优惠¥43.2 - 限时补贴¥1/);
  assert.equal(subsidy[0].raw.presentation_fact_ids.length,2);assert.match(subsidy[0].terms.join('；'),/范围有分歧/);
});

test('equal amounts do not merge different thresholds, scope, state, conditions or stacking rules',()=>{
  for(const changed of [
    {threshold_minor:50000,source_text:'满500减50',condition:'满500减50'},
    {scope:'SHOP'},{state:'EXPIRED'},{stacking:'NOT_STACKABLE'},
    {condition:'仅限新用户'}, {condition:'周末可用'}, {condition:'需指定银行卡支付'}, {condition:'使用支付宝支付'}, {condition:'使用微信支付'},
    {product:'另一商品'},{shop:'另一店铺'},{offer_id:'另一优惠'}
  ]){
    const baseline=cash({stacking:'STACKABLE',shop:'原店铺',offer_id:'原优惠'});
    const value={offer_ledger:[{...baseline,fact_id:'one'},{...baseline,...changed,fact_id:'two'}]};
    assert.equal(Results.policies(value).length,2,JSON.stringify(changed));
  }
});

test('reward directions, quantities and explicit programs stay distinct',()=>{
  const row={fact_id:'earn',benefit_type:'points',source_text:'积分100',reward:{program:'店铺积分',direction:'earned',quantity:100,unit:'积分',quantity_basis:'stated'},verification:'image_verified',evidence_ref:source};
  for(const reward of [{...row.reward,direction:'redemption'},{...row.reward,quantity:1000},{...row.reward,program:'平台积分'}]){
    assert.equal(Results.policies({benefits:[row,{...row,fact_id:'other',reward}]}).length,2);
  }
});

test('ambiguous bare fragments cannot choose between two different offers',()=>{
  const a=cash({fact_id:'a',label:'会员券',source_text:'会员满300减50',condition:'会员满300减50'});
  const b=cash({fact_id:'b',label:'新人券',source_text:'新人满300减50',condition:'新人满300减50'});
  const fragment=cash({fact_id:'c',source_text:'满300减50',condition:'满300减50',state:'UNKNOWN',scope:'UNKNOWN'});
  assert.equal(Results.policies({offer_ledger:[a,b,fragment]}).length,3);
});

test('same-card layout sorting does not move values between membership or threshold clauses',()=>{
  const texts=['会员，满300减50；新客，满500减30；优惠说明','新客，满300减50；会员，满500减30；优惠说明'];
  assert.equal(Results.policies({offer_ledger:texts.map((source_text,index)=>cash({fact_id:String(index),source_text,condition:source_text}))}).length,2);
});

test('OCR comparison requires shared evidence and cannot erase changed decimals or negation',()=>{
  const full={source_text:'积分可以抵扣259.99元，以下优惠不可叠加使用',verification:'image_verified',evidence_ref:source};
  for(const text of ['积分可以抵扣25999元，以下优惠不可叠加使用','积分可以抵扣259.99元，以下优惠可叠加使用']){
    const html=Results.renderPolicies({observation_source:{offer_candidates:[full],offer_issues:[{text,source:'ocr',ref:source}]}});
    assert.equal((html.match(/class="observation-row"/g)||[]).length,2,text);
  }
  const isolated=Results.renderPolicies({observation_source:{offer_candidates:[{source_text:'旧换新补贴购此商品30天内回收旧品享至高¥1000专属补贴',evidence_ref:source}],offer_issues:[{text:'旧按新补贴购此商品30天内回收旧品享至高¥1000专属补贴',source:'ocr',ref:'b'.repeat(32)}]}});
  assert.equal((isolated.match(/class="observation-row"/g)||[]).length,2);
});


test('additional-source suppression retains conflicting state, scope, amount and stacking facts',()=>{
  const baseline=cash({stacking:'STACKABLE'});
  for(const changed of [{scope:'SHOP'},{state:'EXPIRED'},{amount_minor:6000},{threshold_minor:50000},{stacking:'NOT_STACKABLE'},
    {condition:'周末可用'},{condition:'需指定银行卡支付'}]){
    const html=Results.renderPolicies({offer_ledger:[baseline],observation_source:{offer_candidates:[{...baseline,...changed}]}});
    assert.equal((html.match(/class="observation-row"/g)||[]).length,0,JSON.stringify(changed));
    assert.match(html,/observation-disagreement/);
    if(changed.condition)assert.ok(html.includes(changed.condition));
    else assert.match(html,/有不同记录/);
  }
});

test('display-only terms absent from a complete original are never discarded',()=>{
  const base=cash({fact_id:'a',display:{terms:['无额外限制']}});
  const second={...base,fact_id:'b',display:{terms:['周末可用']}};
  const rows=Results.policies({offer_ledger:[base,second]});
  assert.equal(rows.length,2);assert.match(Results.renderPolicies({offer_ledger:[base,second]}),/周末可用/);
});

test('member-card sentence compatibility does not swallow a new time or payment restriction',()=>{
  const original='PLUS会员 ¥99/年，享无限免邮 本单再省¥50';
  for(const condition of ['周末可用','需指定银行卡支付','需开通PLUS会员，费用50元/年，本单立减99元']){
    const html=Results.renderPolicies({offer_ledger:[cash({source_text:original,condition:original})],observation_source:{offer_candidates:[cash({source_text:original,condition})]}});
    assert.equal((html.match(/class="observation-row"/g)||[]).length,0,condition);
    assert.match(html,/observation-disagreement/);assert.ok(html.includes(condition));
  }
});


test('a new original restriction survives even without extracted condition or fragment fields',()=>{
  const primary=cash({source_text:'会员优惠；满300减50；会员可用',condition:undefined});
  for(const source_fragments of [undefined,['会员优惠','满300减50']]){
    const next={source_text:'会员优惠；满300减50；仅周末可用',evidence_ref:source,source_fragments};
    const html=Results.renderPolicies({offer_ledger:[primary],observation_source:{offer_candidates:[next]}});
    assert.match(html,/仅周末可用/);
  }
});

test('different reward programs and credited status cannot inherit one reward heading',()=>{
  const row={benefit_type:'points',source_text:'赠送100积分',verification:'image_verified',evidence_ref:source,reward:{program:'天猫积分',unit:'积分',quantity:100,direction:'earned',quantity_basis:'stated',status:'credited'}};
  for(const reward of [{...row.reward,program:'店铺积分',status:'conditional'},{...row.reward,status:'conditional'},{...row.reward,quantity:0},{...row.reward,cash_equivalent_minor:0},{...row.reward,cash_equivalent_minor:1000}]){
    const html=Results.renderPolicies({benefits:[row],observation_source:{offer_candidates:[{...row,reward}]}});
    assert.equal((html.match(/class="observation-row"/g)||[]).length,1);
  }
});

test('an unbound summary amount cannot be matched to a threshold in a longer offer',()=>{
  const html=Results.renderPolicies({offer_ledger:[cash({source_text:'学生专享优惠，满100元减20元',condition:undefined})],observation_source:{offer_issues:[{text:'学生专享优惠100元'}]}});
  assert.equal((html.match(/class="observation-row"/g)||[]).length,1);assert.match(html,/学生专享优惠100元/);
});


test('matching card fields cannot bypass a newly supplied qualification',()=>{
  const first=cash({fact_id:'a',source_text:'平台礼金；¥3；无使用门槛',condition:'无使用门槛',amount_minor:300,threshold_minor:0});
  const second={...first,fact_id:'b',condition:'仅周末可用'};
  const value={offer_ledger:[first,second]};assert.equal(Results.policies(value).length,2);assert.match(Results.renderPolicies(value),/仅周末可用/);
});


test('OCR similarity cannot erase a general negative statement',()=>{
  const positive='购物订单确认收货以后购买本商品赠送100积分';
  for(const negative of ['不赠送','未赠送','无赠送','非赠送']){
    const value={observation_source:{offer_candidates:[{source_text:positive,verification:'image_verified',evidence_ref:source},{source_text:positive.replace('赠送',negative),verification:'image_observed',evidence_ref:source}]}};
    assert.equal(Results.observedRows(value).length,2);assert.ok(Results.renderPolicies(value).includes(negative));
  }
});


test('OCR negation position cannot move from rewards to returns',()=>{
  const prefix='购物订单确认收货以后购买指定本商品';
  const sources=[prefix+'不赠送100积分，可以申请退款',prefix+'赠送100积分，不可以申请退款'];
  const value={observation_source:{offer_candidates:sources.map((source_text,index)=>({source_text,evidence_ref:source,verification:index?'image_observed':'image_verified'}))}};
  assert.equal(Results.observedRows(value).length,2);assert.ok(Results.renderPolicies(value).includes(sources[1]));
});


test('matching rule summaries never hide distinct original terms',()=>{
  const value={offer_rules:[
    {kind:'included_benefits',scope:'section',verification:'image_verified',evidence_ref:source,source_text:'已计入天猫积分抵扣100元'},
    {kind:'included_benefits',scope:'section',verification:'image_verified',evidence_ref:'b'.repeat(32),source_text:'已计入淘金币抵扣20元'},
    {kind:'non_stackable',scope:'section',verification:'image_verified',evidence_ref:source,source_text:'以下店铺优惠不可叠加，会员优惠除外'},
    {kind:'non_stackable',scope:'section',verification:'image_verified',evidence_ref:source,source_text:'以下平台优惠不可叠加，新用户优惠除外'}
  ]};
  const html=Results.renderPolicies(value);for(const rule of value.offer_rules)assert.ok(html.includes(rule.source_text));
});


test('render memo is limited to one snapshot and cannot retain stale mutable input',()=>{
  const row=cash({source_text:'满300减50'}),value={offer_ledger:[row]};
  assert.match(Results.renderPolicies(value),/满300减50/);
  row.source_text='满500减60';row.condition='满500减60';row.amount_minor=6000;row.threshold_minor=50000;
  const next=Results.renderPolicies(value);assert.match(next,/满500减60/);assert.doesNotMatch(next,/满300减50/);
  const invalid={get offer_ledger(){throw new Error('bad snapshot');}};
  assert.throws(()=>Results.renderPolicies(invalid),/bad snapshot/);
  assert.match(Results.renderPolicies(value),/满500减60/);
});

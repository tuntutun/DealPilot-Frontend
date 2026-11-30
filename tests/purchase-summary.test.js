const test = require('node:test');
const assert = require('node:assert/strict');
const {render, benefits, renderBenefits, offerRows, renderOffers, offerRules, rewardReview, offerCapture} = require('../web/purchase-summary');

test('a verified earned quantity resolves its old recovery gap without resolving redemption or crediting',()=>{
  const reward={fact_id:'points',benefit_type:'points',source_text:'天猫积分；购买预计可得749积分',verification:'image_verified',evidence_refs:['first','later'],
    reward:{direction:'earned',quantity:749,unit:'积分',program:'天猫积分',quantity_basis:'estimated',status:'conditional'}};
  const gap={field:'offer_evidence',reason:'reward_observed_unconfirmed',source_text:'积分奖励数值待核',evidence_ref:'first'};
  const included={kind:'included_benefits',source_text:'当前券后价已计入积分、淘金币等权益',evidence_ref:'first'};
  const value={platform:'TAOBAO_FAMILY',benefits:[reward],missing_information:[gap],offer_rules:[included]},before=JSON.stringify(value);
  const review=rewardReview(value);
  assert.equal(review.rows.length,1);assert.equal(review.rows[0].raw.source_text,included.source_text);
  assert.deepEqual(review.missing,[]);assert.equal(JSON.stringify(value),before);
  const html=renderBenefits(value);assert.match(html,/预计 749 天猫积分/);assert.match(html,/满足条件后获得/);assert.doesNotMatch(html,/已到账/);
  for(const change of [
    {benefits:[{...reward,verification:'image_observed'}]},
    {benefits:[{...reward,evidence_refs:['other']}]},
    {benefits:[{...reward,reward:{...reward.reward,quantity:null}}]},
    {benefits:[{...reward,reward:{...reward.reward,direction:'redemption'}}]},
    {benefits:[reward,{...reward,fact_id:'conflict',reward:{...reward.reward,quantity:700}}]},
    {missing_information:[{...gap,source_text:'积分抵扣金额待核'}]},
  ])assert.equal(rewardReview({...value,offer_rules:[],...change}).rows.length,1);
});
test('verified baseline stays visible when reward details are missing', () => {
  const html=render({baseline:{label:'按当前选择购买',status:'verified',amount_minor:599900,evidence_ref:'cart',product:'手机'},
    benefits:[{text:'预计599积分'}],missing_information:[{field:'积分条件',blocks_cart_quote:false}]});
  assert.match(html,/¥5999.00/);
  assert.match(html,/已核实购物车价/);
  assert.match(html,/不抵扣本次现金支出/);
  assert.match(html,/部分条款待核对/);
});
test('conditional opportunity cannot display or rank a claimed price', () => {
  const html=render({baseline:{status:'pending',amount_minor:599900},opportunities:[{label:'<img onerror=bad()>',
    amount_minor:549900,status:'verified',condition:'需符合补贴资格',missing:['当前账户资格']}]});
  assert.doesNotMatch(html,/¥5999|5499|<img/);
  assert.match(html,/适用待核实/);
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
  assert.doesNotMatch(html,/截图引用：|dc2f1c94d8ce4acc92624007d78b557a/);
  assert.deepEqual(benefits({benefits:[benefit]})[0].evidenceRefs,['dc2f1c94d8ce4acc92624007d78b557a']);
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

const repeatFixture = require('./fixtures/offer-summary-3d4f.json').context.guided.purchase;
test('real coupon appears once despite ledger and opportunity and leaves raw terms folded', () => {
  const rows=offerRows(repeatFixture),preview=renderOffers(repeatFixture,{compact:true}),detail=renderOffers(repeatFixture);
  assert.equal(rows.length,1);
  assert.equal(rows[0].group,'conditional');
  assert.equal((preview.match(/满100减20元店铺优惠券/g)||[]).length,1);
  assert.match(preview,/<p class="offer-rule-text">此处店铺优惠不可叠加；适用范围以该区域原文为准。<\/p>/);
  assert.doesNotMatch(preview,/not_visible|image_verified|25aca12f|已领取|已含在合计/);
  assert.equal((detail.match(/class="offer-detail"/g)||[]).length,1);
  assert.equal(detail.split(repeatFixture.offer_ledger[0].source_text).length-1,1);
  assert.equal((detail.match(/部分条款待核对/g)||[]).length,1);
  assert.doesNotMatch(detail,/offer_image_support|not_visible_in_saved_image|截图引用：/);
});

test('equal amounts and even equal labels do not collapse independently identified offers', () => {
  const row=repeatFixture.offer_ledger[0];
  assert.equal(offerRows({offer_ledger:[{...row,fact_id:'one'},{...row,fact_id:'two'}]}).length,2);
});

test('page application and an unverified claim cannot be presented as cart-applied', () => {
  const row={...repeatFixture.offer_ledger[0],application:'applied',application_basis:'detail_display'};
  let html=renderOffers({offer_ledger:[row]});
  assert.match(html,/商品页已享/);assert.doesNotMatch(html,/已计入当前价|已含在合计中/);
  row.application_basis='cart';row.verification='image_observed';
  html=renderOffers({offer_ledger:[row]});
  assert.match(html,/优惠待核实/);assert.doesNotMatch(html,/已计入当前价|已含在合计中/);
  row.verification='image_verified';row.evidence_ref=null;row.evidence_refs=[];
  assert.doesNotMatch(renderOffers({offer_ledger:[row]}),/已含在合计中/);
});

test('new display terms stay short while distinct source variants and source images are retained', () => {
  const row={...repeatFixture.offer_ledger[0],display:{title:'店铺券 <20元>',terms:['满100可用','不可叠加使用']},
    source_variants:[{text:'另一页完整条款 <script>bad</script>',evidence_refs:['second']}],evidence_regions:[{ref:'third',bounds:[0,0,20,20]}]};
  const refs=[];
  const html=renderOffers({offer_ledger:[row]},{renderEvidence:(ref,label)=>{refs.push(ref);return '<span>'+label+'</span>';}});
  assert.match(html,/店铺券 &lt;20元&gt;/);assert.match(html,/&lt;script&gt;bad/);assert.doesNotMatch(html,/<script>/);
  assert.deepEqual([...new Set(refs)],[row.evidence_ref,'third','second']);
  assert.match(html,/<details class="offer-source">[\s\S]*另一页完整条款/);
});

test('a coupon checkout entry is shown as a condition and never proof of payment or receipt', () => {
  const html=render({baseline:{status:'verified',amount_minor:10900,evidence_ref:'cart',price_basis:'user_selected_cart_total',
    checkout_label:'领券结算(1)',checkout_condition:'平台显示领券结算，领取条件以结算页面为准。'}});
  assert.match(html,/¥109.00/);assert.match(html,/平台显示领券结算，领取条件以结算页面为准/);
  assert.doesNotMatch(html,/已付款|已领取|领取成功/);
});

const rulesFixture=require('./fixtures/offer-rules-48b9.json').context.guided.purchase;
const memberFixture=require('./fixtures/member-card-5882.json');
const b9Fixture=require('./fixtures/offer-dedup-b9.json');
const b9Rewards=()=>structuredClone(b9Fixture.benefits);
const b9Direct=()=>structuredClone(b9Fixture.offer_ledger.filter(row=>row.kind==='DIRECT_DISCOUNT'&&row.amount_minor===30000));
test('real old b9 displays one Tmall reward, one 300 offer and one estimate with all sources',()=>{
  const before=JSON.stringify(b9Fixture),rewards=benefits(b9Fixture),offers=offerRows(b9Fixture),rules=offerRules(b9Fixture);
  assert.equal(b9Fixture.benefits.length,2);assert.equal(b9Fixture.offer_ledger.length,7);
  assert.equal(rewards.length,1);assert.equal(rewards[0].amount,'预计 789 天猫积分');
  assert.equal(rewards[0].state,'满足条件后获得');assert.equal(rewards[0].credited,false);
  assert.deepEqual(rewards[0].raw.scope_variants,['ITEM','PLATFORM']);assert.equal(rewards[0].raw.scope_conflict,true);
  assert.equal(rewards[0].evidenceRefs.length,2);assert.equal(rewards[0].raw.evidence_regions.length,2);
  assert.ok(rewards[0].raw.source_variants.some(row=>row.source_text.includes('天猫积枳分')));
  assert.equal(offers.length,3);const direct=offers.find(row=>row.raw.amount_minor===30000);
  assert.equal(direct.status,'商品页已享');assert.equal(direct.raw.application_basis,'detail_display');
  assert.deepEqual(direct.details,['单件可用','无使用门槛','限时优惠']);
  assert.equal(direct.raw.presentation_fact_ids.length,3);assert.equal(direct.raw.evidence_refs.length,2);
  assert.equal(direct.raw.evidence_regions.length,3);assert.equal(rules.length,2);
  const estimate=rules.find(row=>row.kind==='price_estimate');
  assert.equal(estimate.raw.evidence_refs.length,2);assert.equal(estimate.raw.evidence_regions.length,2);
  assert.ok(estimate.raw.source_variants.some(row=>row.source_text.endsWith('详情惰>')));
  const compact=renderOffers(b9Fixture,{compact:true}),html=render(b9Fixture);
  assert.equal((compact.match(/超级立减300元/g)||[]).length,1);
  assert.equal((compact.match(/预计 789 天猫积分/g)||[]).length,1);
  assert.equal((compact.match(/系统根据可享活动 \/ 优惠的预估值/g)||[]).length,1);
  assert.match(compact,/适用范围有分歧/);assert.doesNotMatch(compact,/已到账|已含在合计中/);
  assert.match(html,/7899\.00/);assert.doesNotMatch(html,/7599\.00|789\.00/);
  assert.equal(JSON.stringify(b9Fixture),before);
});
test('Tmall reward matching rejects different terms, identities, direction and reward metadata',()=>{
  const changes=[row=>{row.platform='JD';},row=>{row.product='其他商品';},row=>{row.shop='另一店铺';},row=>{row.scope='SHOP';},
    row=>{row.reward.quantity=790;},row=>{row.reward.unit='京豆';},row=>{row.reward.direction='redemption';},
    row=>{row.reward.quantity_basis='up_to';},row=>{row.reward.status='credited';},row=>{row.reward.program='店铺积分';},
    row=>{row.reward.expiry_text='有效期7天';},row=>{row.reward.redemption_text='满100可用';},row=>{row.reward.cash_equivalent_minor=789;},
    row=>{row.condition+='；会员专享';},row=>{row.source_text+='；仅限会员';},row=>{row.reward.condition+='；限新客';},
    row=>{row.source_variants[0].condition+='；有效期7天';},row=>{row.source_fragments.push('88VIP专享');},
    row=>{row.state='MEMBER_ONLY';},row=>{row.eligibility='unavailable';},row=>{row.source_variants[0].state='MEMBER_ONLY';},
    row=>{row.source_variants[0].reward={...row.reward,program:'店铺积分'};},row=>{row.verification='unconfirmed';},
    row=>{row.amount_minor=789;},row=>{row.source_text=row.source_text.replace('天猫积枳分','天猫积木分');}];
  for(const change of changes){const rows=b9Rewards();change(rows[1]);assert.equal(benefits({benefits:rows}).length,2,String(change));}
  const rows=b9Rewards();rows[1].source_text='购买预计可得789积分';
  assert.equal(benefits({benefits:rows}).length,2,'unbranded equal quantities do not identify one reward');
});
test('reward duplicates across the benefits and ledger entry points keep one merged view',()=>{
  const [a,b]=b9Rewards();
  assert.equal(benefits({benefits:[a],offer_ledger:[a,b]}).length,1);
  assert.equal(benefits({benefits:[b],offer_ledger:[a,b]})[0].amount,'预计 789 天猫积分');
});
test('direct offer matching retains different qualification sets and numeric metadata',()=>{
  const changes=[row=>{row.condition+='；满1000元可用';},row=>{row.source_text+='；有效期至2026.12.31';},
    row=>{row.source_fragments.push('88VIP专享');},row=>{row.source_variants[0].condition+='；限领2张';},
    row=>{row.condition=row.condition.replace('单件可用','两件可用');},row=>{row.threshold_minor=10000;},
    row=>{row.amount_minor=30100;},row=>{row.percent_off=3;},row=>{row.scope='SHOP';},row=>{row.shop='另一店铺';},
    row=>{row.product='另一商品';},row=>{row.platform='JD';},row=>{row.state='MEMBER_ONLY';},
    row=>{row.state='EXPIRED';},row=>{row.available=false;},row=>{row.verification='image_observed';},
    row=>{row.source_variants[0].amount_minor=50000;},row=>{row.source_variants[0].threshold_minor=50100;},
    row=>{row.source_text=row.source_text.replace('¥300','¥301');}];
  for(const change of changes){const [a,b]=b9Direct();change(b);assert.equal(offerRows({offer_ledger:[a,b]}).length,2,String(change));}
});
test('bare direct title joins only one compatible complete group regardless of row order',()=>{
  const [a,b,summary]=b9Direct(),other=structuredClone(a);other.fact_id='different-qualified-offer';other.condition+='；仅限新客';
  assert.equal(offerRows({offer_ledger:[summary,b,a]}).length,1);
  const ambiguous=offerRows({offer_ledger:[summary,a,b,other]});
  assert.equal(ambiguous.length,3);assert.ok(ambiguous.some(row=>row.id===summary.fact_id));
  const different=structuredClone(summary);different.threshold_minor=10000;
  assert.equal(offerRows({offer_ledger:[a,b,different]}).length,2);
});
test('explicit conditional conflicts downgrade a merged direct offer and a title cannot establish cart application',()=>{
  const [a,b,summary]=b9Direct();a.application='conditional';a.applied='CONDITIONAL';
  let rows=offerRows({offer_ledger:[a,b,summary]});assert.equal(rows.length,1);
  assert.equal(rows[0].group,'conditional');assert.equal(rows[0].raw.application_basis,'unconfirmed');
  assert.ok(rows[0].raw.source_variants.some(row=>row.application==='applied'));
  const regular=b9Direct();Object.assign(regular[2],{application:'applied',application_basis:'cart',applied_in:'cart'});
  rows=offerRows({offer_ledger:regular});assert.equal(rows.length,1);assert.equal(rows[0].status,'商品页已享');
  assert.equal(rows[0].raw.application_basis,'detail_display');
  Object.assign(regular[0],{application:'applied',application_basis:'cart',applied_in:'cart'});
  rows=offerRows({offer_ledger:regular});assert.equal(rows.length,1);assert.equal(rows[0].status,'已含在合计中');
  assert.equal(rows[0].raw.application_basis,'cart','a complete verified cart-applied row retains its stronger evidence');
});
test('estimate template matching requires the same scope and exact no-number disclaimer',()=>{
  const originals=b9Fixture.offer_rules.filter(row=>row.kind==='price_estimate');
  const changes=[row=>{row.scope='section';},row=>{row.scope_label='其他面板';},row=>{row.applies_to_text='会员优惠';},
    row=>{row.source_text+='，限会员';},row=>{row.source_text=row.source_text.replace('预估值','最终价格');},
    row=>{row.source_text=row.source_text.replace('预估值','预估值300元');},row=>{row.source_text=row.source_text.replace('可亨','可用');},
    row=>{row.verification='unconfirmed';}];
  for(const change of changes){const rows=structuredClone(originals);change(rows[1]);assert.equal(offerRules({offer_rules:rows}).length,2,String(change));}
});
test('actual old 5882 renders one member card and one expected Tmall reward without rewriting history',()=>{
  const before=JSON.stringify(memberFixture),rows=offerRows(memberFixture);
  assert.equal(memberFixture.offer_ledger.length,3);
  assert.equal(rows.length,1);assert.equal(rows[0].group,'conditional');
  assert.equal(rows[0].status,'入会条件待核实');assert.match(rows[0].title,/5元会员店铺优惠券/);
  assert.ok(rows[0].details.includes('入会后可亨'));
  assert.equal(rows[0].raw.scope,'SHOP');assert.ok(!rows[0].scopeNote);
  assert.deepEqual(new Set(rows[0].raw.presentation_fact_ids),new Set(memberFixture.opportunities.map(row=>row.id)));
  const bounds=new Set(rows[0].raw.evidence_regions.map(row=>JSON.stringify(row.bounds)));
  assert.equal(bounds.size,2);
  const reward=benefits(memberFixture);assert.equal(reward.length,1);
  assert.equal(reward[0].amount,'预计 999 天猫积分');assert.equal(reward[0].evidenceRefs.length,2);
  const preview=renderOffers(memberFixture,{compact:true}),detail=render(memberFixture);
  assert.equal((preview.match(/class="offer-top"/g)||[]).length,1);
  assert.match(preview,/入会条件待核实/);assert.match(preview,/预计 999 天猫积分/);
  assert.match(detail,/等待核价/);assert.doesNotMatch(preview,/已到账|已含在合计中/);
  assert.doesNotMatch(preview,/尚未读到天猫积分/);
  assert.equal(JSON.stringify(memberFixture),before);
});

test('member-card compatibility requires same saved card, membership, amounts and complete terms',()=>{
  const mutateText=(row,old,next)=>{
    for(const key of ['text','source_text','condition'])row[key]=row[key].replaceAll(old,next);
    row.source_fragments=row.source_fragments.map(value=>value.replaceAll(old,next));row.source_variants=[];
  };
  const changes=[row=>{row.evidence_ref='other';},row=>{row.evidence_bounds=[70,2000,1211,2200];},
    row=>{row.evidence_bounds=[0,0,1220,2600];},
    row=>{row.coordinate_space='normalized';},row=>{row.state='CLAIMABLE';},row=>{row.verification='image_observed';},
    row=>{row.shop='other';},row=>{row.product='other';},row=>{row.offer_id='other';},row=>{row.scope='ITEM';},
    row=>{row.amount_minor=501;},row=>{row.threshold_minor=502;},row=>{row.stacking='STACKABLE';},
    row=>{row.available=false;},row=>{row.source_fragments=[];},row=>{row.condition+='；仅限新用户';},
    row=>{row.source_variants[0].condition+='；有效期至2026.12.31';},
    row=>mutateText(row,'¥5','¥6'),row=>mutateText(row,'限领1张','限领2张'),
    row=>mutateText(row,'入会后可亨','非会员可享'),row=>mutateText(row,'满5.01可用','满5.02可用')];
  for(const change of changes){const p=structuredClone(memberFixture);change(p.offer_ledger[1]);assert.equal(offerRows(p).length,2);}
});

test('one overlapping member card preserves contradictory application without promoting saving',()=>{
  const p=structuredClone(memberFixture);
  Object.assign(p.offer_ledger[1],{application:'applied',application_basis:'cart',applied_in:'cart'});
  const rows=offerRows(p);assert.equal(rows.length,1);assert.equal(rows[0].raw.application_basis,'unconfirmed');
  assert.equal(rows[0].group,'conditional');assert.ok(rows[0].raw.source_variants.some(row=>row.application==='applied'));
  assert.doesNotMatch(renderOffers(p,{compact:true}),/已含在合计中/);
});

test('unaltered old 48b9 presents the same full coupon once while preserving both scopes and sources', () => {
  const before=JSON.stringify(rulesFixture),rows=offerRows(rulesFixture);
  assert.equal(rulesFixture.offer_ledger.length,2,'fixture remains the original two-fact report');
  assert.equal(rows.length,1);assert.equal(rows[0].group,'conditional');
  assert.deepEqual(rows[0].raw.scope_variants,['ITEM','SHOP']);assert.equal(rows[0].raw.scope,'UNKNOWN');
  assert.deepEqual(new Set(rows[0].raw.evidence_refs),new Set(rulesFixture.offer_ledger.map(row=>row.evidence_ref)));
  assert.deepEqual(new Set(rows[0].raw.presentation_fact_ids),new Set(rulesFixture.offer_ledger.map(row=>row.fact_id)));
  for(const old of rulesFixture.offer_ledger)assert.ok(rows[0].raw.source_variants.some(row=>row.source_text===old.source_text));
  const preview=renderOffers(rulesFixture,{compact:true}),detail=renderOffers(rulesFixture);
  assert.equal((preview.match(/class="offer-top"/g)||[]).length,1);
  assert.equal((detail.match(/class="offer-detail"/g)||[]).length,1);
  assert.match(preview,/适用范围有分歧（商品 \/ 店铺），仍需核实/);
  assert.doesNotMatch(preview,/已含在合计中|已领取/);
  assert.equal(JSON.stringify(rulesFixture),before,'presentation must not mutate stored report data');
});

test('legacy compatibility refuses changes to any full qualification, identity or numeric boundary', () => {
  const alterText=(row,from,to)=>{
    for(const key of ['condition','source_text','text'])row[key]=row[key].replaceAll(from,to);
    row.source_fragments=row.source_fragments.map(value=>value.replaceAll(from,to));
    row.source_variants=[];
  };
  const changes=[
    row=>alterText(row,'限领3张','限领1张'),row=>alterText(row,'2026.12.02','2026.12.03'),
    row=>alterText(row,'23:59','23:58'),row=>alterText(row,'满8000可用','满8000可用，仅限会员'),
    row=>alterText(row,'店鋪优惠','会员优惠'),row=>alterText(row,'商品优惠券','会员优惠券'),
    row=>{row.condition+='；仅限新用户';},row=>{row.product='其他型号';},row=>{row.shop='另一家店';},
    row=>{row.source_fragments=[];},row=>{row.verification='image_observed';},row=>{row.threshold_minor=900000;},
    row=>{row.scope='PLATFORM';},row=>{row.source_variants[0].condition+='；仅限指定商品';},
    row=>{row.condition+='；每人1.5份';},row=>{row.offer_id='another-coupon';}
  ];
  for(const change of changes){const p=structuredClone(rulesFixture);change(p.offer_ledger[1]);assert.equal(offerRows(p).length,2);}
  const p=structuredClone(rulesFixture);p.offer_ledger[0].condition+='；每人1.5份';p.offer_ledger[1].condition+='；每人15份';
  assert.equal(offerRows(p).length,2,'decimal punctuation must not disappear from the identity');
});

test('legacy coupon merging cannot promote conflicting application states', () => {
  const p=structuredClone(rulesFixture);Object.assign(p.offer_ledger[1],{application:'applied',application_basis:'cart',applied_in:'cart'});
  const rows=offerRows(p);assert.equal(rows.length,1);assert.equal(rows[0].group,'conditional');
  assert.equal(rows[0].raw.application_basis,'unconfirmed');
  assert.doesNotMatch(renderOffers(p,{compact:true}),/已含在合计中|已计入当前价/);
});

test('actual 48b9 restriction is visible without opening a card and retains both observed sources', () => {
  const rules=offerRules(rulesFixture),html=renderOffers(rulesFixture,{compact:true});
  assert.equal(rules.length,1);
  assert.match(html,/<p class="offer-rule-text">此处店铺优惠不可叠加；适用范围以该区域原文为准。<\/p>/);
  assert.ok(html.indexOf('offer-rule-text')<html.indexOf('offer-group-conditional'));
  assert.deepEqual(new Set(rules[0].raw.evidence_refs),new Set(['53db163c8a4d49e9af80be0f4da73205','bb14af7633f64345ba152351ed212654']));
  assert.doesNotMatch(html,/所有优惠不可叠加|全部优惠不可叠加/);
});

test('actual generic coin caption remains a named uncertainty, never a reward or a negative assertion', () => {
  const review=rewardReview(rulesFixture),html=renderOffers(rulesFixture,{compact:true});
  assert.equal(benefits(rulesFixture).length,0);assert.equal(review.rows.length,1);
  assert.deepEqual(review.rows[0].topics,['淘金币']);assert.deepEqual(review.missing,['天猫积分']);
  assert.match(html,/页面提到淘金币，具体数量和使用方式尚未核实/);
  assert.match(html,/尚未读到天猫积分明细；未读到不等于没有/);
  assert.match(html,/当前券后价己计入您的消费券、红包、购物券、淘金币等权益展/);
  assert.doesNotMatch(html,/没有天猫积分|已到账|1299|1,299|已抵扣.{0,5}淘金币/);
});

test('standalone observed rules do not enter offers, rewards, or change a verified cash total', () => {
  const ref='a'.repeat(32),p={platform:'TAOBAO_FAMILY',baseline:{status:'verified',amount_minor:47000,evidence_ref:'cart'},offer_rules:[
    {id:'rule',kind:'non_stackable',scope_label:'店铺优惠',source_text:'以下优惠不可叠加使用',verification:'image_observed',evidence_refs:[ref]},
    {id:'caption',kind:'included_benefits',source_text:'当前券后价已计入您的消费券、红包、淘金币等权益',verification:'image_observed',evidence_refs:[ref]},
    {id:'estimate',kind:'price_estimate',source_text:'以上优惠为系统根据可享活动优惠的预估值',verification:'image_observed',evidence_refs:[ref]}]};
  assert.equal(offerRows(p).length,0);assert.equal(benefits(p).length,0);
  const html=render(p);assert.match(html,/¥470.00/);assert.match(html,/预估值/);
  assert.match(html,/不能据此确认每项权益的数量或抵扣额/);assert.doesNotMatch(html,/已到账|满足条件后获得/);
});

test('coin redemption has outgoing semantics and branded Tmall points stay earned and conditional', () => {
  const coins={fact_id:'redemption',label:'淘金币抵扣',source_text:'使用500淘金币可抵扣，具体以订单为准',benefit_type:'coin_redemption',verification:'image_verified',evidence_refs:['source'],
    reward:{direction:'redemption',quantity:500,unit:'淘金币',quantity_basis:'stated',status:'credited',redemption_text:'具体以订单为准'}};
  const html=renderBenefits({benefits:[coins]});assert.match(html,/使用 500 淘金币/);assert.match(html,/抵扣条件待核实/);
  assert.doesNotMatch(html,/已到账|满足条件后获得|¥/);assert.match(html,/不重复扣减/);
  coins.reward.quantity_basis='up_to';assert.match(renderBenefits({benefits:[coins]}),/最多使用 500 淘金币/);
  const earned={...coins,fact_id:'points',label:'天猫积分',benefit_type:'points',verification:'image_observed',source_text:'天猫积分购买预计可得1299积分',
    reward:{direction:'earned',program:'天猫积分',quantity:1299,unit:'积分',quantity_basis:'estimated',status:'conditional'}};
  assert.match(renderBenefits({benefits:[earned]}),/预计 1,299 天猫积分/);
  assert.match(renderBenefits({benefits:[earned]}),/满足条件后获得/);
  assert.deepEqual(rewardReview({platform:'TAOBAO_FAMILY',benefits:[earned]}).missing,['淘金币']);
});

test('a display summary cannot hide a restriction preserved in verified source text', () => {
  const p=structuredClone(rulesFixture);p.offer_ledger.forEach(row=>{row.display.terms=['满8000可用'];});
  assert.match(renderOffers(p,{compact:true}),/此处店铺优惠不可叠加/);
  p.offer_ledger.forEach(row=>{row.verification='unconfirmed';});
  assert.equal(offerRules(p).length,0,'unverified old text must not be promoted to an observed rule');
});

test('same section label cannot merge restrictions with different applicability or wording', () => {
  const rule={kind:'non_stackable',scope:'section',scope_label:'店铺优惠',verification:'image_observed',evidence_refs:['source']};
  const p={offer_rules:[{...rule,source_text:'以下商品券不可叠加使用',applies_to_text:'商品券'},
    {...rule,source_text:'以下会员券不可叠加使用',applies_to_text:'会员券'}]};
  assert.equal(offerRules(p).length,2);
  const html=renderOffers(p,{compact:true});assert.match(html,/<p class="offer-rule-context">限定对象：商品券<\/p>/);assert.match(html,/<p class="offer-rule-context">限定对象：会员券<\/p>/);
});

test('old JD complete text cannot establish that every offer tab was captured', () => {
  const p={platform:'JD',offer_coverage:'complete',offer_coverage_note:'已浏览全部页签'};
  assert.equal(offerCapture(p).complete,false);assert.equal(offerCapture(p).tabs.filter(tab=>tab.saved).length,0);
  const html=renderOffers(p,{compact:true});
  for(const name of ['已享受优惠','可再享优惠','开通立享'])assert.match(html,new RegExp(name+'<\\/span><strong class="">未核实'));
  assert.match(html,/未保留逐页签核验记录/);assert.doesNotMatch(html,/已保存|已全部读到/);
});

test('JD tab capture distinguishes saved images, unfinished browsing and missing evidence', () => {
  const p={platform:'JD',offer_capture:{platform:'JD',status:'complete',tabs:[
    {name:'已享受优惠',status:'saved',completed:true,evidence_refs:[]},
    {name:'可再享优惠',status:'saved',completed:false,evidence_refs:['page-a']},
    {name:'开通立享',status:'saved',completed:true,evidence_refs:['page-b']}]}};
  const state=offerCapture(p),refs=[];assert.equal(state.complete,false);
  assert.deepEqual(state.tabs.map(t=>t.saved),[false,true,true]);
  const html=renderOffers(p,{compact:true,renderEvidence:(ref,label)=>{refs.push(ref);return '<span>'+label+'</span>';}});
  assert.match(html,/已享受优惠<\/span><strong class="">未核实/);assert.match(html,/内容未读完/);
  assert.deepEqual(refs,['page-a','page-b']);assert.doesNotMatch(html,/已到账|已含在合计/);
});

test('JD multiple screenshots are counted within their own tab without inflating the three-tab coverage', () => {
  const labels=[],p={platform:'JD',offer_capture:{tabs:[{name:'可再享优惠',status:'saved',completed:false,evidence_refs:['first','first','second']}]}};
  const html=renderOffers(p,{renderEvidence:(ref,label)=>{labels.push([ref,label]);return label;}});
  assert.match(html,/已留存 1\/3 个页签的截图/);assert.match(html,/2 张截图/);assert.match(html,/内容未读完/);
  assert.deepEqual(labels,[['first','可再享优惠 · 第1张截图'],['second','可再享优惠 · 第2张截图']]);
  assert.equal(offerCapture(p).complete,false);
});

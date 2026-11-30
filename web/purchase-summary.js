(function (root) {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const list = value => Array.isArray(value) ? value : [];
  const text = value => typeof value === 'string' ? value.trim() : '';
  const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const canonical = value => text(value).normalize('NFKC').replace(/[\s；;，,。.:：、|>＞]/g, '').toLowerCase();
  const refsFor = row => [...new Set([...list(row.reward?.evidence_refs), ...list(row.evidence_refs), row.evidence_ref, ...list(row.evidence_regions).map(r => r?.ref), ...list(row.source_variants).flatMap(r => [...list(r?.evidence_refs), r?.evidence_ref])].map(text).filter(Boolean))];
  const uniqueValues = rows => [...new Map(rows.map(row=>[JSON.stringify(row),row])).values()];
  function joinedEvidence(rows, first=rows[0]) {
    const originals=rows.flatMap(row=>[row,...list(row.source_variants)]);
    const variants=uniqueValues(originals.map(row=>{const {source_variants,evidence_regions,presentation_fact_ids,...value}=row;return value;}));
    const regions=uniqueValues(originals.flatMap(row=>[...list(row.evidence_regions),...(row.evidence_ref&&list(row.evidence_bounds).length===4?[{ref:row.evidence_ref,bounds:row.evidence_bounds,coordinate_space:row.coordinate_space||'pixels'}]:[])]));
    const scopes=[...new Set(rows.flatMap(row=>[...list(row.scope_variants),row.scope]).filter(value=>value&&value!=='UNKNOWN'))].sort();
    return {...first,evidence_refs:[...new Set(rows.flatMap(refsFor))],source_variants:variants,evidence_regions:regions,
      presentation_fact_ids:[...new Set(rows.flatMap(row=>[row.fact_id,...list(row.presentation_fact_ids)]).filter(Boolean))],
      ...(scopes.length>1?{scope:'UNKNOWN',scope_variants:scopes,scope_conflict:true}:{})};
  }
  const rewardText=value=>text(value).normalize('NFKC').replace(/天猫积枳分/g,'天猫积分').replace(/[\s；;，,。:：、|]/g,'');
  function tmallRewardIdentity(row) {
    const reward=object(row.reward),body=rewardText(row.source_text||row.text);
    if(row.benefit_type!=='points'||row.verification!=='image_verified'||!refsFor(row).length||!text(row.platform)||!text(row.product)
      ||!['ITEM','PLATFORM'].includes(row.scope)||!/^天猫积分购买预计可得\d+积分$/.test(body)
      ||reward.direction!=='earned'||reward.quantity_basis!=='estimated'||reward.status!=='conditional'
      ||!Number.isSafeInteger(reward.quantity)||reward.quantity<0||reward.unit!=='积分'||!['积分','天猫积分'].includes(reward.program))return null;
    const sentence=body.replace(/^天猫积分/,'');
    if(body!==`天猫积分购买预计可得${reward.quantity}积分`)return null;
    // A second source may add a membership/expiry constraint even when the main
    // sentence matches. Every recorded clause must still describe this promise.
    for(const original of [row,...list(row.source_variants)]){
      for(const value of [original.source_text||original.text,original.condition,...list(original.source_fragments),original.reward?.condition]){
        const clause=rewardText(value).replace(/^天猫积分/,'');
        if(clause&&clause!==sentence)return null;
      }
      if(original.reward&&['quantity','unit','quantity_basis','status','direction','expiry_text','redemption_text','cash_equivalent_minor'].some(key=>(original.reward[key]??null)!==(reward[key]??null)))return null;
      if(original.reward?.program&&!['积分','天猫积分'].includes(original.reward.program))return null;
      if(['state','eligibility','claim_status','available'].some(key=>original[key]!=null&&original[key]!==row[key]))return null;
    }
    return JSON.stringify([row.platform,row.product,row.shop??null,row.kind,row.amount_minor??null,row.threshold_minor??null,row.percent_off??null,
      row.offer_id??null,row.stacking??null,row.available??null,row.state??null,row.eligibility??null,row.claim_status??null,
      reward.quantity,reward.unit,reward.direction,reward.quantity_basis,reward.status,
      reward.expiry_text??null,reward.redemption_text??null,reward.cash_equivalent_minor??null,body]);
  }
  function legacyRewards(values) {
    const groups=[],ids=new Set();
    for(const row of values){
      if(row.fact_id&&ids.has(row.fact_id))continue;
      if(row.fact_id)ids.add(row.fact_id);
      const key=tmallRewardIdentity(row),group=key&&groups.find(group=>group.key===key);
      if(group)group.rows.push(row);else groups.push({key,rows:[row]});
    }
    return groups.map(({rows})=>{
      if(rows.length===1)return rows[0];
      const first=rows.find(row=>row.reward.program==='天猫积分')||rows[0],merged=joinedEvidence(rows,first);
      return {...merged,reward:{...first.reward,program:'天猫积分',evidence_refs:merged.evidence_refs}};
    });
  }
  function benefits(purchase) {
    const rows = [], seen = new Set();
    const declaredIds=new Set(list(purchase?.benefits).map(row=>row?.fact_id).filter(Boolean)),declaredRows=new Set(list(purchase?.benefits));
    for (const value of legacyRewards([...list(purchase?.benefits),...list(purchase?.offer_ledger)].map(object))) {
      const declared=declaredRows.has(value)||declaredIds.has(value.fact_id);
      const row = object(value), reward = object(row.reward);
      const source = text(row.source_text) || text(row.text), label = text(row.label);
      const semantics = [source, label, text(row.condition)].join(' ');
      const type = text(row.benefit_type);
      const redemption = type === 'coin_redemption' || reward.direction === 'redemption';
      const points = type === 'points' || !type && (['POINTS', 'COINS'].includes(row.kind) || /积分|京豆|淘金币/.test(semantics));
      if (!declared && type === 'cash_discount') continue;
      if (!declared && !points && !(type && type !== 'cash_discount') && !/返现|返利|返红包|返.{0,8}券|赠品|赠送|息费|贴息/.test(semantics)) continue;
      const refs = [...new Set([...list(reward.evidence_refs).map(text), ...refsFor(row)].filter(Boolean))];
      const key = text(row.fact_id) || [source || label, refs.slice().sort().join(',')].join('|');
      if (seen.has(key) || !source && !label && !text(reward.unit)) continue;
      seen.add(key);
      list(row.presentation_fact_ids).forEach(id=>seen.add(id));
      const quantity = Number.isSafeInteger(reward.quantity) && reward.quantity >= 0 ? reward.quantity : null;
      const unit = text(reward.unit);
      const basis = ['up_to', 'estimated', 'stated'].includes(reward.quantity_basis) ? reward.quantity_basis : 'unknown';
      const credited = !redemption && reward.status === 'credited' && row.verification === 'image_verified' && refs.length > 0 && !['up_to', 'estimated'].includes(basis);
      const conditional = reward.status === 'conditional';
      const state = redemption ? '抵扣条件待核实' : credited ? '已到账' : conditional ? '满足条件后获得' : '到账情况待核实';
      const prefix = redemption ? basis === 'up_to' ? '最多使用 ' : basis === 'estimated' ? '预计使用 ' : '使用 ' : basis === 'up_to' ? '最高 ' : basis === 'estimated' ? '预计 ' : '';
      const program = text(reward.program) || (['积分','天猫积分'].includes(unit) && /天猫积分/.test(semantics) ? '天猫积分' : '');
      const amount = quantity !== null && unit ? prefix + quantity.toLocaleString('zh-CN') + ' ' + (program || unit) : '';
      const title = text(row.display?.title) || label || (source.length <= 28 ? source : '') || (points ? '积分与京豆奖励' : type === 'financing_benefit' ? '分期息费权益' : '其他权益');
      const scopeNote=row.scope_conflict?'适用范围有分歧，仍需核实；这是一项权益的不同页面记录。':'';
      rows.push({raw:row,title, source, type, points, amount, quantity, unit, state, credited, redemption, program,scopeNote,
        condition: text(reward.condition) || text(row.condition), expiry: text(reward.expiry_text), redemptionText: text(reward.redemption_text), evidenceRefs: refs});
    }
    return rows.sort((a, b) => Number(b.points) - Number(a.points));
  }
  function sourceDetails(row, options = {}) {
    const variants = [text(row.source_text) || text(row.text), ...list(row.source_variants).map(v => typeof v === 'string' ? v : text(v?.text) || text(v?.source_text))].filter(Boolean);
    const seen = new Set(), sources = variants.filter(value => {const key=canonical(value);if(seen.has(key))return false;seen.add(key);return true;});
    const images = typeof options.renderEvidence === 'function' ? refsFor(row).map((ref, i) => options.renderEvidence(ref, `来源截图 ${i + 1}`)).join('') : '';
    return `<details class="offer-source"><summary>查看原文与截图</summary>${sources.map(value => `<p class="offer-original">${escape(value)}</p>`).join('') || '<p>原始条款尚未记录</p>'}${images || '<p class="small">'+(refsFor(row).length?'来源截图已随本次记录保存。':'本条记录尚未关联来源截图。')+'</p>'}</details>`;
  }
  function renderBenefits(purchase, options = {}) {
    const compact = options.compact === true, rows = benefits(purchase);
    if (!rows.length) return '';
    const shown = compact ? rows.slice(0, 2) : rows;
    const items = shown.map(row => {
      const title = row.amount || row.title;
      const state = row.redemption || row.points || ['gift','later_reward'].includes(row.type) ? row.state : '适用条件待核实';
      const heading = `<span class="offer-title">${escape(title)}</span><span class="badge ${row.credited ? 'teal' : 'orange'}">${state}</span>`;
      if (compact) return `<div class="benefit-item offer-mini"><div class="benefit-top">${heading}</div>${row.scopeNote?`<p class="offer-scope-note">${escape(row.scopeNote)}</p>`:''}</div>`;
      const condition = row.condition || row.source || '获得条件尚未读到';
      return `<details class="offer-detail benefit-item"><summary><div class="benefit-top">${heading}</div><span class="offer-expand-hint">查看条件与来源</span></summary><div class="offer-expanded">${row.scopeNote?`<p class="offer-scope-note">${escape(row.scopeNote)}</p>`:''}<dl class="benefit-rules"><div><dt>${row.redemption ? '抵扣条件' : '获得条件'}</dt><dd>${escape(condition)}</dd></div>${!row.amount ? '<div><dt>数量</dt><dd>尚未读到可确认的数量与单位</dd></div>' : ''}<div><dt>有效期</dt><dd>${escape(row.expiry || '尚未读到')}</dd></div><div><dt>使用 / 抵扣规则</dt><dd>${escape(row.redemptionText || '尚未读到')}</dd></div></dl>${sourceDetails(row.raw, options)}</div></details>`;
    }).join('');
    return `<section class="purchase-benefits ${compact ? 'benefits-preview' : 'benefits-detail'}" aria-label="积分与其他权益"><div class="benefits-heading"><h4>积分等其他权益</h4><span>${rows.length} 项</span></div>${items}${compact && rows.length > shown.length ? `<p class="benefits-more">另有 ${rows.length - shown.length} 项权益，展开查看。</p>` : ''}<p class="benefits-note">${rows.some(row=>row.redemption)?'权益不另行折现，已计入平台合计的抵扣不重复扣减。':'单独记录，不抵扣本次现金支出。'}</p></section>`;
  }
  // Legacy reports can repeat one coupon after model scope/name changes.
  // Match full terms or the same bounded member card; never rewrite the report.
  const exactTerm=value=>text(value).normalize('NFKC').replace(/鋪/g,'铺').replace(/\s+/g,'');
  function legacyCouponIdentity(row){
    if(row.kind!=='SHOP_COUPON'||row.verification!=='image_verified'||!['SHOP','ITEM'].includes(row.scope)||!refsFor(row).length)return null;
    if(!text(row.product)||!text(row.label)||!text(row.condition)||!list(row.source_fragments).length)return null;
    if(!Number.isSafeInteger(row.amount_minor)||!Number.isSafeInteger(row.threshold_minor)||row.amount_minor<0||row.threshold_minor<0)return null;
    const source=text(row.source_text)||text(row.text),fragments=list(row.source_fragments).map(text);
    const name=fragments.find(value=>/优惠券[（(]限领\d+张[）)]/.test(value));
    const section=fragments.find(value=>/店[铺鋪]优惠/.test(value));
    if(!name||!section||!/有效期至\d+(?:[./-]\d+){2}/.test(source)||!/限领\d+张/.test(source)||!/(?:每满|满)\d+(?:[.,]\d+)*(?:元)?可用/.test(source))return null;
    const originals=list(row.source_variants).flatMap(value=>[value?.condition,value?.source_text||value?.text]);
    const terms=[...new Set([source,row.condition,...fragments,...originals].flatMap(value=>text(value)
      .replace(/(有效期至|(?:每满|满)\d+(?:[.,]\d+)*(?:元)?可用)/g,';$1').split(/[；;\n]/))
      .map(value=>exactTerm(value).replace(/^[,，]+|[,，]+$/g,''))
      .filter(value=>value&&!/^(已[享亨]优惠|领取|立即领取|可领取|去领取)$/.test(value)))].sort();
    return JSON.stringify([row.kind,row.platform||'',exactTerm(row.product),exactTerm(row.shop),row.offer_id||'',
      exactTerm(row.label),exactTerm(name),exactTerm(section),row.amount_minor,row.threshold_minor,row.percent_off??null,row.stacking||'',terms]);
  }
  function memberCardTerms(row){
    if(row.kind!=='SHOP_COUPON'||row.state!=='MEMBER_ONLY'||row.verification!=='image_verified'||row.scope!=='SHOP'||!text(row.condition)||!list(row.source_fragments).length)return null;
    const parts=[row,...list(row.source_variants)].flatMap(value=>[...list(value.source_fragments),value.condition,value.source_text||value.text])
      .flatMap(value=>text(value).replace(/鋪/g,'铺').split(/[；;。\n]/)).map(text).filter(Boolean);
    const names=[...new Set(parts.filter(value=>/^会员店铺优惠[專专]?券[（(]限领\d+张[）)]$/.test(value)).map(exactTerm))];
    if(names.length!==1||!parts.some(value=>/^入会后可[享亨]$/.test(value)))return null;
    const terms=[...new Set(parts.filter(value=>!(/^(已[享亨]优惠|已领取|已领|领取|立即领取|领券|可领取|去领取|已使用|已抵扣|入会)$/.test(value)
      ||/^店铺优惠(?:以下|此处)优惠(?:不可|不能|不支持)叠加使用$/.test(value))).map(exactTerm))].sort();
    return JSON.stringify([names,terms]);
  }
  function sameMemberCard(a,b){
    const terms=memberCardTerms(a);if(!terms||terms!==memberCardTerms(b)||!a.evidence_ref||a.evidence_ref!==b.evidence_ref)return false;
    if(['platform','product','shop','scope','offer_id','benefit_type','amount_minor','threshold_minor','percent_off'].some(key=>(a[key]??null)!==(b[key]??null)))return false;
    if(['amount_minor','threshold_minor'].some(key=>!Number.isSafeInteger(a[key])||a[key]<0))return false;
    if(['stacking','available'].some(key=>![null,undefined,'','UNKNOWN'].includes(a[key])&&![null,undefined,'','UNKNOWN'].includes(b[key])&&a[key]!==b[key]))return false;
    const boxes=[a.evidence_bounds,b.evidence_bounds];
    if([a,b].some(row=>(row.coordinate_space||'pixels')!=='pixels')||boxes.some(box=>!Array.isArray(box)||box.length!==4||!box.every(Number.isSafeInteger)||!(0<=box[0]&&box[0]<box[2]&&0<=box[1]&&box[1]<box[3])))return false;
    const [x,y]=boxes,overlap=Math.max(0,Math.min(x[2],y[2])-Math.max(x[0],y[0]))*Math.max(0,Math.min(x[3],y[3])-Math.max(x[1],y[1]));
    return overlap>=.5*Math.max((x[2]-x[0])*(x[3]-x[1]),(y[2]-y[0])*(y[3]-y[1]));
  }
  const directText=value=>text(value).normalize('NFKC').replace(/級/g,'级').replace(/檻/g,'槛').replace(/已亨优惠/g,'已享优惠').replace(/[^\S\n]+/g,'');
  function directOfferProfile(row){
    if(row.kind!=='DIRECT_DISCOUNT'||row.benefit_type!=='cash_discount'||row.verification!=='image_verified'||!refsFor(row).length
      ||!text(row.platform)||!text(row.product)||!['ITEM','SHOP','PLATFORM'].includes(row.scope)
      ||!Number.isSafeInteger(row.amount_minor)||row.amount_minor<0||['EXPIRED','SOLD_OUT'].includes(row.state)||row.available===false)return null;
    const originals=[row,...list(row.source_variants)],parts=originals.flatMap(value=>[value.source_text||value.text,value.condition,...list(value.source_fragments),...list(value.display?.terms)])
      .flatMap(value=>directText(value).split(/[；;，,。\n]/)).filter(Boolean);
    const names=[...new Set(parts.filter(value=>/^超级立减\d+(?:\.\d{1,2})?元$/.test(value)))];
    if(names.length!==1||!parts.length)return null;
    const name=names[0],amount=Number(name.match(/\d+(?:\.\d+)?/)[0])*100;
    if(!Number.isSafeInteger(amount)||amount!==row.amount_minor)return null;
    const label=directText(row.label).replace(/[（(]已享(?:优惠)?[）)]$/,'');
    if(label&&label!==name)return null;
    if(parts.some(value=>/^[¥￥]\d+(?:\.\d+)?$/.test(value)&&Number(value.slice(1))*100!==amount))return null;
    const terms=[...new Set(parts.filter(value=>value!==name&&!/^开?已享优惠详情A?$/.test(value)&&value!=='已享优惠'&&!/^[¥￥]\d+(?:\.\d+)?$/.test(value)))].sort();
    // Null/zero is equivalent only when this exact offer explicitly says there
    // is no spending threshold. Other numeric conflicts remain separate.
    const threshold=terms.includes('无使用门槛')&&[null,undefined,0].includes(row.threshold_minor)?0:row.threshold_minor??null;
    const states=[...new Set(originals.map(value=>value.state).filter(value=>value&&!['UNKNOWN','AUTO_APPLIED'].includes(value)))].sort();
    if(originals.some(value=>['EXPIRED','SOLD_OUT'].includes(value.state)||value.available===false))return null;
    if(originals.some(value=>['amount_minor','percent_off','platform','product','shop','scope','offer_id'].some(key=>value[key]!=null&&value[key]!==row[key])
      ||value.threshold_minor!=null&&value.threshold_minor!==threshold))return null;
    const key=JSON.stringify([row.platform,row.product,row.shop??null,row.scope,row.offer_id??null,name,amount,row.percent_off??null,row.stacking??null,states]);
    return {key,name,terms,threshold};
  }
  function legacyDirectOffers(values){
    const groups=[],summaries=[];
    for(const row of values){
      const profile=directOfferProfile(row);
      if(profile&&!profile.terms.length){summaries.push({row,profile});continue;}
      const key=profile&&JSON.stringify([profile.key,profile.threshold,profile.terms]);
      const group=key&&groups.find(group=>group.key===key);
      if(group)group.rows.push(row);else groups.push({key,profile,rows:[row]});
    }
    // A bare title supplies no qualification evidence. Attach it only when
    // there is exactly one compatible complete offer in this report.
    for(const {row,profile} of summaries){
      const matches=groups.filter(group=>group.profile&&group.profile.terms.length&&group.profile.key===profile.key
        &&(profile.threshold===null||profile.threshold===group.profile.threshold));
      if(matches.length===1)matches[0].rows.push(row);else groups.push({key:null,profile,rows:[row]});
    }
    return groups.map(({rows,profile})=>{
      if(rows.length===1)return rows[0];
      const complete=rows.filter(row=>directOfferProfile(row)?.terms.length);
      const applied=complete.filter(row=>row.application==='applied'&&['cart','detail_display'].includes(row.application_basis));
      const first=applied.find(row=>row.application_basis==='cart')||applied[0]||complete[0];
      const merged=joinedEvidence(rows,first),originals=rows.flatMap(row=>[row,...list(row.source_variants)]);
      const conflict=originals.some(row=>row.application==='conditional'||row.applied==='CONDITIONAL'||row.eligibility==='unavailable');
      return {...merged,display:{title:profile.name,terms:profile.terms},
        ...(conflict?{application:'observed',application_basis:'unconfirmed',applied_in:'unknown',applied:'UNKNOWN',eligibility:'unconfirmed'}:{})};
    });
  }
  function legacyOfferLedger(values){
    const groups=[];
    for(const value of list(values)){
      const row=object(value),identity=legacyCouponIdentity(row);
      const matches=groups.filter(group=>group.rows.every(old=>sameMemberCard(old,row))||identity&&group.identity===identity&&group.rows.every(old=>old.scope!==row.scope)
        &&group.rows.every(old=>!['EXPIRED','SOLD_OUT'].includes(old.state)&&!['EXPIRED','SOLD_OUT'].includes(row.state)));
      if(matches.length===1)matches[0].rows.push(row);else groups.push({identity,rows:[row]});
    }
    return legacyDirectOffers(groups.map(({rows})=>{
      if(rows.length===1)return rows[0];
      const first=rows.slice().sort((a,b)=>text(b.condition).length-text(a.condition).length)[0],refs=[...new Set(rows.flatMap(refsFor))];
      const variants=rows.flatMap(row=>[row,...list(row.source_variants)]).map(row=>({text:row.text,source_text:row.source_text,condition:row.condition,
        scope:row.scope,state:row.state,stacking:row.stacking,available:row.available,verification:row.verification,application:row.application,application_basis:row.application_basis,applied_in:row.applied_in,
        evidence_ref:row.evidence_ref,evidence_refs:refsFor({...row,source_variants:[]}),evidence_bounds:row.evidence_bounds,coordinate_space:row.coordinate_space}));
      const regions=rows.flatMap(row=>[...list(row.evidence_regions),...(row.evidence_ref&&list(row.evidence_bounds).length===4?[{ref:row.evidence_ref,bounds:row.evidence_bounds,coordinate_space:row.coordinate_space||'pixels'}]:[])]);
      const conflicted=rows.some(row=>['application','application_basis','applied_in','eligibility'].some(key=>row[key]!==first[key]));
      const scopes=[...new Set(rows.map(row=>row.scope))].sort();
      return {...first,evidence_refs:refs,source_variants:variants,evidence_regions:regions,
        ...(scopes.length>1?{scope:'UNKNOWN',scope_variants:scopes,scope_conflict:true}:{}),
        presentation_fact_ids:rows.flatMap(row=>[row.fact_id,...list(row.presentation_fact_ids)]).filter(Boolean),
        ...(conflicted?{application:'observed',application_basis:'unconfirmed',applied_in:'unknown',applied:'UNKNOWN',eligibility:'unconfirmed'}:{})};
    }));
  }
  function offerRows(purchase) {
    const rows=[], ids=new Set(), seen=new Set();
    for (const value of [...legacyOfferLedger(purchase?.offer_ledger), ...list(purchase?.opportunities).map(item => ({...item, fact_id:item.id, opportunity:true}))]) {
      const row=object(value), id=text(row.fact_id), source=text(row.source_text)||text(row.text), label=text(row.label);
      const key=[row.kind||'',row.scope||'',canonical(source||label),canonical(row.condition)].join('|');
      if (id ? ids.has(id) : seen.has(key)) continue;
      if (!source && !label) continue;
      if (id) ids.add(id);else seen.add(key);
      list(row.presentation_fact_ids).forEach(value=>ids.add(value));
      if (benefits({offer_ledger:[row]}).length) continue;
      const verified=row.verification==='image_verified' && refsFor(row).length>0;
      const applied=verified && (['cart','detail_display'].includes(row.application_basis) || row.application==='applied' && ['cart','detail_display'].includes(row.applied_in));
      const basis=row.application_basis||row.applied_in;
      const unavailable=verified && (row.eligibility==='unavailable'||['EXPIRED','SOLD_OUT'].includes(row.state));
      const group=applied?'applied':!unavailable&&(verified||row.opportunity)?'conditional':'pending';
      const status=applied?(basis==='cart'?'已含在合计中':'商品页已享'):unavailable?'当前不可用':group==='conditional'?(row.state==='MEMBER_ONLY'?'入会条件待核实':'适用待核实'):'条款待核实';
      let title=text(row.display?.title)||label;
      if (!title) title=({SHOP_COUPON:'店铺优惠券',PLATFORM_COUPON:'平台优惠券',DIRECT_DISCOUNT:'商品立减',PAYMENT:'支付优惠',SUBSIDY:'补贴优惠'})[row.kind]||'页面优惠';
      if(row.state==='MEMBER_ONLY'&&row.kind==='SHOP_COUPON'&&verified&&Number.isSafeInteger(row.amount_minor)&&row.amount_minor>=0&&!/\d/.test(title.replace(/[（(]限领\d+张[）)]/g,'')))title=(row.amount_minor/100).toFixed(2).replace(/\.?0+$/,'')+'元'+title;
      const terms=list(row.display?.terms).map(text).filter(Boolean);
      const details=terms.length?terms:[...new Set((text(row.condition)||source).split(/[；;\n]/).map(text).filter(value=>value&&canonical(value)!==canonical(title)&&!/^([¥￥]\s*[\d.]+|领取|已[享亨]优惠)$/.test(value)))];
      for(const term of (text(row.condition)||source).split(/[；;\n]/).map(text).filter(value=>/入会后|会员专享/.test(value)))if(!details.some(value=>canonical(value)===canonical(term)))details.push(term);
      const scopes=list(row.scope_variants),scopeNote=row.scope_conflict?(scopes.includes('ITEM')&&scopes.includes('SHOP')?'适用范围有分歧（商品 / 店铺），仍需核实。':'适用范围存在分歧，仍需核实。'):'';
      rows.push({raw:row,id,title,group,status,details,source,verified,scopeNote});
    }
    return rows;
  }
  function offerRules(purchase) {
    const candidates=[...list(purchase?.offer_rules)];
    // Old saved tasks carried section restrictions only inside verified coupons.
    for(const row of list(purchase?.offer_ledger)){
      if(row.verification!=='image_verified'||!refsFor(row).length)continue;
      for(const original of [row,...list(row.source_variants)]){
        const value=[original.condition,original.source_text,original.text,...list(original.source_fragments)].map(text).join('；');
        const match=value.match(/(?:店[铺鋪]优惠\s*)?(?:以下|此处)优惠(?:不可|不能|不支持)叠加使用/);
        const refs=original.evidence_ref?[original.evidence_ref]:list(original.evidence_refs);
        if(match&&refs.length)candidates.push({kind:'non_stackable',scope:'section',applies_to_text:match[0].includes('以下')?'以下优惠':'此处优惠',scope_label:/店[铺鋪]优惠/.test(match[0])?'店铺优惠':'该区域优惠',source_text:match[0],verification:'image_verified',evidence_refs:refs,evidence_bounds:original.evidence_bounds});
      }
    }
    const rows=[],seen=new Map(),legacy=new Map();
    for(const raw of candidates){
      const row=object(raw),source=text(row.source_text),refs=refsFor(row),kind=text(row.kind);
      if(!source||!refs.length||!['non_stackable','price_estimate','included_benefits','eligibility'].includes(kind))continue;
      const supported=['image_observed','image_verified'].includes(row.verification);
      const estimateTemplate=supported&&kind==='price_estimate'&&/^以上优惠为系统根据可[享亨]活动\/?优惠的预估值[,，]*查看详情惰?>?$/.test(source.normalize('NFKC').replace(/\s+/g,''));
      const exact=[kind,text(row.scope),text(row.scope_label),text(row.applies_to_text),canonical(source).replace(/鋪/g,'铺')].join('|');
      const templateKey=estimateTemplate?['estimate_template',text(row.scope),text(row.scope_label),text(row.applies_to_text)].join('|'):null;
      const id=text(row.id),key=id?'id:'+id:exact;
      const existing=seen.get(key)||(templateKey?seen.get(templateKey):null)||(!id?legacy.get(exact):null);
      if(existing){existing.raw=joinedEvidence([existing.raw,row],existing.raw);continue;}
      let summary=source,detail='';
      if(estimateTemplate)summary='以上优惠为系统根据可享活动 / 优惠的预估值。';
      if(supported&&kind==='non_stackable')summary='此处'+(text(row.scope_label)||'该区域优惠')+'不可叠加；适用范围以该区域原文为准。';
      if(kind==='non_stackable'&&text(row.applies_to_text)&&!['以下优惠','此处优惠'].includes(text(row.applies_to_text)))detail='限定对象：'+text(row.applies_to_text);
      if(kind==='included_benefits'){
        if(supported)summary='页面提示当前展示价已计入多项权益。';
        detail='这是页面总体说明，不能据此确认每项权益的数量或抵扣额。';
      }
      const item={kind,supported,summary,detail,raw:{...row,evidence_refs:refs,source_variants:[...list(row.source_variants)]}};
      seen.set(key,item);if(templateKey)seen.set(templateKey,item);legacy.set(exact,item);rows.push(item);
    }
    return rows;
  }
  function renderRules(purchase, options={}) {
    const rows=offerRules(purchase);if(!rows.length)return '';
    return `<section class="offer-rules" aria-label="重要使用限制"><h4>先看使用限制</h4>${rows.map(row=>`<div class="offer-rule"><p class="offer-rule-text">${row.supported?'':'待核实：'}${escape(row.summary)}</p>${row.detail?`<p class="offer-rule-context">${escape(row.detail)}</p>`:''}${sourceDetails(row.raw,options)}</div>`).join('')}</section>`;
  }
  function rewardReview(purchase) {
    const topics=value=>[...new Set((value.match(/天猫积分|京豆|淘金币|积分/g)||[]))];
    const rows=[],seen=new Map(),known=benefits(purchase);
    const candidates=[...list(purchase?.missing_information).filter(g=>!g.blocks_cart_quote),...list(purchase?.offer_rules).filter(r=>r.kind==='included_benefits')];
    for(const value of candidates){
      const row=object(value),source=text(row.source_text),names=topics(source),refs=refsFor(row);
      if(!names.length||!source||!refs.length||known.some(benefit=>canonical(benefit.source)===canonical(source)))continue;
      // Recovery can leave a generic quantity gap after a later saved frame
      // verifies the same earned reward. Close only that gap: an included-price
      // caption or redemption question is not answered by a future points award.
      const quantityGap=source.match(/^(天猫积分|积分|京豆|淘金币)奖励数值待核$/);
      if(row.reason==='reward_observed_unconfirmed'&&quantityGap){
        const matching=known.filter(benefit=>benefit.raw.verification==='image_verified'&&
          benefit.raw.reward?.direction==='earned'&&!benefit.redemption&&benefit.quantity!==null&&
          [benefit.unit,benefit.program].includes(quantityGap[1])&&benefit.evidenceRefs.some(ref=>refs.includes(ref)));
        const identities=new Set(matching.map(benefit=>JSON.stringify([benefit.program||benefit.unit,benefit.quantity,benefit.raw.reward?.quantity_basis])));
        if(identities.size===1)continue;
      }
      const key=canonical(source),existing=seen.get(key);
      if(existing){existing.raw.evidence_refs=[...new Set([...refsFor(existing.raw),...refs])];continue;}
      const item={topics:names,raw:{...row,evidence_refs:refs},message:'页面提到'+names.join('、')+'，具体数量和使用方式尚未核实。'};
      seen.set(key,item);rows.push(item);
    }
    const platform=text(purchase?.platform)||text(list(purchase?.offer_ledger)[0]?.platform);
    const observed=known.flatMap(row=>topics([row.source,row.title,row.unit,row.program].join(' '))).concat(rows.flatMap(row=>row.topics));
    const missing=platform==='TAOBAO_FAMILY'?['淘金币','天猫积分'].filter(name=>!observed.includes(name)):[];
    return {rows,missing};
  }
  function renderRewardReview(purchase,options={}){
    const review=rewardReview(purchase);if(!review.rows.length&&!review.missing.length)return '';
    return `<section class="reward-review" aria-label="权益核对进度"><h4>权益还需核对</h4>${review.rows.map(row=>`<div class="reward-review-row"><p>${escape(row.message)}</p>${sourceDetails(row.raw,options)}</div>`).join('')}${review.missing.length?`<p class="reward-unobserved">尚未读到${escape(review.missing.join('、'))}明细；未读到不等于没有。</p>`:''}</section>`;
  }
  function offerCapture(purchase){
    const capture=object(purchase?.offer_capture),platform=text(capture.platform)||text(purchase?.platform)||text(list(purchase?.offer_ledger)[0]?.platform);
    if(platform!=='JD')return null;
    const tabs=['已享受优惠','可再享优惠','开通立享'].map(name=>{
      const row=list(capture.tabs).find(tab=>tab?.name===name)||{},refs=[...new Set(list(row.evidence_refs).map(text).filter(Boolean))];
      const saved=row.status==='saved'&&refs.length>0;
      return {name,saved,completed:saved&&row.completed===true,refs:saved?refs:[]};
    });
    return {tabs,complete:tabs.every(tab=>tab.completed),reason:text(capture.reason)||(!list(capture.tabs).length?'未保留逐页签核验记录':'')};
  }
  function renderCapture(purchase,options={}){
    const capture=offerCapture(purchase);if(!capture)return '';
    const images=typeof options.renderEvidence==='function'?capture.tabs.flatMap(tab=>tab.refs.map((ref,index)=>options.renderEvidence(ref,tab.name+' · 第'+(index+1)+'张截图'))).join(''):'';
    return `<section class="offer-capture" aria-label="京东优惠页签采集"><h4>京东商品优惠</h4><p>已留存 ${capture.tabs.filter(tab=>tab.saved).length}/3 个页签的截图。购物车金额明细单独记录。</p><div class="capture-tabs">${capture.tabs.map(tab=>`<div><span>${tab.name}</span><strong class="${tab.saved?'capture-saved':''}">${tab.saved?'已保存':'未核实'}</strong>${tab.saved?'<small>'+tab.refs.length+' 张截图</small>':''}${tab.saved&&!tab.completed?'<small>内容未读完</small>':''}</div>`).join('')}</div>${!capture.complete?`<p>${escape(capture.reason||'仍有页签未核实完整，不能据此认定优惠已全部读到。')}</p>`:'<p>以上仅表示页签采集状态；是否享用优惠仍以具体条款和平台合计为准。</p>'}${images?`<details class="capture-sources"><summary>查看页签截图</summary>${images}</details>`:''}</section>`;
  }
  function renderOffers(purchase, options = {}) {
    const compact=options.compact===true, rows=offerRows(purchase);
    const groups=[['applied','页面已计入'],['conditional','满足条件可用'],['pending','优惠待核实']];
    const sections=groups.map(([key,initialLabel])=>{
      let label=initialLabel;
      const group=rows.filter(row=>row.group===key);if(!group.length)return '';
      const shown=compact?group.slice(0,2):group;
      if(key==='applied')label=group.every(row=>row.status==='已含在合计中')?'已计入当前价':group.every(row=>row.status==='商品页已享')?'商品页已享':'平台已显示优惠';
      return `<section class="offer-group offer-group-${key}"><div class="benefits-heading"><h4>${label}</h4><span>${group.length} 项</span></div>${shown.map(row=>{
        const heading=`<span class="offer-title">${escape(row.title)}</span><span class="badge ${key==='applied'?'teal':'orange'}">${row.status}</span>`;
        if(compact)return `<div class="offer-mini"><div class="offer-top">${heading}</div>${row.scopeNote?`<p class="offer-scope-note">${escape(row.scopeNote)}</p>`:''}</div>`;
        return `<details class="offer-detail"><summary><div class="offer-top">${heading}</div><span class="offer-expand-hint">查看条件与来源</span></summary><div class="offer-expanded">${row.scopeNote?`<p class="offer-scope-note">${escape(row.scopeNote)}</p>`:''}${row.details.length?`<ul class="offer-terms">${row.details.map(term=>`<li>${escape(term)}</li>`).join('')}</ul>`:'<p>适用条件尚未读全。</p>'}${row.raw.opportunity&&list(row.raw.missing).length?`<p class="small">还需确认：${escape(row.raw.missing.join('、'))}</p>`:''}${row.status==='商品页已享'?'<p class="small">商品页标明已享，是否计入本次购物车合计仍以平台核价为准。</p>':''}${sourceDetails({...row.raw,source_text:row.source},options)}</div></details>`;
      }).join('')}${compact&&group.length>shown.length?`<p class="small">另有 ${group.length-shown.length} 项，展开查看。</p>`:''}</section>`;
    }).join('');
    const supplemental=list(purchase?.missing_information).filter(g=>!g.blocks_cart_quote&&!/积分|京豆|淘金币/.test(text(g.source_text)));
    const gaps=supplemental.length?`<div class="offer-pending-note"><span>部分条款待核对</span>${compact?'':`<p>已保存的优惠会保留，暂不计入额外省钱金额。</p>`}</div>`:'';
    const rewards=renderBenefits(purchase,options);
    const rules=renderRules(purchase,options),review=renderRewardReview(purchase,options),capture=renderCapture(purchase,options);
    return sections||rewards||gaps||rules||review||capture?`<div class="purchase-offers ${compact?'offers-preview':'offers-detail'}">${rules}${sections}${rewards}${review}${capture}${gaps}</div>`:'';
  }
  function render(purchase, options = {}) {
    if (!purchase?.baseline) return '';
    const base = purchase.baseline;
    const verified = base.status === 'verified' && Number.isInteger(base.amount_minor) && base.amount_minor >= 0 && base.evidence_ref;
    const basket = base.price_basis === 'user_selected_cart_total';
    const facts = [basket && Number.isInteger(base.selected_count) ? `平台显示已选 ${base.selected_count} 件` : '', base.configuration, base.quantity ? `数量 ${base.quantity}` : '', base.shop].filter(Boolean);
    const time = base.observed_at && Number.isFinite(Date.parse(base.observed_at)) ? new Date(base.observed_at).toLocaleString('zh-CN') : '';
    const gaps = list(purchase.missing_information);
    const blocking = [...new Set(gaps.filter(g => g.blocks_cart_quote).map(g => g.field))];
    const yuan = value => Number.isInteger(value) ? '¥' + (value / 100).toFixed(2) : '';
    const promo = purchase.cart_promotions || {};
    const promoStatus = {threshold_met: ['已满足', 'teal'], threshold_not_met: ['未满足', 'orange'], listed: ['页面可见', '']};
    const promoRows = list(promo.items).map(item => {
      const [state, tone] = promoStatus[item.status] || ['待核', 'orange'];
      const threshold = Number.isInteger(item.threshold_minor) ? '满 ' + yuan(item.threshold_minor) : Number.isInteger(item.threshold_items) ? `满 ${item.threshold_items} 件` : '';
      const rule = threshold && Number.isInteger(item.reduction_minor) ? `${item.every ? '每' : ''}${threshold} 减 ${yuan(item.reduction_minor)}` : '';
      const gap = Number.isInteger(item.gap_minor) ? '还差 ' + yuan(item.gap_minor) : Number.isInteger(item.gap_items) ? `还差 ${item.gap_items} 件` : '';
      const detail = [rule, Number.isInteger(item.applied_minor) ? '已减 ' + yuan(item.applied_minor) : '',
        gap && Number.isInteger(item.gap_saving_minor) ? `${gap} 可减 ${yuan(item.gap_saving_minor)}` : gap].filter(Boolean);
      return `<li><strong>${escape(item.text)}</strong><span class="badge ${tone}">${state}</span>${detail.length ? '<br><span class="muted">' + escape(detail.join(' · ')) + '</span>' : ''}</li>`;
    }).join('');
    const promoTotal = Number.isInteger(promo.discount_total_minor) ? `<p>购物车底部显示共优惠 ${yuan(promo.discount_total_minor)}，已包含在上方合计中。</p>` : '';
    const promotions = promoRows || promoTotal ? `<div class="purchase-promotions"><h4>购物车满减</h4>${promoRows ? '<ul>' + promoRows + '</ul>' : ''}${promoTotal}<p class="muted">已满足的满减由平台计入合计，不重复扣减；未满足的满减不计入省钱金额。</p></div>` : '';
    return `<section class="purchase-summary" aria-label="本次购买方案"><div class="purchase-baseline"><span>${escape(base.label)}</span><span class="badge ${verified ? 'teal' : 'orange'}">${verified ? (basket ? '已核实待结算合计' : '已核实购物车价') : '核价未完成'}</span><div class="purchase-amount">${verified ? '¥' + (base.amount_minor / 100).toFixed(2) : '等待核价'}</div>${base.product ? `<strong>${escape(base.product)}</strong>` : ''}<p>${escape(facts.join(' · '))}</p><p class="muted">${verified ? (basket ? '合计对应你在购物车勾选的整组商品，优惠不重复扣减。' + (base.observing ? '正在观测购物车变化。' : '') : '当前只勾选本次商品。优惠不再重复扣减；结算费用以平台后续页面为准。') : blocking.length ? '正在核对：' + escape(blocking.join('、')) + '。已完成的加购记录会保留。' : '已保存的优惠与选择证据可在下方查看。'}${time ? '<br>核价时间：' + escape(time) : ''}</p>${text(base.checkout_condition)||text(base.checkout_label)?`<p class="checkout-note">${escape(text(base.checkout_condition)||'平台结算入口：'+text(base.checkout_label))}</p>`:''}</div>${renderOffers(purchase, options)}${basket ? '<div class="purchase-items"><h4>'+(list(base.items).length?'已读取的勾选商品':'勾选商品明细')+'</h4>' + list(base.items).map(item => '<p><strong>' + escape(item.title) + '</strong><br>' + escape([item.spec, item.quantity ? '数量 ' + item.quantity : '', item.shop].filter(Boolean).join(' · ')) + '</p>').join('') + (!base.item_details_complete ? '<p class="muted">'+(verified?'部分商品明细尚未读全；上方金额为平台底部显示的整组待结算合计，不代表单品价格。':'勾选商品明细尚未读全，待结算合计仍需核对。')+'</p>' : '') + '</div>' : ''}${promotions}</section>`;
  }
  const api = {render, benefits, renderBenefits, offerRows, renderOffers, offerRules, rewardReview, offerCapture};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PurchaseSummary = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

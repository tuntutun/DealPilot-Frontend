(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./purchase-summary'));
  else root.ConversationResults = factory(root.PurchaseSummary);
})(typeof globalThis === 'object' ? globalThis : this, function (Summary) {
  'use strict';
  const list = value => Array.isArray(value) ? value : [];
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const text = value => typeof value === 'string' ? value.trim() : '';
  const key = value => encodeURIComponent(String(value));
  let renderMemo=null;
  function purchase(row) {
    return {...row.purchase, observation_source: row.source, platform: row.platform,
      interpretation: row.source?.interpretation || row.purchase?.interpretation,
      offer_rules: list(row.purchase?.offer_rules).length ? row.purchase.offer_rules : list(row.source?.offer_rules),
      offer_ledger: list(row.purchase?.offer_ledger).length ? row.purchase.offer_ledger : list(row.source?.offers)};
  }
  // Project the existing deduplication and verification rules. No new price or
  // eligibility inference belongs in the conversation presentation.
  function policies(value) {
    const rows = Summary.offerRows(value).map(row => ({
      key: 'offer:' + (row.raw.fact_id || [row.title, row.source, row.raw.scope || ''].join('|')),
      title: row.title, status: row.status, kind: row.group, raw: row.raw,
      terms: [...new Set([row.scopeNote, ...row.details].filter(Boolean))], original: row.raw.source_text || row.raw.text || '',
    }));
    for (const row of Summary.benefits(value)) rows.push({
      key: 'benefit:' + (row.raw.fact_id || row.source || row.title), title: row.amount || row.title,
      status: row.redemption || row.points || ['gift','later_reward'].includes(row.type) ? row.state : '适用条件待核实',
      original: row.raw.source_text || row.source || '', kind: 'benefit', raw: row.raw, terms: [...new Set([row.scopeNote, row.condition || row.source, row.expiry && '有效期：' + row.expiry, row.redemptionText].filter(Boolean))],
    });
    const distinct=groupPresentation(rows, row=>row.original,
      (a,b)=>a.kind===b.kind&&(a.status===b.status||!a.raw.state||!b.raw.state||[a.raw.state,b.raw.state].includes('UNKNOWN')));
    const keys = new Map();
    return distinct.map(row => { const count = keys.get(row.key) || 0; keys.set(row.key, count + 1); return {...row, key: row.key + ':' + count}; });
  }
  // Compare presentation text only. Saved facts, evidence and price calculations
  // stay untouched; decimals and the association between labels and money survive.
  function sourceProfile(value) {
    const cacheKey=text(value);
    if(renderMemo?.profiles.has(cacheKey))return renderMemo.profiles.get(cacheKey);
    let normalized = text(value).normalize('NFKC').replace(/[滿満]/g,'满').replace(/己计入/g,'已计入').replace(/超級级立减|超級立减/g,'超级立减').toLowerCase();
    // These layouts place one standalone saving before or after its label. Do
    // not reorder arbitrary amounts (e.g. a coupon's threshold and discount).
    if (/^(?:plus会员|省钱卡)(?:\s|[¥￥])/i.test(normalized)) {
      normalized=normalized.replace(/(^|\s)([¥￥]\d+(?:\.\d+)?)\s+本单再省/g,(match,space,amount,offset)=>
        /(?:年费|月费|满|减|支付|最高|最多|价值|售价)$/.test(normalized.slice(0,offset).trim())?match:space+'本单再省'+amount);
    }
    if (/^(?:plus会员|省钱卡)(?:\s|[¥￥])/i.test(normalized) && /本单再省(?!\s*[¥￥\d])/.test(normalized)) {
      const amounts = [...normalized.matchAll(/(?<=^|\s)[¥￥]\d+(?:\.\d+)?(?=$|[\s，,；;])/g)];
      if (amounts.length === 1) {
        const amount = amounts[0], before=normalized.slice(0,amount.index).trim();
        if (!/(?:年费|月费|满|减|支付|最高|最多|价值|售价)$/.test(before)) {
          normalized = normalized.slice(0,amount.index) + normalized.slice(amount.index + amount[0].length);
          normalized = normalized.replace('本单再省', '本单再省' + amount[0]);
        }
      }
    }
    const price = normalized.match(/^(?:补贴领后价[\s,，;；:：]*[¥￥]\s*(\d+(?:\.\d+)?)|[¥￥]\s*(\d+(?:\.\d+)?)[\s,，;；:：]*补贴领后价)$/);
    if (price) normalized = '补贴领后价¥' + (price[1] || price[2]);
    normalized = normalized.replace(/([\p{Script=Han}])\s+(?=\d)/gu,'$1').replace(/(\d)\s+(?=元|件|折|积分|京豆|淘金币|天|期|减)/gu,'$1');
    const direct=normalized.match(/^(?:¥(\d+(?:\.\d+)?)\s+)?(超级立减(\d+(?:\.\d+)?)元)/);
    const directLayout=direct&&(!direct[1]||direct[1]===direct[3])&&[...normalized.matchAll(/\d+(?:\.\d+)?/g)].every(match=>match[0]===direct[3]);
    if(directLayout&&direct[1])normalized=normalized.replace(/^¥\d+(?:\.\d+)?\s+/,'');
    const compact = normalized.replace(/[\s，,；;：:、。|]/g,'');
    const clauses = [...new Set(normalized.replace(/[:：]\s*/g,':').split(/[\s，,；;、。|]+/).filter(Boolean))];
    const numbers = [...normalized.matchAll(/\d+(?:\.\d+)?/g)].map(match=>match[0]);
    const layout=!/[;；]/.test(normalized)&&(directLayout?direct[2]:normalized.match(/^(plus会员|省钱卡|京东联名卡)(?=[\s,，;；])/i)?.[1]);
    const result={compact,clauses,numbers,layout,key:compact};
    if(renderMemo)renderMemo.profiles.set(cacheKey,result);
    return result;
  }
  function coversText(full, part) {
    const a=sourceProfile(full),b=sourceProfile(part);
    if (!b.compact || b.numbers.some(number=>!a.numbers.includes(number))) return false;
    if(a.compact===b.compact)return true;
    // A shorter positive clause must not swallow its negative counterpart.
    if(b.clauses.some(clause=>['非','不','未','无'].some(prefix=>a.compact.includes(prefix+clause))))return false;
    if(a.compact.includes(b.compact))return true;
    // Only known single-card layouts can reorder complete fields. General
    // clauses retain their order, so membership and thresholds cannot move
    // between two offers merely because their words/numbers are the same.
    return !!a.layout&&a.layout===b.layout&&a.clauses.slice().sort().join('|')===b.clauses.slice().sort().join('|');
  }
  function conflictingFacts(a={},b={}) {
    const known=value=>value!==undefined&&value!==null&&value!==''&&value!=='UNKNOWN'&&value!=='unknown';
    const left=sourceProfile(a.source_text||a.text||''),right=sourceProfile(b.source_text||b.text||'');
    const sameCard=!!left.layout&&left.layout===right.layout&&left.clauses.slice().sort().join('|')===right.clauses.slice().sort().join('|');
    const fields=['platform','product','shop','offer_id','amount_minor','threshold_minor','percent_off','stacking','state','eligibility','available','benefit_type','scope','application','applied'];
    if(fields.some(field=>known(a[field])&&known(b[field])&&a[field]!==b[field]&&!(sameCard&&field==='scope')))return true;
    if(known(a.condition)&&known(b.condition)&&sourceProfile(a.condition).compact!==sourceProfile(b.condition).compact){
      // One complete saved membership card can be paraphrased differently by
      // the extractor. Its original fields are the display identity; retain
      // genuinely new restrictions that the card itself did not show.
      const extraRestriction=row=>[...String(row.condition).matchAll(/(?:仅限|仅|限于|不支持|不可|不能|新用户|新客|首单|非会员|到期|有效期)[^，,；;。]*/g)].map(match=>match[0]).filter(clause=>!coversText(row.source_text||row.text||'',clause));
      const original=a.source_text||a.text||'',other=b.source_text||b.text||'';
      const conditionsInOriginal=[original,other].some(source=>coversText(source,a.condition)&&coversText(source,b.condition));
      if(!conditionsInOriginal&&(!sameCard||JSON.stringify(extraRestriction(a))!==JSON.stringify(extraRestriction(b))))return true;
    }
    return ['program','direction','quantity','unit','quantity_basis','expiry_text','redemption_text'].some(field=>known(a.reward?.[field])&&known(b.reward?.[field])&&a.reward[field]!==b.reward[field]);
  }
  // A report can contain several readings of one card (native text, image
  // extraction and OCR). Group only the presentation; saved facts stay intact.
  const original = row => text(row?.source_text || row?.text);
  const certainty = row => row?.verification==='image_verified'?3:row?.verification==='image_observed'?2:1;
  const visibleText = value => sourceProfile(value).compact.replace(/[「」『』“”"'<>《》]/g,'');
  const references = row => [...new Set([row?.evidence_ref,row?.ref,...list(row?.evidence_refs),...list(row?.reward?.evidence_refs),...list(row?.evidence_regions).map(x=>x?.ref)].filter(Boolean))];
  function distance(a,b,limit=2) {
    if(Math.abs(a.length-b.length)>limit)return limit+1;
    let previous=Array.from({length:b.length+1},(_,i)=>i);
    for(let i=1;i<=a.length;i++){
      const next=[i];
      for(let j=1;j<=b.length;j++)next[j]=Math.min(next[j-1]+1,previous[j]+1,previous[j-1]+Number(a[i-1]!==b[j-1]));
      if(Math.min(...next)>limit)return limit+1;
      previous=next;
    }
    return previous[b.length];
  }
  function rewardSource(row, counterpart={}) {
    let value=visibleText(original(row));
    const reward=row?.reward||{}, other=counterpart?.reward||{};
    const program=[reward.program,other.program].find(name=>name&&name!==reward.unit&&name.length>=4);
    // Correct a noisy program heading for comparison only, never its displayed
    // wording or quantity. The complete reward sentence must still match.
    if(program&&reward.direction==='earned'&&Number.isSafeInteger(reward.quantity)&&
       reward.quantity===other.quantity&&reward.unit===other.unit&&reward.direction===other.direction){
      const tail=value.match(/(购买预计可得\d+积分)$/);
      if(tail){const heading=value.slice(0,tail.index);if(distance(heading,program,1)<=1)value=program+tail[0];}
    }
    return value;
  }
  function cardFields(row) {
    const body=original(row),parts=body.split(/[；;\n]/).map(visibleText).filter(Boolean);
    if(parts.length<3)return null;
    // A name, one standalone amount and complete clauses may change visual
    // order. Do not split clauses at commas or detach a threshold from a value.
    const name=parts.find(part=>part.length>=3&&!/[\d¥￥]/.test(part)&&
      !/^(?:无使用门槛|已享优惠|立即领取|额外可享|即时有效|白条购买)$/.test(part));
    if(!name)return null;
    return {name,parts:[...new Set(parts)].sort()};
  }
  function sameCardFields(a,b) {
    const left=cardFields(a),right=cardFields(b);
    return !!left&&!!right&&left.name===right.name&&left.parts.join('|')===right.parts.join('|');
  }
  function sameEvidenceCard(a,b) {
    if(!a.evidence_ref||a.evidence_ref!==b.evidence_ref||(a.coordinate_space||'pixels')!==(b.coordinate_space||'pixels'))return false;
    const [x,y]=[a.evidence_bounds,b.evidence_bounds];
    if(![x,y].every(box=>Array.isArray(box)&&box.length===4&&box.every(Number.isFinite)&&box[2]>box[0]&&box[3]>box[1]))return false;
    const area=box=>(box[2]-box[0])*(box[3]-box[1]);
    const overlap=Math.max(0,Math.min(x[2],y[2])-Math.max(x[0],y[0]))*Math.max(0,Math.min(x[3],y[3])-Math.max(x[1],y[1]));
    return overlap>=.9*Math.min(area(x),area(y));
  }
  function displayConflict(a={},b={}) {
    const known=value=>value!==undefined&&value!==null&&value!==''&&!['UNKNOWN','unknown','unconfirmed'].includes(value);
    const fields=['platform','product','shop','offer_id','amount_minor','threshold_minor','percent_off','stacking','state','eligibility','available','benefit_type','scope','applied'];
    if(fields.some(field=>known(a[field])&&known(b[field])&&a[field]!==b[field]&&
      !(field==='scope'&&![a.scope,b.scope].every(scope=>['ITEM','SHOP','PLATFORM','ORDER','CART'].includes(scope)))&&
      !(field==='scope'&&sameEvidenceCard(a,b)&&/^[\p{Script=Han}]{4}/u.test(a.label||'')&&
        (a.label.startsWith(b.label)||b.label?.startsWith(a.label)))))return true;
    if((a.application==='applied')!==(b.application==='applied')&&known(a.application)&&known(b.application))return true;
    const ar=a.reward||{},br=b.reward||{};
    if(['cash_equivalent_minor','expiry_text','redemption_text'].some(field=>known(ar[field])!==known(br[field])))return true;
    if(['direction','quantity','unit','quantity_basis','status','expiry_text','redemption_text','cash_equivalent_minor'].some(field=>known(ar[field])&&known(br[field])&&ar[field]!==br[field]))return true;
    if(known(ar.program)&&known(br.program)&&ar.program!==br.program&&
       !(rewardSource(a,b)===rewardSource(b,a)&&[ar.program,br.program].includes(ar.unit)))return true;
    return false;
  }
  function ocrCovered(full,part) {
    if(part?.source!=='ocr'&&part?.verification!=='image_observed')return false;
    if(!references(full).some(ref=>references(part).includes(ref)))return false;
    const a=visibleText(original(full)),b=visibleText(original(part));
    if(/[不无未非]/.test(a+b))return false;
    if(b.length<16||a.length<b.length-2||a.length>500||b.length>300)return false;
    const numeric=value=>(value.match(/\d+(?:\.\d+)?/g)||[]).join('|');
    const protectedWords=value=>(value.match(/不可叠加|可叠加|不支持|不参与|不能|非会员|仅限|仅|未领取|已领取|已享|会员|新用户|新客|无使用门槛|满|减|抵|返|最高|最多|至少|以上|以下|不|无|未|非/g)||[]).filter(word=>word!=='返'||!b.startsWith('返')).join('|');
    const budget=Math.min(2,Math.floor(b.length/18));
    for(let offset=0;offset<=Math.max(0,a.length-b.length+budget);offset++){
      for(let delta=-budget;delta<=budget;delta++){
        const fragment=a.slice(offset,offset+b.length+delta);
        if(numeric(fragment)!==numeric(b)||protectedWords(fragment)!==protectedWords(b))continue;
        if(distance(fragment,b,budget)<=budget)return true;
      }
    }
    return false;
  }
  function memberConditionCovered(full,part) {
    const condition=text(part.condition||part.reward?.condition);
    if(!condition||coversText(original(full),condition)||coversText(full.condition||'',condition))return true;
    // The established member-card layout can express the same fee/saving in a
    // sentence. Remove only whole known fields after normalizing those roles;
    // any new eligibility, payment method or time restriction remains unmatched.
    const profile=sourceProfile(original(full).replace(/[;；]/g,' '));
    if(!profile.layout||!['plus会员','省钱卡','京东联名卡'].includes(profile.layout))return false;
    let remaining=sourceProfile(condition.replace(/需(?:要)?开通/g,'').replace(/年费\s*(\d+(?:\.\d+)?)元的/g,'¥$1/年')
      .replace(/费用\s*(\d+(?:\.\d+)?)元\//g,'¥$1/').replace(/可享/g,'享')
      .replace(/本单立减\s*(\d+(?:\.\d+)?)元/g,'本单再省¥$1')).compact;
    for(const clause of profile.clauses.map(visibleText).sort((a,b)=>b.length-a.length))remaining=remaining.split(clause).join('');
    return !remaining;
  }
  function presentationCovers(full,part) {
    if(!renderMemo||!full||!part||typeof full!=='object'||typeof part!=='object')return uncachedPresentationCovers(full,part);
    let matches=renderMemo.coverage.get(full);
    if(matches?.has(part))return matches.get(part);
    const result=uncachedPresentationCovers(full,part);
    if(!matches){matches=new WeakMap();renderMemo.coverage.set(full,matches);}
    matches.set(part,result);
    return result;
  }
  function uncachedPresentationCovers(full,part) {
    if(displayConflict(full,part))return false;
    const a=original(full),b=original(part);
    if(!a||!b)return false;
    const normalizedFull=rewardSource(full,part),normalizedPart=rewardSource(part,full);
    const sourceCovered=coversText(a,b)||sameCardFields(full,part)||
      (normalizedFull===normalizedPart)||
      (normalizedFull.includes(normalizedPart)&&!['非','不','未','无'].some(prefix=>normalizedFull.includes(prefix+normalizedPart)))||ocrCovered(full,part);
    if(!sourceCovered)return false;
    const condition=text(part.condition||part.reward?.condition);
    // Extractor paraphrases may differ, but a newly supplied condition cannot
    // disappear merely because the title or amount matched another row.
    if(condition&&!coversText(a,condition)&&!coversText(full.condition||full.reward?.condition||'',condition)&&
       !readingTextCovered(full,condition)&&visibleText(condition)!==visibleText(b)&&
       !normalizedFull.includes(visibleText(condition))&&!memberConditionCovered(full,part))return false;
    return true;
  }
  function groupPresentation(rows, wording, compatible=()=>true) {
    const groups=[];
    const cleanHeading=row=>row.raw?.reward?.program&&visibleText(wording(row)).startsWith(row.raw.reward.program)?1:0;
    const ordered=rows.map((row,index)=>({row,index})).sort((a,b)=>certainty(b.row.raw)-certainty(a.row.raw)||cleanHeading(b.row)-cleanHeading(a.row)||wording(b.row).length-wording(a.row).length||a.index-b.index);
    for(const entry of ordered){
      const matches=groups.filter(group=>compatible(group.row,entry.row)&&presentationCovers(group.row.raw,entry.row.raw)&&
        list(entry.row.terms).every(term=>[original(entry.row.raw),entry.row.raw?.condition,entry.row.raw?.reward?.condition].some(value=>visibleText(value)===visibleText(term))||coversText(wording(group.row),term)||list(group.row.terms).some(other=>coversText(other,term))));
      if(matches.length!==1){groups.push({...entry,members:[entry]});continue;}
      matches[0].members.push(entry);
    }
    return groups.sort((a,b)=>Math.min(...a.members.map(x=>x.index))-Math.min(...b.members.map(x=>x.index))).map(group=>{
      const first=group.members.reduce((a,b)=>a.index<b.index?a:b),raw=group.row.raw;
      if(group.members.length===1)return group.row;
      const variants=group.members.flatMap(({row})=>[row.raw,...list(row.raw?.source_variants)]);
      const scopes=[...new Set(variants.map(row=>row?.scope).filter(scope=>scope&&scope!=='UNKNOWN'))];
      return {...group.row,key:first.row.key,...(scopes.length>1&&group.row.terms?{terms:[...group.row.terms,'适用范围有分歧，仍需核实；同一截图中的这项优惠合并展示。']}:{}),raw:{...raw,
        evidence_refs:[...new Set(variants.flatMap(references))],
        source_variants:variants,
        presentation_fact_ids:[...new Set(variants.map(row=>row?.fact_id).filter(Boolean))]}};
    });
  }
  function observedRows(value) {
    const source=value.observation_source||{}, rows=[];
    const add=(items,scope,status,rank)=>list(items).forEach(item=>{
      const raw=typeof item==='string'?item:item?.source_text||item?.text||item?.label||item?.reason_text;
      if(!text(raw))return;
      const entry={text:text(raw),scope,status,key:scope+':'+sourceProfile(raw).key,raw:typeof item==='string'?{text:item}:item,rank};
      const existing=rows.find(row=>row.scope===scope&&presentationCovers(row.raw,entry.raw)&&presentationCovers(entry.raw,row.raw));
      if(!existing)rows.push(entry);
      else if(rank>existing.rank)Object.assign(existing,entry);
    });
    add(value.offer_ledger,'商品优惠','已核对原文',2);
    add(source.offers,'商品优惠','已核对原文',2);
    add(value.benefits,'商品优惠','权益原文',2);
    add(source.offer_candidates,'商品优惠','识别原文 · 待核实',1);
    add(source.offer_issues,'商品优惠','识别原文 · 待核实',1);
    add(source.offer_text_only,'商品优惠','读取原文 · 待核实',1);
    add(list(source.offer_issues).length?[]:value.missing_information?.filter(x=>x.field==='offer_evidence'),'商品优惠','识别原文 · 待核实',1);
    add(value.offer_rules,'使用说明','页面说明',2);
    add(value.cart_promotions?.items,'购物车优惠','购物车原文 · 待核实',1);
    add(value.cart_promotions?.discount_summary,'购物车优惠','购物车原文 · 待核实',1);
    add(source.cart?.threshold_promotions?.promotions,'购物车优惠','购物车原文 · 待核实',1);
    add(source.cart?.threshold_promotions?.discount_summary,'购物车优惠','购物车原文 · 待核实',1);
    // A complete reading can cover a repeated fragment. A weaker reading must
    // never hide verified wording; conflicting states/amounts remain separate.
    const keyCounts=new Map();
    const distinct=rows.filter(row=>{
      const covering=rows.filter(other=>other!==row&&other.scope===row.scope&&other.rank>=row.rank&&!conflictingFacts(other.raw,row.raw)&&coversText(other.text,row.text)&&!coversText(row.text,other.text));
      // An ambiguous fragment may belong to different coupons. Keep it rather
      // than arbitrarily assigning it to one set of eligibility conditions.
      const maximal=covering.filter(other=>!covering.some(candidate=>candidate!==other&&coversText(candidate.text,other.text)&&!coversText(other.text,candidate.text)));
      return maximal.length!==1;
    });
    return groupPresentation(distinct,row=>row.text,(a,b)=>a.scope===b.scope&&a.rank>=b.rank)
      .map(row=>{const count=keyCounts.get(row.key)||0;keyCounts.set(row.key,count+1);return {...row,key:row.key+':'+count};});
  }
  function sameDatedDirectCard(a,b) {
    // One direct-discount card can reappear below a shop heading and an applied
    // badge after scrolling. Match its complete dated terms, not just ¥500 or
    // the generic discount label; headings/states are retained as reading notes.
    if(a.kind!=='DIRECT_DISCOUNT'||b.kind!=='DIRECT_DISCOUNT')return false;
    const body=row=>{
      const value=visibleText(original(row));
      if(!/有效期至\d{4}[./-]\d{1,2}[./-]\d{1,2}/.test(value)||!/无使用门槛/.test(value))return '';
      return value.replace(/店铺优惠|商品优惠|已享优惠/g,'');
    };
    const left=body(a),right=body(b);
    if(!left||left!==right)return false;
    if(['amount_minor','threshold_minor','percent_off'].some(field=>a[field]!=null&&b[field]!=null&&a[field]!==b[field]))return false;
    // An extra condition supplied outside that original must not vanish when
    // two cards have the same face value and expiry date.
    return [a,b].every(row=>!text(row.condition)||readingTextCovered(row,row.condition));
  }
  function sameSourceBlock(a={},b={}) {
    const fields=['platform','product','shop','offer_id','benefit_type'];
    if(['cash_equivalent_minor','expiry_text','redemption_text'].some(field=>(a.reward?.[field]??null)!==(b.reward?.[field]??null)))return false;
    if(fields.some(field=>a[field]&&b[field]&&a[field]!==b[field]))return false;
    if(['program','direction','quantity','unit','quantity_basis','status','expiry_text','redemption_text','cash_equivalent_minor'].some(field=>a.reward?.[field]!==undefined&&a.reward?.[field]!==null&&b.reward?.[field]!==undefined&&b.reward?.[field]!==null&&a.reward[field]!==b.reward[field]))return false;
    const left=visibleText(original(a)),right=visibleText(original(b));
    if(!left||!right)return false;
    if(left===right||sameCardFields(a,b)||sameDatedDirectCard(a,b))return true;
    if([a,...list(a.source_variants)].some(row=>visibleText(original(row))===right)||[b,...list(b.source_variants)].some(row=>visibleText(original(row))===left))return true;
    const ap=sourceProfile(original(a).replace(/[;；]/g,' ')),bp=sourceProfile(original(b).replace(/[;；]/g,' '));
    if(ap.layout&&ap.layout===bp.layout&&ap.clauses.slice().sort().join('|')===bp.clauses.slice().sort().join('|'))return true;
    const shared=references(a).some(ref=>references(b).includes(ref));
    {
      const fragments=(list(b.source_fragments).length?b.source_fragments:original(b).split(/[；;\s]+/)).map(text).filter(Boolean);
      const matches=fragments.filter(part=>coversText(original(a),part));
      const anchor=matches.some(part=>visibleText(part).length>=4&&!/[\d¥￥]/.test(part)&&!/^无使用门槛|已享优惠|即时有效|先到先得$/.test(part));
      const numbers=sourceProfile(original(b)).numbers;
      const bound=(original(b).match(/(?:满|抵|返|最高|最多|至少)[¥￥]?\d+(?:\.\d+)?/g)||[]);
      const stateOnly=fragments.filter(part=>!matches.includes(part)).every(part=>/^(?:已[享亨]优惠|已领取|立即领取|领取)$/.test(visibleText(part)));
      if((shared||stateOnly)&&fragments.length>=3&&anchor&&matches.length>=fragments.length-1&&numbers.every(value=>ap.numbers.includes(value))&&bound.every(value=>visibleText(original(a)).includes(visibleText(value))))return true;
    }
    // Partial readings belong to one block only with shared saved evidence.
    // Different decimals and opposite wording are never treated as OCR noise.
    return references(a).some(ref=>references(b).includes(ref))&&
      (coversText(original(a),original(b))||coversText(original(b),original(a))||ocrCovered(a,b)||ocrCovered(b,a));
  }
  function readingTextCovered(a,value) {
    if(!text(value))return true;
    if([a,...list(a.source_variants)].some(row=>coversText(original(row),value)))return true;
    const clauses=text(value).split(/[；;，,。]/).filter(Boolean);
    return clauses.length>1&&clauses.every(clause=>!/^\s*(?:满|减|抵|返)[¥￥]?\d/.test(clause)&&coversText(original(a),clause));
  }
  function readingDifferences(a={},b={}) {
    const notes=[],known=value=>value!==undefined&&value!==null&&value!==''&&!['UNKNOWN','unknown','unconfirmed'].includes(value);
    const labels={scope:'适用范围',state:'优惠状态',amount_minor:'优惠金额',threshold_minor:'使用门槛',percent_off:'优惠比例',stacking:'叠加规则',applied:'是否已享',application:'优惠是否生效',available:'可用状态',eligibility:'适用条件'};
    const names={ITEM:'商品',SHOP:'店铺',PLATFORM:'平台',ORDER:'订单',CART:'购物车',CLAIMABLE:'可领取',CLAIMED:'已领取',AUTO_APPLIED:'自动享受',MEMBER_ONLY:'会员专享',EXPIRED:'已过期',SOLD_OUT:'已领完',APPLIED:'已享',CONDITIONAL:'有条件',NOT_APPLIED:'未享',STACKABLE:'可叠加',NOT_STACKABLE:'不可叠加',EXCLUSIVE:'互斥',applied:'已生效',conditional:'有条件',observed:'仅观测到',true:'可用',false:'不可用'};
    for(const [field,label] of Object.entries(labels)){
      if(!known(a[field])||!known(b[field])||a[field]===b[field])continue;
      const display=value=>field.endsWith('_minor')&&Number.isSafeInteger(value)?'¥'+value/100:field==='percent_off'?value+'%':names[String(value)]||String(value);
      notes.push(label+'有不同记录：'+display(a[field])+' / '+display(b[field])+'，待核实。');
    }
    const fragments=list(b.source_fragments).length?[...b.source_fragments]:original(b).split(/[；;\n]/);
    if(list(b.source_fragments).length){
      let uncovered=visibleText(original(b));
      for(const part of b.source_fragments)uncovered=uncovered.split(visibleText(part)).join('');
      if(uncovered)fragments.push(original(b));
    }
    for(const part of fragments){
      if(text(part)&&!readingTextCovered(a,part)&&!ocrCovered(a,{...b,source_text:part,text:part}))notes.push('补充原文：'+part);
    }
    for(const condition of [b.condition,...list(b.display?.terms)]){
      if(text(condition)&&visibleText(condition)!==visibleText(original(b))&&!readingTextCovered(a,condition)&&!coversText(a.condition||'',condition)&&!memberConditionCovered(a,{condition}))notes.push('另一次读取的条件：'+condition);
    }
    return notes;
  }
  function sourceBlocks(rows,extras,rules=[]) {
    const blocks=[...rows.map(row=>({row,scope:'商品优惠',raw:row.raw})),...rules.map(row=>({row,scope:'使用说明',raw:row.raw,rule:true}))],remaining=[];
    for(const candidate of extras){
      const matches=blocks.filter(block=>(block.scope===candidate.scope||block.rule&&candidate.scope==='商品优惠')&&sameSourceBlock(block.raw,candidate.raw));
      if(matches.length!==1){const row={...candidate};remaining.push(row);blocks.push({row,scope:row.scope,raw:row.raw});continue;}
      const block=matches[0];
      block.row.displayNotes=[...new Set([...list(block.row.displayNotes),...readingDifferences(block.raw,candidate.raw)])];
      // Preserve the additional readings on this ephemeral projection, without
      // changing the report or treating one extractor interpretation as fact.
      block.row.displayReadings=[...list(block.row.displayReadings),candidate.raw];
      block.raw={...block.raw,evidence_refs:[...new Set([...references(block.raw),...references(candidate.raw)])],
        source_variants:[...list(block.raw.source_variants),candidate.raw]};
    }
    return remaining;
  }
  function renderReadingNotes(row) {
    return list(row.displayNotes).map((note,index)=>`<p class="conversation-capture-note observation-disagreement" data-ui-key="disagreement:${index}">${esc(note)}</p>`).join('');
  }
  function renderPolicies(value) {
    if (value.interpretation?.version === 1) return renderInterpretation(value);
    const previous=renderMemo;
    renderMemo={profiles:new Map(),coverage:new WeakMap()};
    try{return renderPolicySnapshot(value);}finally{renderMemo=previous;}
  }

  const money = value => (value / 100).toFixed(2);
  function reveal(value, id, className = '') {
    return `<p class="${className}" data-reveal-key="interpretation:${key(id)}" data-reveal-text="${esc(value)}">${esc(value)}</p>`;
  }
  // The editorial role improves wording; it never gates the result surface or
  // creates a price. Older / pending reports use the same layout and saved facts.
  function presentationReport(value) {
    if(value.interpretation?.version===1)return value.interpretation;
    const sources=[],rows=[];
    for(const row of policies(value)){
      const raw=row.raw||{};
      if(!references(raw).length||!['image_verified','image_observed'].includes(raw.verification))continue;
      if(row.kind==='applied'||['EXPIRED','SOLD_OUT'].includes(raw.state)||raw.available===false)continue;
      const id=raw.fact_id||row.key, section=row.kind==='benefit'?'rewards':'opportunities';
      sources.push({id,reward:raw.reward,verification:raw.verification});
      rows.push({source_ids:[id],section,title:row.title,description:'',condition:row.terms.join('；'),editorial_status:'structured_fallback'});
    }
    for(const rule of Summary.offerRules(value))if(rule.supported){
      const id='restriction:'+rows.length;
      rows.push({source_ids:[id],section:'restrictions',title:rule.summary,description:'',condition:''});
    }
    for(const promo of list(value.cart_promotions?.items)){
      if(promo.status==='applied'||Number.isSafeInteger(promo.applied_minor)&&promo.applied_minor>0||!text(promo.label||promo.text))continue;
      const id='cart-promotion:'+rows.length;
      rows.push({source_ids:[id],section:'opportunities',title:text(promo.label||promo.text),description:'',condition:text(promo.condition)});
    }
    return {version:1,state:'fallback',baseline:value.baseline||{},identity:{status:'unknown'},sources,rows};
  }
  function cleanClauses(value) {
    return text(value).replace(/结算时确认是否可用，再决定是否领取或使用[。.]?/g,'适用条件待确认').replace(/(?:点击(?:查看|跳转)[^；;。]*|查看详情[>＞]?|（仅app可跳转）)/gi,'')
      .split(/[；;。\n]/).map(part=>part.trim().replace(/^[，,]|[，,]$/g,'')).filter(Boolean);
  }
  function distinctClauses(values, covered='') {
    const result=[];
    for(const clause of values.flatMap(cleanClauses)){
      if(coversText(covered,clause)||result.some(other=>coversText(other,clause)))continue;
      // Keep a longer, complete condition in place of an earlier fragment.
      for(let i=result.length-1;i>=0;i--)if(coversText(clause,result[i]))result.splice(i,1);
      result.push(clause);
    }
    return result;
  }
  function compactRow(row,report) {
    const cited=list(report.sources).filter(source=>list(row.source_ids).includes(source.id));
    const reward=cited.find(source=>Number.isSafeInteger(source.reward?.quantity)&&source.reward.quantity>=0&&text(source.reward.unit))?.reward;
    let title=text(row.title),description=text(row.description);
    const conditions=[row.condition,...list(row.source_conditions)];
    if(reward&&row.section==='rewards'&&['earned','redemption'].includes(reward.direction)){
      const amount=reward.quantity.toLocaleString('zh-CN')+' '+(reward.program||reward.unit);
      const prefix=reward.quantity_basis==='up_to'?'最高':reward.quantity_basis==='estimated'?'预计':'';
      title=prefix+(reward.direction==='redemption'?'可用 ':'返 ')+amount;
      // Legacy fallback reports copied the entire card into the description.
      // Render the structured quantity once and retain its qualifying clauses.
      const escaped=value=>String(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
      const quantityClause=new RegExp('(?:最高|最多|预计)?(?:可得|可返|返|使用|可用)?\\s*'+reward.quantity+'\\s*(?:'+escaped(reward.unit)+'|'+escaped(reward.program||reward.unit)+')','g');
      const rewardTerms=distinctClauses([description,...conditions,reward.condition]).flatMap(clause=>clause.split(/[，,]/))
        .map(clause=>clause.replace(quantityClause,'').replace(/^(?:京东购物返京豆|返京豆|积分奖励|天猫[枳积]*积分)(?:购买)?/,'').replace(/^购买$/,'').trim())
        .filter(clause=>clause&&!/^(?:购买预计|购买|订单完成后|预计|可|使用|买后获得|不抵扣这次付款|以订单实际返豆为准)$/.test(clause));
      description='';conditions.splice(0,conditions.length,...rewardTerms);
      if(reward.direction==='earned'&&reward.status==='credited')conditions.push('已到账');
      else if(reward.direction==='earned'&&[row.description,row.condition,reward.condition].some(value=>/订单完成后/.test(value||'')))conditions.push('订单完成后返还');
      if(reward.expiry_text)conditions.push(reward.expiry_text);
      if(reward.redemption_text)conditions.push(reward.redemption_text);
    }
    const reference=cited.find(source=>source.rule_reference_value)?.rule_reference_value;
    if(Number.isSafeInteger(reference?.amount_minor)&&reference.amount_minor>=0)conditions.push('参考抵扣 ¥'+money(reference.amount_minor)+'，到账及使用条件另计');
    const genericTitle=/^(?:使用限制|积分奖励|优惠说明|页面优惠|返京豆)$/.test(title);
    let body=distinctClauses([description],title);
    if(genericTitle&&body.length){title=body.shift();}
    const terms=distinctClauses(conditions,[title,...body].join('；'));
    if(genericTitle&&!body.length&&terms.length)title=terms.shift();
    // Pure reading disclaimers add no shopping decision beyond the single quote
    // status. Concrete limits (scope, deadline, membership, exclusions) remain.
    if(row.section==='restrictions'&&/^(?:以上|当前|页面|展示).*(?:初步预估|优惠的预估值|已计入|己计入)/.test([title,...body,...terms].join('；'))
       &&!/(?:不可叠加|不能叠加|不支持|仅限|有效期|限购)/.test([title,...body,...terms].join('；')))return null;
    if(!title&&!body.length&&!terms.length)return null;
    return {...row,title,description:body.join('；'),condition:terms.join('；'),source_conditions:[],reference:null};
  }
  function returnCouponKey(row,report){
    if(row.section!=='rewards'||!/^满\d+(?:\.\d+)?元返\d+(?:\.\d+)?元券$/.test(row.title))return '';
    const sources=list(report.sources).filter(source=>list(row.source_ids).includes(source.id));
    if(!sources.length||sources.some(source=>!source.product||source.verification!=='image_verified'))return '';
    // Exact terms after two bounded OCR/layout repairs; a changed date, threshold,
    // exclusion, product or reward state keeps a separate row.
    const content=sourceProfile(row.condition).compact.replace(/^[「“]+/,'').replace(/返溝(?=\d)/g,'返满')
      .replace(/^实付满(?=\d)/,'实付');
    return JSON.stringify([row.title,row.description,content,sources.map(source=>[source.product,source.shop||'',source.application,source.reward?.status,source.reward?.direction]).sort()]);
  }
  function conciseRows(report) {
    const rows=[];
    for(const original of list(report.rows)){
      const row=compactRow(original,report);if(!row)continue;
      const coupon=/^满\d+(?:\.\d+)?元返\d+(?:\.\d+)?元券$/.test(row.title);
      if(coupon){
        const condition=row.condition.normalize('NFKC').replace(/[滿満]/g,'满').replace(/^[「“]+/,'');
        if(condition.startsWith(row.title))row.condition=condition.slice(row.title.length);
      }
      const couponKey=returnCouponKey(row,report),matching=couponKey&&rows.find(other=>returnCouponKey(other,report)===couponKey);
      if(matching){
        const terms=matching.condition.replace(/返溝(?=\d)/g,'返满');
        matching.condition=terms+'；适用范围待确认';
        matching.source_ids=[...new Set([...list(matching.source_ids),...list(row.source_ids)])];
        continue;
      }
      const content=[row.title,row.description,row.condition].filter(Boolean).join('；');
      if(rows.some(other=>other.section===row.section&&sourceProfile([other.title,other.description,other.condition].filter(Boolean).join('；')).compact===sourceProfile(content).compact))continue;
      rows.push(row);
    }
    const subsidies=rows.filter(row=>row.section==='opportunities'&&/政府补贴|国家补贴|领取国补|领国补/.test(row.title+'；'+row.description));
    if(subsidies.length&&(subsidies.length>1||report.identity?.status!=='match')&&subsidies.every(row=>!row.editorial_status||['structured_fallback','local_fallback','local'].includes(row.editorial_status))){
      const index=rows.indexOf(subsidies[0]);
      for(const row of subsidies)rows.splice(rows.indexOf(row),1);
      // 0.5.100: keep the page's own subsidy wording and amounts ("领取国家补贴15%",
      // "领国家补贴省50.85"); only eligibility and stacking remain unconfirmed.
      const shown=[...new Set(subsidies.map(row=>text(row.title)).filter(Boolean))].join('；');
      const kind=/国家补贴|国补/.test(subsidies.map(row=>row.title+'；'+row.description).join('；'))?'国家补贴':'政府补贴';
      rows.splice(index,0,{section:'opportunities',source_ids:subsidies.flatMap(row=>list(row.source_ids)),title:kind+'待确认',description:shown?'页面显示：'+shown:'',condition:'领取资格、实际减免及叠加条件待确认'});
    }
    return rows;
  }
  // These summaries receive the existing MobileModel projection. Never borrow
  // an active platform's amount or promote a raw preview to a verified quote.
  function renderPlatformSummary(page={}) {
    const row=page.row;
    const verified=row?.verified===true&&Number.isSafeInteger(row.amountMinor)&&row.amountMinor>=0&&!!text(row.evidenceRef);
    const amount=verified?'¥'+(row.amountMinor/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2}):'待核价';
    const note=verified?(row.basket?'购物车合计已核实':'购物车金额已核实'):'金额尚未核实';
    return `<span class="platform-summary-name">${esc(page.label||'平台待确认')}</span><strong class="platform-summary-price">${esc(amount)}</strong><small class="platform-summary-status">${note}</small>`;
  }
  // Compact platform tabs keep amounts in the report where scope and conditions
  // are visible. Product text is shown only from the existing verified projection.
  function renderPlatformTab(page={}) {
    const row=page.row,value=row?purchase(row):page.preview||{},items=list(row?.items);
    const confirmed=row?.itemDetailsComplete===true&&value.interpretation?.identity?.status!=='mismatch';
    const product=confirmed?text((items.length===1?items[0]?.title:'')||row?.product):'';
    const label=product||(Number.isInteger(row?.selectedCount)?'已勾选 '+row.selectedCount+' 件':'购物车核价');
    return `<span class="platform-summary-name">${esc(page.label||'平台待确认')}</span><small class="platform-tab-product">${esc(label)}</small>`;
  }
  function renderProductHeader(page={}) {
    const row=page.row,value=row?purchase(row):page.preview||{},items=list(row?.items),single=items.length===1?items[0]:null;
    const confirmed=row?.itemDetailsComplete===true&&value.interpretation?.identity?.status!=='mismatch';
    const title=confirmed?text(single?.title||row?.product):'';
    const spec=confirmed?[text(single?.spec||row?.configuration),single?.quantity?single.quantity+' 件':''].filter(Boolean).join(' · '):'';
    const shop=confirmed?text(single?.shop||row?.shop):'';
    const scope=Number.isInteger(row?.selectedCount)?'已勾选 '+row.selectedCount+' 件':'当前勾选范围';
    return `<header class="result-product" data-ui-key="result-product"><span>${esc(page.label||'平台待确认')}</span><h3>${esc(title||'购物车核价')}</h3><p class="result-spec">${esc(spec||scope)}</p>${shop?`<p class="result-shop">${esc(shop)}</p>`:''}</header>`;
  }
  function renderDossier(value={},options={}) {
    const base=value.baseline||{};
    const hasMaterial=!!text(base.evidence_ref)||policies(value).length||observedRows(value).length||Summary.offerRules(value).length||list(value.interpretation?.sources).length;
    if(!hasMaterial)return '';
    // Saved source material is already deduplicated by the existing renderer.
    // Opening this collapsed record does not restart the first-result reveal.
    const content=renderPolicies(value).replace(/ data-reveal-(?:key|text)="[^"]*"/g,'');
    const quoteIndex=Number.isSafeInteger(options.quoteIndex)&&options.quoteIndex>=0?options.quoteIndex:null;
    return `<details class="result-dossier" data-result-dossier data-ui-key="result-dossier"><summary><span>核价底稿</span><span class="dossier-summary-note">原始记录与使用条件</span><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></summary><div class="result-dossier-body">${content||'<p class="dossier-note">本次购物车核价记录已保留。</p>'}${quoteIndex!==null?`<button type="button" class="dossier-evidence" data-quote="${quoteIndex}"><span>查看截图与核价依据</span><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button>`:''}</div></details>`;
  }
  function renderConclusion(value={}) {
    const report=presentationReport(value),base=value.baseline||{},price=report.baseline||{};
    // MobileModel has already verified the current cart evidence and scope.
    // An absent or stale editorial snapshot cannot hide that independent total.
    // Its saving still requires agreement with this exact cart observation.
    const verified=base.status==='verified'&&Number.isSafeInteger(base.amount_minor)&&base.amount_minor>=0&&!!base.evidence_ref;
    const sameSnapshot=verified&&base.amount_minor===price.amount_minor&&base.evidence_ref===price.evidence_ref;
    const saving=sameSnapshot&&Number.isSafeInteger(price.savings_minor)&&price.savings_minor>=0;
    const basis=cleanClauses(base.checkout_condition).filter(part=>!/^平台按钮显示/.test(part)).join('；').replace(/尚未核实/g,'待确认');
    const identity=report.identity?.status;
    const note=identity==='mismatch'?'优惠商品与购物车可能不一致，暂不合并计算。':verified&&identity!=='match'?'合计已核实，商品与规格对应待确认。':!verified?'购物车金额待核实。':'';
    return `<section class="offer-conclusion" data-ui-key="offer-conclusion" aria-label="核价结论"><div class="conclusion-amounts"><div class="conclusion-total"><span>${base.price_basis==='user_selected_cart_total'?'当前购物车合计':'当前待结算'}</span><strong>${verified?'¥'+money(base.amount_minor):'待核价'}</strong></div><div class="conclusion-saved"><span class="result-section-kicker">本单已省</span>${reveal(saving?'¥'+money(price.savings_minor):'金额待核','saving',saving?'conclusion-saving':'conclusion-saving is-pending')}</div></div>${note?reveal(note,'quote-status','conclusion-note'):''}${basis&&basis!==note?reveal(basis,'basis','conclusion-note'):''}</section>${renderInterpretation({...value,interpretation:report})}`;
  }
  function interpretationRow(row) {
    const id=list(row.source_ids).join(':')||row.section+':'+row.title;
    return `<article class="interpretation-row" data-ui-key="interpretation-row:${key(id)}">${row.title?reveal(row.title,id+':title','interpretation-title'):''}${row.description?reveal(row.description,id+':description'):''}${row.condition?reveal(row.condition,id+':condition','interpretation-condition'):''}</article>`;
  }
  function renderInterpretation(value) {
    const report=value.interpretation||presentationReport(value),rows=conciseRows(report);
    const member=row=>{
      const cited=list(report.sources).filter(source=>list(row.source_ids).includes(source.id));
      const content=[row.title,row.description,row.condition,...cited.map(source=>source.text)].map(text).join('；');
      return /(?:开通|开卡|办理|购买|加入|新入会).{0,8}(?:PLUS|会员|省钱卡)|(?:PLUS|会员|省钱卡).{0,8}(?:开通|开卡|办理)|本单开卡/i.test(content);
    };
    const section=(kind,title,items,note='')=>items.length?`<section class="interpretation-section" data-ui-key="interpretation:${kind}"><div class="interpretation-heading"><h4>${title}</h4>${note?`<span>${note}</span>`:''}</div>${items.map(row=>interpretationRow(row)).join('')}</section>`:'';
    const opportunities=rows.filter(row=>row.section==='opportunities'&&!member(row));
    const rewards=rows.filter(row=>row.section==='rewards');
    const members=rows.filter(row=>row.section==='opportunities'&&member(row));
    const restrictions=rows.filter(row=>row.section==='restrictions');
    const points=row=>/京豆|积分|淘金币/.test(row.title);
    const body=section('opportunities','还能不能省',opportunities,report.identity?.status==='match'?'可再争取的优惠':'其他优惠待确认')+section('rewards','京豆、积分与淘金币',rewards.filter(points))+
      section('benefits','其他购后权益',rewards.filter(row=>!points(row)))+section('membership','会员优惠',members)+section('restrictions','使用条件',restrictions);
    if(!body)return '';
    return `<section class="offer-interpretation" data-ui-key="offer-interpretation" aria-label="优惠结论">${body}</section>`;
  }
  function renderPolicySnapshot(value) {
    const rows = policies(value), review = Summary.rewardReview(value);
    const rules=Summary.offerRules(value).filter((row,index,all)=>!all.slice(0,index).some(other=>
      !!original(other.raw)&&visibleText(original(other.raw))===visibleText(original(row.raw))&&
      other.raw?.scope===row.raw?.scope&&other.raw?.applies_to_text===row.raw?.applies_to_text));

    const missing = [...new Set(review.rows.map(row => row.message).concat(review.missing.length ? ['尚未读到' + review.missing.join('、') + '明细；未读到不等于没有。'] : []))];
    const pending = missing.length ? `<section class="conversation-pending" aria-label="仍需核实">${missing.map(message => `<p data-ui-key="pending:${key(message)}">${esc(message)}</p>`).join('')}</section>` : '';
    const capture = Summary.offerCapture(value);
    const captureNote = capture && !capture.complete ? '<p class="conversation-capture-note">京东优惠尚未读全，未核实的部分不计入省钱结论。</p>' : '';
    const known=[...rows.map(row=>row.raw),...list(value.offer_rules)].filter(Boolean);
    // This section displays saved source text, not generated interpretations.
    // Keep the underlying conflicting records intact, while printing identical
    // source wording once. Identity and earned/redemption direction still differ.
    const sourceCovers=presentationCovers;
    const candidates=observedRows(value).filter(row=>!known.some(raw=>{
      const scope=list(value.offer_rules).includes(raw)?'使用说明':'商品优惠';
      return row.scope===scope&&sourceCovers(raw,row.raw);
    }));
    const extra=candidates.filter((row,index)=>{
      if(candidates.slice(0,index).some(other=>other.scope===row.scope&&sourceCovers(other.raw,row.raw)&&sourceCovers(row.raw,other.raw)))return false;
      const covering=candidates.filter(other=>other!==row&&other.scope===row.scope&&sourceCovers(other.raw,row.raw)&&!sourceCovers(row.raw,other.raw));
      return !covering.length||covering.some(other=>covering.some(candidate=>!sourceCovers(candidate.raw,other.raw)&&!sourceCovers(other.raw,candidate.raw)));
    });
    const visibleExtra=sourceBlocks(rows,extra,rules);
    const restrictions = rules.length ? `<section class="offer-rules conversation-rules" data-ui-key="offer-restrictions" aria-label="重要使用限制"><div class="benefits-heading"><h4>使用限制</h4><span>${rules.length} 项</span></div>${rules.map((row,index) => `<div class="offer-rule" data-ui-key="rule:${key(row.summary)}:${index}"><p class="offer-rule-text">${row.supported ? '' : '待核实：'}${esc(row.summary)}</p>${row.detail ? `<p class="offer-rule-context">${esc(row.detail)}</p>` : ''}${row.raw?.source_text&&row.raw.source_text!==row.summary?`<p class="offer-rule-context">原文：${esc(row.raw.source_text)}</p>`:''}${renderReadingNotes(row)}</div>`).join('')}</section>` : '';

    // Group only the final presentation. A product-page discount, a future
    // reward and an unverified observation do not establish a cart deduction.
    const groups = [
      {id:'cart-applied', title:'已计入购物车金额', note:'已包含在平台合计中，不再次扣减。',
        accepts:row=>row.kind==='applied'&&row.status==='已含在合计中'},
      {id:'detail-applied', title:'商品页已享', note:'商品详情页显示的已享优惠；购物车计入情况以核价依据为准。',
        accepts:row=>row.kind==='applied'&&row.status==='商品页已享'},
      {id:'unconfirmed', title:'适用与计入状态待核实', note:'仅记录已读取内容，不据此追加省钱金额。',
        accepts:row=>row.kind!=='benefit'&&!(row.kind==='applied'&&['已含在合计中','商品页已享'].includes(row.status))},
      {id:'benefits', title:'积分与其他权益', note:'返还、到账与可用抵扣分别记录，不另行折算或扣减现金金额。',
        accepts:row=>row.kind==='benefit'},
    ];
    const renderRow = row => `<article class="policy-row policy-${row.kind}" data-ui-key="${key(row.key)}"><div class="offer-top"><span class="offer-title">${esc(row.title)}</span><span class="policy-status">${esc(row.status)}</span></div>${[row.original,...row.terms.filter(term=>!coversText(row.original,term))].filter(Boolean).map((term,index) => `<p class="policy-condition" data-ui-key="term:${index}" data-reveal-key="${key(row.key)}:${index}" data-reveal-text="${esc(term)}">${esc(term)}</p>`).join('')}${renderReadingNotes(row)}</article>`;
    const policyRows = rows.length ? `<section class="conversation-policies benefits-preview" data-ui-key="offer-policies" aria-label="已读取的优惠政策"><div class="benefits-heading"><h4>优惠明细</h4><span>${rows.length} 项</span></div><div class="policy-groups">${groups.map(group=>{
      const items=rows.filter(group.accepts);
      if(!items.length)return '';
      return `<section class="policy-group policy-group-${group.id}" data-ui-key="offer-group:${group.id}" aria-label="${group.title}"><div class="policy-group-heading"><h5>${group.title}</h5><span>${items.length} 项</span></div><p class="policy-group-note">${group.note}</p>${items.map(renderRow).join('')}</section>`;
    }).join('')}</div></section>` : '';
    const observations=visibleExtra.length?`<section class="observed-offers" data-ui-key="offer-observations" aria-label="其他已读取优惠原文"><div class="benefits-heading"><h4>${rows.length?'其他观测原文':'观测到的优惠原文'}</h4><span>${visibleExtra.length} 项</span></div><p class="conversation-capture-note">适用与计入状态待核实，保留页面原文；不从购物车合计再次扣减。</p>${visibleExtra.map(row=>`<article class="observation-row" data-ui-key="raw:${key(row.key)}"><span class="small">${esc(row.scope)} · ${esc(row.status)}</span><p class="policy-condition" data-reveal-key="raw:${key(row.key)}" data-reveal-text="${esc(row.text)}">${esc(row.text)}</p>${renderReadingNotes(row)}</article>`).join('')}</section>`:'';
    return policyRows + observations + restrictions + pending + captureNote;
  }

  function renderRevealControls() {
    return '<div class="result-reveal-controls" data-ui-key="result-reveal-controls" data-reveal-controls hidden><span class="result-reveal-label" data-reveal-label role="status"></span><div class="result-reveal-actions"><button type="button" data-reveal-action="toggle" aria-pressed="false">暂停展示</button><button type="button" data-reveal-action="all">直接看完整结果</button></div></div>';
  }
  function swipeIndex(current, count, dx, dy, width) {
    if (count < 2 || Math.abs(dx) < Math.max(48, (width || 0) * .14) || Math.abs(dx) <= Math.abs(dy) * 1.25) return current;
    return Math.max(0, Math.min(count - 1, current + (dx < 0 ? 1 : -1)));
  }
  // Reconcile live snapshots in place. Keeping keyed panes and form elements
  // avoids resetting selection, nested scroll positions and assistive focus.
  function patchNode(current, next) {
    if (current.nodeType !== next.nodeType || current.nodeName !== next.nodeName) {
      current.replaceWith(next.cloneNode(true)); return;
    }
    if (current.nodeType === 3) { if (current.nodeValue !== next.nodeValue) current.nodeValue = next.nodeValue; return; }
    if (current.nodeType !== 1) return;
    // Display controls and a revealed prefix belong to ResultReveal. A task
    // snapshot must not replace them with the full sentence between ticks.
    if (current.hasAttribute('data-reveal-controls') && next.hasAttribute('data-reveal-controls')) return;
    const managed = current.hasAttribute('data-reveal-managed'), busy=current.getAttribute('aria-busy')==='true', pressed=current.classList.contains('is-pressed');
    const sameReveal = managed && current.getAttribute('data-reveal-key') === next.getAttribute('data-reveal-key') &&
      current.getAttribute('data-reveal-text') === next.getAttribute('data-reveal-text');
    for (const attribute of [...current.attributes]) if (!next.hasAttribute(attribute.name) && !(current.tagName === 'DETAILS' && attribute.name === 'open') && !(managed && attribute.name === 'data-reveal-managed') && !(busy&&['aria-busy','disabled'].includes(attribute.name))) current.removeAttribute(attribute.name);
    for (const attribute of [...next.attributes]) if (current.getAttribute(attribute.name) !== attribute.value) current.setAttribute(attribute.name, attribute.value);
    if(pressed)current.classList.add('is-pressed');
    if (sameReveal) return;
    if (['TEXTAREA','INPUT','SELECT'].includes(current.tagName) && current === current.ownerDocument.activeElement) return;
    const existing = [...current.childNodes], keyed = new Map(existing.filter(node => node.nodeType === 1 && node.getAttribute('data-ui-key')).map(node => [node.getAttribute('data-ui-key'), node]));
    const used = new Set();
    let cursor = current.firstChild;
    for (const child of [...next.childNodes]) {
      const childKey = child.nodeType === 1 && child.getAttribute('data-ui-key');
      let match = childKey ? keyed.get(childKey) : existing.find(node => !used.has(node) && !(node.nodeType === 1 && node.getAttribute('data-ui-key')) && node.nodeType === child.nodeType && node.nodeName === child.nodeName);
      if (match && (match.nodeType !== child.nodeType || match.nodeName !== child.nodeName)) match = null;
      if (match) { used.add(match); if (match !== cursor) current.insertBefore(match, cursor); patchNode(match, child); cursor = match.nextSibling; }
      else { match = child.cloneNode(true); current.insertBefore(match, cursor); used.add(match); }
    }
    for (const child of [...current.childNodes]) if (!used.has(child)) current.removeChild(child);
  }
  return {purchase, policies, observedRows, renderPolicies, renderPlatformSummary, renderPlatformTab, renderProductHeader, renderDossier, renderConclusion, renderRevealControls, swipeIndex, patchNode};
});

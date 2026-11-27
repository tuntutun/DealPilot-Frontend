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
  function purchase(row) {
    return {...row.purchase, observation_source: row.source, platform: row.platform,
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
    const distinct=rows.filter((row,index)=>!rows.slice(0,index).some(other=>
      other.status===row.status&&other.kind===row.kind&&!conflictingFacts(other.raw,row.raw)&&
      coversText(other.original,row.original)&&coversText(row.original,other.original)&&
      coversText([other.original,...other.terms].join('；'),[row.original,...row.terms].join('；'))&&
      coversText([row.original,...row.terms].join('；'),[other.original,...other.terms].join('；'))));
    const keys = new Map();
    return distinct.map(row => { const count = keys.get(row.key) || 0; keys.set(row.key, count + 1); return {...row, key: row.key + ':' + count}; });
  }
  // Compare presentation text only. Saved facts, evidence and price calculations
  // stay untouched; decimals and the association between labels and money survive.
  function sourceProfile(value) {
    let normalized = text(value).normalize('NFKC').replace(/超級级立减|超級立减/g,'超级立减').toLowerCase();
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
    return {compact,clauses,numbers,layout,key:compact};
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
  function observedRows(value) {
    const source=value.observation_source||{}, rows=[];
    const add=(items,scope,status,rank)=>list(items).forEach(item=>{
      const raw=typeof item==='string'?item:item?.source_text||item?.text||item?.label||item?.reason_text;
      if(!text(raw))return;
      const entry={text:text(raw),scope,status,key:scope+':'+sourceProfile(raw).key,raw:item,rank};
      const existing=rows.find(row=>row.scope===scope&&!conflictingFacts(row.raw,item)&&coversText(row.text,raw)&&coversText(raw,row.text));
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
    return rows.filter(row=>{
      const covering=rows.filter(other=>other!==row&&other.scope===row.scope&&other.rank>=row.rank&&!conflictingFacts(other.raw,row.raw)&&coversText(other.text,row.text)&&!coversText(row.text,other.text));
      // An ambiguous fragment may belong to different coupons. Keep it rather
      // than arbitrarily assigning it to one set of eligibility conditions.
      const maximal=covering.filter(other=>!covering.some(candidate=>candidate!==other&&coversText(candidate.text,other.text)&&!coversText(other.text,candidate.text)));
      return maximal.length!==1;
    }).map(row=>{const count=keyCounts.get(row.key)||0;keyCounts.set(row.key,count+1);return {...row,key:row.key+':'+count};});
  }
  function renderPolicies(value) {
    const rows = policies(value), rules = Summary.offerRules(value), review = Summary.rewardReview(value);
    const restrictions = rules.length ? `<section class="offer-rules conversation-rules" aria-label="重要使用限制">${rules.map((row,index) => `<div class="offer-rule" data-ui-key="rule:${key(row.summary)}:${index}"><p class="offer-rule-text">${row.supported ? '' : '待核实：'}${esc(row.summary)}</p>${row.detail ? `<p class="offer-rule-context">${esc(row.detail)}</p>` : ''}${row.raw?.source_text&&row.raw.source_text!==row.summary?`<p class="offer-rule-context">原文：${esc(row.raw.source_text)}</p>`:''}</div>`).join('')}</section>` : '';
    const policyRows = rows.length ? `<section class="conversation-policies benefits-preview" aria-label="已读取的优惠政策"><div class="benefits-heading"><h4>优惠与权益</h4><span>${rows.length} 项</span></div>${rows.map(row => `<article class="policy-row policy-${row.kind}" data-ui-key="${key(row.key)}"><div class="offer-top"><span class="offer-title">${esc(row.title)}</span><span class="policy-status">${esc(row.status)}</span></div>${[row.original,...row.terms.filter(term=>!coversText(row.original,term))].filter(Boolean).map((term,index) => `<p class="policy-condition" data-ui-key="term:${index}" data-reveal-key="${key(row.key)}:${index}" data-reveal-text="${esc(term)}">${esc(term)}</p>`).join('')}</article>`).join('')}</section>` : '';
    const missing = review.rows.map(row => row.message).concat(review.missing.length ? ['尚未读到' + review.missing.join('、') + '明细；未读到不等于没有。'] : []);
    const pending = missing.length ? `<section class="conversation-pending" aria-label="仍需核实">${missing.map(message => `<p data-ui-key="pending:${key(message)}">${esc(message)}</p>`).join('')}</section>` : '';
    const capture = Summary.offerCapture(value);
    const captureNote = capture && !capture.complete ? '<p class="conversation-capture-note">京东优惠尚未读全，未核实的部分不计入省钱结论。</p>' : '';
    const known=[...Summary.offerRows(value).map(row=>row.raw),...Summary.benefits(value).map(row=>row.raw),...list(value.offer_rules)].filter(Boolean);
    // This section displays saved source text, not generated interpretations.
    // Keep the underlying conflicting records intact, while printing identical
    // source wording once. Identity and earned/redemption direction still differ.
    const differentOrigin=(a={},b={})=>['platform','product','shop','offer_id','benefit_type'].some(field=>a[field]&&b[field]&&a[field]!==b[field])||
      ['program','direction','unit'].some(field=>a.reward?.[field]&&b.reward?.[field]&&a.reward[field]!==b.reward[field]);
    const candidates=observedRows(value).filter(row=>!known.some(raw=>{
      const scope=list(value.offer_rules).includes(raw)?'使用说明':'商品优惠';
      return row.scope===scope&&!differentOrigin(raw,row.raw)&&coversText(raw.source_text||raw.text||'',row.text);
    }));
    const extra=candidates.filter((row,index)=>{
      if(candidates.slice(0,index).some(other=>other.scope===row.scope&&!differentOrigin(other.raw,row.raw)&&coversText(other.text,row.text)&&coversText(row.text,other.text)))return false;
      const covering=candidates.filter(other=>other!==row&&other.scope===row.scope&&!differentOrigin(other.raw,row.raw)&&coversText(other.text,row.text)&&!coversText(row.text,other.text));
      return !covering.length||covering.some(other=>covering.some(candidate=>!coversText(candidate.text,other.text)&&!coversText(other.text,candidate.text)));
    });
    const observations=extra.length?`<section class="observed-offers" aria-label="其他已读取优惠原文"><div class="benefits-heading"><h4>${rows.length?'其他优惠原文':'优惠原文'}</h4><span>${extra.length} 项</span></div><p class="conversation-capture-note">保留读取原文，适用条件待核实；不从购物车合计再次扣减。</p>${extra.map(row=>`<article class="observation-row" data-ui-key="raw:${key(row.key)}"><span class="small">${esc(row.scope)} · ${esc(row.status)}</span><p class="policy-condition" data-reveal-key="raw:${key(row.key)}" data-reveal-text="${esc(row.text)}">${esc(row.text)}</p></article>`).join('')}</section>`:'';
    return restrictions + policyRows + observations + pending + captureNote;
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
    const managed = current.hasAttribute('data-reveal-managed');
    const sameReveal = managed && current.getAttribute('data-reveal-key') === next.getAttribute('data-reveal-key') &&
      current.getAttribute('data-reveal-text') === next.getAttribute('data-reveal-text');
    for (const attribute of [...current.attributes]) if (!next.hasAttribute(attribute.name) && !(current.tagName === 'DETAILS' && attribute.name === 'open') && !(managed && attribute.name === 'data-reveal-managed')) current.removeAttribute(attribute.name);
    for (const attribute of [...next.attributes]) if (current.getAttribute(attribute.name) !== attribute.value) current.setAttribute(attribute.name, attribute.value);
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
  return {purchase, policies, observedRows, renderPolicies, renderRevealControls, swipeIndex, patchNode};
});

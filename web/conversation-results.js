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
    return {...row.purchase, platform: row.platform,
      offer_rules: list(row.purchase?.offer_rules).length ? row.purchase.offer_rules : list(row.source?.offer_rules),
      offer_ledger: list(row.purchase?.offer_ledger).length ? row.purchase.offer_ledger : list(row.source?.offers)};
  }
  // Project the existing deduplication and verification rules. No new price or
  // eligibility inference belongs in the conversation presentation.
  function policies(value) {
    const rows = Summary.offerRows(value).map(row => ({
      key: 'offer:' + (row.raw.fact_id || [row.title, row.source, row.raw.scope || ''].join('|')),
      title: row.title, status: row.status, kind: row.group,
      terms: [...new Set([row.scopeNote, ...row.details].filter(Boolean))],
    }));
    for (const row of Summary.benefits(value)) rows.push({
      key: 'benefit:' + (row.raw.fact_id || row.source || row.title), title: row.amount || row.title,
      status: row.redemption || row.points || ['gift','later_reward'].includes(row.type) ? row.state : '适用条件待核实',
      kind: 'benefit', terms: [...new Set([row.scopeNote, row.condition || row.source, row.expiry && '有效期：' + row.expiry, row.redemptionText].filter(Boolean))],
    });
    const keys = new Map();
    return rows.map(row => { const count = keys.get(row.key) || 0; keys.set(row.key, count + 1); return {...row, key: row.key + ':' + count}; });
  }
  function renderPolicies(value) {
    const rows = policies(value), rules = Summary.offerRules(value), review = Summary.rewardReview(value);
    const restrictions = rules.length ? `<section class="offer-rules conversation-rules" aria-label="重要使用限制">${rules.map((row,index) => `<div class="offer-rule" data-ui-key="rule:${key(row.summary)}:${index}"><p class="offer-rule-text">${row.supported ? '' : '待核实：'}${esc(row.summary)}</p>${row.detail ? `<p class="offer-rule-context">${esc(row.detail)}</p>` : ''}</div>`).join('')}</section>` : '';
    const policyRows = rows.length ? `<section class="conversation-policies benefits-preview" aria-label="已读取的优惠政策"><div class="benefits-heading"><h4>优惠与权益</h4><span>${rows.length} 项</span></div>${rows.map(row => `<article class="policy-row policy-${row.kind}" data-ui-key="${key(row.key)}"><div class="offer-top"><span class="offer-title">${esc(row.title)}</span><span class="policy-status">${esc(row.status)}</span></div>${row.terms.map((term,index) => `<p class="policy-condition" data-ui-key="term:${index}" data-reveal-key="${key(row.key)}:${index}" data-reveal-text="${esc(term)}">${esc(term)}</p>`).join('')}</article>`).join('')}</section>` : '';
    const missing = review.rows.map(row => row.message).concat(review.missing.length ? ['尚未读到' + review.missing.join('、') + '明细；未读到不等于没有。'] : []);
    const pending = missing.length ? `<section class="conversation-pending" aria-label="仍需核实">${missing.map(message => `<p data-ui-key="pending:${key(message)}">${esc(message)}</p>`).join('')}</section>` : '';
    const capture = Summary.offerCapture(value);
    const captureNote = capture && !capture.complete ? '<p class="conversation-capture-note">京东优惠尚未读全，未核实的部分不计入省钱结论。</p>' : '';
    return restrictions + policyRows + pending + captureNote;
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
  return {purchase, policies, renderPolicies, renderRevealControls, swipeIndex, patchNode};
});

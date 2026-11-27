const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Reveal = require('../web/result-reveal');
const Results = require('../web/conversation-results');

for (const amount of ['259.99元', '1,099.50', '−¥56.85', '539京豆', '539 京豆', '+￥1,099.50元', '￥−56.85', '12%', '9.5折', '2件', '37积分', '50淘金币', '100金币', '2026', '２５９．９９元']) {
  test(amount + ' is displayed atomically', () => {
    assert.deepEqual(Reveal.splitDisplayUnits(amount), [amount]);
    assert.equal(Reveal.appendNext(amount, ''), amount);
  });
}

test('graphemes and exact original text survive every display step', () => {
  const full = '积分抵259.99元；京豆539 京豆，券−¥56.85。合计1,099.50，👩🏽‍💻e\u0301\n选1️⃣件。';
  const units = Reveal.splitDisplayUnits(full);
  assert.equal(units.join(''), full);
  assert.ok(units.includes('👩🏽‍💻')); assert.ok(units.includes('e\u0301')); assert.ok(units.includes('1️⃣'));
  let shown = '';
  units.forEach((unit, index) => { shown = Reveal.appendNext(full, shown); assert.equal(shown, units.slice(0, index + 1).join('')); });
  assert.equal(shown, full);
  assert.equal(Reveal.appendNext('合计259.99元', '合计259.', 0), '合计');
  assert.equal(Reveal.appendNext('合计259.99元', '旧结论'), '合');
});

test('browser fallback keeps surrogate pairs and exposes no backend dependency', () => {
  const context = {Intl: {}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/result-reveal'), 'utf8'), context);
  assert.deepEqual(Array.from(context.ResultReveal.splitDisplayUnits('😀259.99元')), ['😀', '259.99元']);
  assert.equal(typeof context.ResultReveal.create, 'function');
});

const policy = (text = '积分可抵259.99元', key = 'one') => ({key, text});
test('pause, platform switches and repeated snapshots keep independent positions', () => {
  const model = Reveal.createModel();
  model.sync('jd', [policy()]); model.sync('tb', [policy('淘宝优惠')]);
  assert.equal(model.advance('jd', 2).text, '积分');
  model.pause('jd'); assert.equal(model.advance('jd'), null);
  assert.equal(model.advance('tb').text, '淘');
  model.sync('jd', [policy()]);
  assert.equal(model.visible('jd', 'one'), '积分'); assert.equal(model.status('jd').paused, true);
  model.resume('jd'); assert.equal(model.advance('jd', 3).text, '积分可抵259.99元');
  assert.equal(model.visible('tb', 'one'), '淘');
});

test('a restored session resumes once without storing the policy text', () => {
  const model = Reveal.createModel(); model.sync('jd', [policy()]); model.advance('jd', 2); model.pause('jd');
  const snapshot = JSON.parse(JSON.stringify(model.serialize()));
  assert.doesNotMatch(JSON.stringify(snapshot), /259|积分|one/);
  const restored = Reveal.createModel(snapshot); restored.sync('jd', [policy()]);
  assert.equal(restored.visible('jd', 'one'), '积分'); assert.equal(restored.status('jd').paused, true);
  restored.showAll('jd');
  const again = Reveal.createModel(restored.serialize()); again.sync('jd', [policy()]);
  assert.equal(again.visible('jd', 'one'), policy().text); assert.equal(again.status('jd').pending, false);
});

test('corrected facts replace obsolete text in full and never interpolate numbers', () => {
  const model = Reveal.createModel(); model.sync('jd', [policy()]); model.advance('jd', 3);
  model.sync('jd', [policy('积分可抵25.99元')]);
  assert.equal(model.visible('jd', 'one'), '积分可抵25.99元');
  const restored = Reveal.createModel(model.serialize()); restored.sync('jd', [policy('积分可抵2.59元')]);
  assert.equal(restored.visible('jd', 'one'), '积分可抵2.59元');
});

test('cancellation stops presentation while retaining full results; direct-full is local', () => {
  const model = Reveal.createModel(); model.sync('jd', [policy()]); model.advance('jd');
  model.sync('jd', [policy()], {stopped: true}); model.resume('jd');
  assert.equal(model.advance('jd'), null); assert.equal(model.visible('jd', 'one'), '积');
  model.showAll('jd'); assert.equal(model.visible('jd', 'one'), policy().text);
  const record = Reveal.createModel(); record.sync('jd', [policy()], {stopped: true});
  assert.equal(record.visible('jd', 'one'), policy().text);
});

test('reduced motion and direct-full preferences also apply to newly received paragraphs', () => {
  const model = Reveal.createModel(); model.sync('jd', [policy()], {reducedMotion: true});
  assert.equal(model.visible('jd', 'one'), policy().text);
  model.showAll('jd'); model.sync('jd', [policy(), policy('新增条件', 'two')]);
  assert.equal(model.visible('jd', 'two'), '新增条件');
  model.sync('jd', [policy('另一条', 'three')]); assert.equal(model.status('jd').total, 1);
});

class Target {
  constructor() { this.listeners = new Map(); }
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn); }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  emit(type, event = {}) { for (const fn of this.listeners.get(type) || []) fn(event); }
}
class Node extends Target {
  constructor(attrs = {}, text = '') {
    super(); this.attrs = new Map(Object.entries(attrs)); this.textContent = text; this.hidden = false;
    this.scrollTop = 83; this.nodeType = 1; this.nodeName = this.tagName = 'P'; this.ownerDocument = {};
    this.classes = new Set(); this.classList = {toggle: (name, on) => on ? this.classes.add(name) : this.classes.delete(name)};
    this.matches = new Map(); this.groups = new Map();
  }
  get attributes() { return [...this.attrs].map(([name, value]) => ({name, value})); }
  getAttribute(key) { return this.attrs.get(key) ?? null; }
  hasAttribute(key) { return this.attrs.has(key); }
  setAttribute(key, value) { this.attrs.set(key, String(value)); }
  removeAttribute(key) { this.attrs.delete(key); }
  querySelector(selector) { return this.matches.get(selector) || null; }
  querySelectorAll(selector) { return this.groups.get(selector) || []; }
  contains() { return true; }
}
function harness({reduced = false, storage: providedStorage} = {}) {
  let now = 0, next = 1;
  const timers = new Map();
  const clock = {setTimeout(fn, delay) { const id = next++; timers.set(id, {fn, at: now + delay}); return id; }, clearTimeout(id) {timers.delete(id);} };
  function advance(ms) {
    const end = now + ms;
    for (;;) {
      const pending = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!pending) break;
      const [id, timer] = pending; timers.delete(id); now = timer.at; timer.fn();
    }
    now = end;
  }
  const document = new Target(), window = new Target(), motion = new Target();
  document.hidden = false; motion.matches = reduced; window.matchMedia = () => motion;
  const saved = new Map(), storage = providedStorage || {getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value)};
  const nodes = {jd: new Node({'data-reveal-key': 'one', 'data-reveal-text': '积分可抵259.99元'}, '积分可抵259.99元'),
    tb: new Node({'data-reveal-key': 'two', 'data-reveal-text': '淘宝优惠'}, '淘宝优惠')};
  const panes = Object.fromEntries(Object.entries(nodes).map(([key, node]) => {
    const pane = new Node({'data-platform-key': key}); pane.groups.set('[data-reveal-key][data-reveal-text]', [node]); return [key, pane];
  }));
  const container = new Node(), controls = new Node(), toggle = new Node(), all = new Node(), label = new Node();
  controls.matches.set('[data-reveal-action="toggle"]', toggle); controls.matches.set('[data-reveal-action="all"]', all); controls.matches.set('[data-reveal-label]', label);
  container.matches.set('[data-reveal-controls]', controls); container.groups.set('.platform-result', Object.values(panes));
  const updates = [], reveal = Reveal.create({window, document, storage, clock});
  const mount = (activeKey = 'jd', stopped = false) => reveal.mount({taskId: 'task-1', container, activeKey, stopped, onAppend: key => updates.push(key)});
  return {reveal, mount, nodes, panes, container, controls, toggle, all, label, document, window, motion, storage, timers, advance, updates};
}

test('controller advances only active platform, preserves scroll, and never replays on mount', () => {
  const h = harness(); h.mount(); assert.equal(h.nodes.jd.textContent, ''); assert.equal(h.controls.hidden, false);
  h.advance(68); assert.equal(h.nodes.jd.textContent, '积分'); assert.equal(h.nodes.tb.textContent, '');
  assert.equal(h.panes.jd.scrollTop, 83); h.mount('tb'); h.advance(34);
  assert.equal(h.nodes.tb.textContent, '淘'); assert.equal(h.nodes.jd.textContent, '积分');
  h.mount('jd'); assert.equal(h.nodes.jd.textContent, '积分'); h.advance(34); assert.equal(h.nodes.jd.textContent, '积分可');
  assert.deepEqual(h.updates, ['jd', 'jd', 'tb', 'jd']); h.reveal.destroy(); assert.equal(h.timers.size, 0);
});

test('pause and direct-full controls do not run task actions or alter other platforms', () => {
  const h = harness(); h.mount(); h.advance(34); h.reveal.toggle();
  assert.equal(h.label.textContent, '文字展示已暂停'); h.advance(1000); assert.equal(h.nodes.jd.textContent, '积');
  h.reveal.toggle(); h.advance(34); assert.equal(h.nodes.jd.textContent, '积分');
  h.reveal.showAll(); assert.equal(h.nodes.jd.textContent, '积分可抵259.99元'); assert.equal(h.nodes.tb.textContent, '');
  assert.equal(h.controls.hidden, true); h.advance(1000); assert.equal(h.nodes.tb.textContent, '');
  h.reveal.destroy();
});

test('hidden tabs, back-forward cache and route suspension stop timers without losing the cursor', () => {
  const h = harness(); h.mount(); h.advance(34);
  h.document.hidden = true; h.document.emit('visibilitychange'); h.advance(5000); assert.equal(h.nodes.jd.textContent, '积');
  h.document.hidden = false; h.document.emit('visibilitychange'); h.advance(34); assert.equal(h.nodes.jd.textContent, '积分');
  h.window.emit('pagehide'); h.advance(5000); assert.equal(h.nodes.jd.textContent, '积分');
  h.window.emit('pageshow'); h.advance(34); assert.equal(h.nodes.jd.textContent, '积分可');
  h.reveal.suspend(); h.advance(5000); assert.equal(h.nodes.jd.textContent, '积分可');
  h.mount(); h.advance(34); assert.equal(h.nodes.jd.textContent, '积分可抵'); h.reveal.destroy();
});

test('refresh restores presentation progress and deleting a task forgets its display state', () => {
  const first = harness(); first.mount(); first.advance(68); first.reveal.destroy();
  const second = harness({storage: first.storage}); second.mount(); assert.equal(second.nodes.jd.textContent, '积分');
  second.reveal.forget('task-1'); second.mount(); assert.equal(second.nodes.jd.textContent, ''); second.reveal.destroy();
});

test('reduced-motion changes reveal complete text and cancel pending animation', () => {
  const h = harness(); h.mount(); h.advance(34); h.motion.matches = true; h.motion.emit('change');
  assert.equal(h.nodes.jd.textContent, '积分可抵259.99元'); assert.equal(h.nodes.tb.textContent, '淘宝优惠');
  assert.equal(h.controls.hidden, true); assert.equal(h.timers.size, 0); h.reveal.destroy();
  const fresh = harness({reduced: true}); fresh.mount(); assert.equal(fresh.nodes.jd.textContent, '积分可抵259.99元'); fresh.reveal.destroy();
});

test('cancelled task keeps the visible prefix and exposes its already saved full text', () => {
  const h = harness(); h.mount(); h.advance(34); h.mount('jd', true); h.advance(5000);
  assert.equal(h.nodes.jd.textContent, '积'); assert.equal(h.toggle.hidden, true); assert.match(h.all.textContent, /已保存/);
  h.reveal.showAll(); assert.equal(h.nodes.jd.textContent, '积分可抵259.99元'); h.reveal.destroy();
});

test('snapshot reconciliation preserves a managed prefix and reveal-control identity', () => {
  const attrs = {'data-reveal-key': 'one', 'data-reveal-text': '积分可抵259.99元'};
  const current = new Node({...attrs, 'data-reveal-managed': 'true'}, '积分'), next = new Node(attrs, '积分可抵259.99元');
  // Intentionally no child-node API: a same-source snapshot must not descend.
  Results.patchNode(current, next); assert.equal(current.textContent, '积分'); assert.equal(current.getAttribute('data-reveal-managed'), 'true');
  const controls = new Node({'data-reveal-controls': '', 'data-reveal-state': 'paused'});
  Results.patchNode(controls, new Node({'data-reveal-controls': ''})); assert.equal(controls.getAttribute('data-reveal-state'), 'paused');
});

test('only policy prose opts into reveal; restrictions and task controls stay independent', () => {
  const html = Results.renderPolicies({offer_ledger: [{fact_id: 'x', label: '积分抵扣', condition: '积分可抵259.99元', source_text: '积分可抵259.99元', verification: 'image_verified'}]});
  assert.match(html, /data-reveal-key=/); assert.match(html, /data-reveal-text="积分可抵259.99元"/);
  const controls = Results.renderRevealControls(); assert.match(controls, /data-reveal-action="toggle"/); assert.doesNotMatch(controls, /data-action=|data-control=|data-guided=/);
});

test('task pause freezes frontend output until real task resume while preserving decimals',()=>{
  const model=Reveal.createModel();model.sync('jd',[{key:'amount',text:'核价 ¥259.99'}]);model.advance('jd',2);
  const shown=model.visible('jd','amount');model.sync('jd',[{key:'amount',text:'核价 ¥259.99'}],{paused:true});
  assert.equal(model.advance('jd',100),null);assert.equal(model.visible('jd','amount'),shown);
  model.sync('jd',[{key:'amount',text:'核价 ¥259.99'}],{paused:false});model.advance('jd',100);assert.equal(model.visible('jd','amount'),'核价 ¥259.99');
});

test('unreached offer containers hide their borders and stay visible once their text begins',()=>{
  const h=harness(),block=new Node({'data-reveal-block':''}),nextBlock=new Node({'data-reveal-block':''});
  const next=new Node({'data-reveal-key':'later','data-reveal-text':'下一项优惠'},'下一项优惠');
  h.panes.jd.groups.set('[data-reveal-key][data-reveal-text]',[h.nodes.jd,next]);
  block.groups.set('[data-reveal-key][data-reveal-text]',[h.nodes.jd]);nextBlock.groups.set('[data-reveal-key][data-reveal-text]',[next]);
  h.panes.jd.groups.set('[data-reveal-block]',[block,nextBlock]);
  h.mount();assert.equal(block.hidden,true);assert.equal(nextBlock.hidden,true);
  h.advance(34);assert.equal(block.hidden,false);assert.equal(nextBlock.hidden,true);
  h.mount();assert.equal(block.hidden,false);assert.equal(nextBlock.hidden,true);
  h.reveal.showAll();assert.equal(block.hidden,false);assert.equal(nextBlock.hidden,false);h.reveal.destroy();
});

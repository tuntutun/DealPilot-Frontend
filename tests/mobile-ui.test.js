const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const MobileModel = require('../web/mobile-model');
const source = fs.readFileSync(path.join(__dirname, '../web/mobile-app.js'), 'utf8');
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return {promise, resolve, reject}; };
const reply = (body, status = 200) => ({ok: status >= 200 && status < 300, status, json: async () => body});
const tick = () => new Promise(resolve => setImmediate(resolve));
const quoteSourceFixture = require('./fixtures/quote-source-b9.json');

// Execute the shipped controller with real presentation modules. The small DOM
// boundary below only records markup/focus; layout is covered by browser QA.
async function harness(handler, options = {}) {
  const elements = new Map(), requests = [], readers = [], documentEvents = new Map(), windowEvents = new Map();
  let document;
  class Element {
    constructor(id, owner = null) { this.id = id; this.owner = owner; this.value = ''; this.open = false; this.isConnected = true; this.selectionStart = 0; this.selectionEnd = 0; this.scrollTop = 0; this.children = []; this.listeners = {}; }
    set innerHTML(value) {
      this.html = value;
      for (const [key, el] of elements) if (el.owner === this) { el.isConnected = false; elements.delete(key); }
      for (const m of value.matchAll(/\bid="([^"]+)"/g)) elements.set(m[1], new Element(m[1], this));
      for (const m of value.matchAll(/<textarea[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/textarea>/g)) {
        elements.get(m[1]).value = m[2].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      }
      this.scroll = new Element('', this);
    }
    get innerHTML() { return this.html || ''; }
    querySelector(query) { return query === '.scroll' ? this.scroll : null; }
    querySelectorAll() { return []; }
    contains(el) { return el?.owner === this && el.isConnected; }
    scrollTo(x, y) { this.scrollTop = y; }
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
    setAttribute(name, value) { (this.attributes ||= {})[name] = String(value); }
    removeAttribute(name) { if(this.attributes)delete this.attributes[name]; }
    focus() { document.activeElement = this; }
    append(el) { this.children.push(el); }
    remove() { this.isConnected = false; }
    addEventListener(name, fn) { this.listeners[name] = fn; }
    showModal() { this.open = true; }
    close() { this.open = false; }
  }
  for (const id of ['app', 'sheet', 'toast-region', 'image-file']) elements.set(id, new Element(id));
  document = {hidden: false, activeElement: null, documentElement: {dataset: {}},
    getElementById: id => elements.get(id) || null, createElement: () => new Element(''),
    addEventListener: (name, fn) => documentEvents.set(name, fn)};
  class Reader { readAsDataURL(file) { this.file = file; readers.push(this); } }
  class Events { addEventListener() {} close() {} }
  const location = {href: 'http://127.0.0.1:8787/', origin: 'http://127.0.0.1:8787', hash: ''};
  const sandbox = {document, location, history: {replaceState: (a, b, hash) => { location.hash = hash; }},
    URL, URLSearchParams, AbortController, FileReader: Reader, HTMLImageElement: Element, EventSource: Events,
    setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
    fetch: async (url, options) => {
      const request = {url, ...options, body: options.body ? JSON.parse(options.body) : undefined}; requests.push(request);
      return handler ? handler(request, requests) : reply(url === '/api/tasks?archived=all' ? [] : {});
    }, MobileModel, ProductProposal: require('../web/product-proposal'), HandoffSupplement: require('../web/handoff-supplement'),
    PurchaseSummary: require('../web/purchase-summary'), ConversationResults: require('../web/conversation-results'),
    ProductLink: require('../web/product-link'), HomeComposer: options.homeComposer, ResultReveal: options.resultReveal, sessionStorage:options.sessionStorage, addEventListener: (name, fn) => windowEvents.set(name, fn)};
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  // Keep production encapsulation unchanged; expose existing functions only in this isolated test VM.
  const exposed = source.replace(/\}\)\(\);\s*$/, 'globalThis.testApp={state,refresh,selectTask,control,guided,legacy,createTask,render,actions,quoteDetail,quotesView,taskView,webChoices,invKey,update,resultPages,selectResult,confirmDeleteTask,confirmDeleteScreenshots,deleteSaved,primaryState};})();');
  assert.notEqual(exposed, source, 'controller test seam must match the IIFE boundary');
  vm.runInContext(exposed, sandbox, {filename: 'mobile-app.js'});
  await tick();
  requests.length = 0;
  return {...sandbox.testApp, elements, requests, readers, document, documentEvents, windowEvents,
    posts: () => requests.filter(r => r.method === 'POST'), html: () => elements.get('app').innerHTML,
    attach(t) { this.state.taskId = t.id; this.state.task = t; this.state.tasks = [t]; this.state.view = 'task'; this.state.renderKey = ''; }};
}
function demand(id = 'task-a', handoff = 'handoff-a') {
  return {id, revision: 1, status: 'HUMAN_WAIT', phase: 'DEMAND', platform: 'JD', input: {text: '耳机', quantity: 1},
    context: {runtime: {side: 'SOURCE'}, guided: {step: 'confirm_demand', platform: 'JD'}},
    manual_request: {id: handoff, type: 'guided_demand', platform: 'JD', review: {product: '耳机', query: '耳机'},
      buttons: [{id: 'confirm_search', label: '确认并搜索'}, {id: 'revise_demand', label: '修改需求'}]}};
}

test('actual b9 history and archived cards bind 7899 to the source Taobao report', async () => {
  const t=structuredClone(quoteSourceFixture),h=await harness();h.attach(t);
  for(const view of ['history']){
    h.state.view=view;h.render(true);
    const card=h.html().match(/<button class="task-card"[\s\S]*?<\/button>/)?.[0];
    assert.ok(card);assert.match(card,/淘宝 \/ 天猫 · 待结算合计 ¥7,899\.00/);
    assert.doesNotMatch(card,/京东 · 待结算合计/);
  }
  t.archived_at='2026-11-25T07:00:00Z';h.state.view='history';h.state.archived=true;h.render(true);
  assert.match(h.html(),/淘宝 \/ 天猫 · 待结算合计 ¥7,899\.00/);
  assert.doesNotMatch(h.html(),/京东 · 待结算合计/);
});

test('b9 result and evidence detail keep the verified source and unquoted JD target separate', async () => {
  const t=structuredClone(quoteSourceFixture),h=await harness();h.attach(t);h.render(true);
  const html=h.html(),source=html.split('data-platform-key="source"')[1]?.split('data-platform-key="target"')[0];
  const target=html.split('data-platform-key="target"')[1];
  assert.match(source,/淘宝 \/ 天猫/);assert.match(source,/7899\.00/);
  assert.match(target,/京东/);assert.match(target,/待核价/);assert.doesNotMatch(target,/7,899\.00/);
  h.quoteDetail(0);assert.match(h.elements.get('sheet').innerHTML,/淘宝 \/ 天猫 · 购买依据/);
  assert.match(h.elements.get('sheet').innerHTML,/¥7899\.00/);
  h.quoteDetail(1);assert.match(h.elements.get('sheet').innerHTML,/京东 · 购买依据/);
  assert.doesNotMatch(h.elements.get('sheet').innerHTML,/7899\.00|7,899\.00/);
});

test('a list-card amount with unknown origin never borrows the active task platform', async () => {
  const t=structuredClone(quoteSourceFixture);delete t.context.source_platform;delete t.context.platform_reports.source.platform;
  const h=await harness();h.attach(t);h.state.view='history';h.render(true);
  assert.match(h.html(),/平台待确认 · 待结算合计 ¥7,899\.00/);
  assert.doesNotMatch(h.html(),/京东 · 待结算合计/);
});

test('JD cart breakdown cannot appear to supply three missing product offer tabs', async () => {
  const ref='76d6c32a99fe417d912740b074d4ee67',cartRef='7693fe3c4f804188a39808cdb81753eb';
  const t={id:'a2b9d7b9-5c16-4c81-8b82-21ee787d2fda',status:'COMPLETED',phase:'DONE',platform:'JD',input:{text:'口红'},
    context:{guided:{step:'result'},platform_reports:{target:{platform:'JD',cart_frame_ref:cartRef,cart_offer_scope:'cart:'+cartRef,
      cart:{quote_scope:'user_selected_cart',basket_total_minor:23900},
      offer_evidence:[{ref,url:'/artifacts/a2b9d7b9-5c16-4c81-8b82-21ee787d2fda/screen-'+ref+'.png',route:'购物车 / 明细',scope:'cart:earlier',tab:null,tab_selection_verified:false}],
      purchase:{platform:'JD',baseline:{status:'verified',amount_minor:23900,evidence_ref:cartRef,price_basis:'user_selected_cart_total'},
        offer_capture:{platform:'JD',status:'unverified',reason:'未保留逐页签核验记录',tabs:[]},missing_information:[]}}}}};
  const h=await harness();h.attach(t);h.quoteDetail(0);const html=h.elements.get('sheet').innerHTML;
  assert.match(html,/已留存 0\/3 个页签的截图/);assert.match(html,/购物车优惠明细截图（上次核价）/);
  for(const name of ['已享受优惠','可再享优惠','开通立享'])assert.match(html,new RegExp(name+'<\\/span><strong class="">未核实'));
  assert.equal((html.match(new RegExp('src="[^"]*'+ref+'\\.png"','g'))||[]).length,1);
  assert.doesNotMatch(html,/已享受优惠 · 第1张截图|可再享优惠 · 第1张截图|开通立享 · 第1张截图/);
});

test('completed two-platform results no longer offer a stale shopping-app observation handoff', async () => {
  const t=structuredClone(quoteSourceFixture),h=await harness();t.status='COMPLETED';t.context.guided.step='result';
  t.context.guided.result_actions={id:'old-watch',buttons:[{id:'refresh',label:'更新价格'},{id:'stop_observing',label:'停止观测'}]};
  h.attach(t);h.render(true);
  assert.match(h.html(),/两平台结果已保存/);
  assert.doesNotMatch(h.html(),/管理购物车观测|dealpilot:\/\/progress|data-guided="refresh"|data-control="resume"/);
});

test('creation dispatches the actual API payload once even under repeated submit', async () => {
  const send = deferred(), created = {...demand(), status: 'RUNNING', manual_request: null};
  const h = await harness(r => r.method === 'POST' ? send.promise : reply(r.url === '/api/tasks?archived=all' ? [] : created));
  Object.assign(h.state.draft, {text: '  耳机  ', quantity: 2, requirements: '黑色', source_platform: 'JD'});
  const first = h.createTask(), second = h.createTask(); await tick();
  assert.equal(h.posts().length, 1);
  assert.deepEqual(h.posts()[0].body, {text: '耳机', url: '', quantity: 2, requirements: '黑色', source_platform: 'JD', images: [], conversation_mode:true});
  assert.equal(h.posts()[0].credentials, 'same-origin');
  assert.equal(h.posts()[0].redirect, 'error');
  send.resolve(reply(created));await Promise.all([first, second]);
  assert.equal(h.state.taskId, 'task-a');
  assert.equal(h.state.view, 'home');
});

test('lost create response retains the draft and locks repeated creation until explicitly resolved', async () => {
  const h = await harness(r => r.method === 'POST' ? Promise.reject(new TypeError('network')) : reply([]));
  h.state.draft.text = '耳机';await h.createTask();await h.createTask();
  assert.equal(h.posts().length, 1);
  assert.equal(h.state.createUncertain, true);
  assert.equal(h.state.draft.text, '耳机');
  assert.match(h.html(), /等待确认提交结果/);
});

test('stale guided invitation is rejected before sending, current one uses exact handoff id', async () => {
  const t = demand(), send = deferred();
  const h = await harness(r => r.method === 'POST' ? send.promise : reply(r.url.includes('?') ? [t] : t));h.attach(t);
  await h.guided('confirm_search', 'obsolete');assert.equal(h.posts().length, 0);
  const first = h.guided('confirm_search', 'handoff-a'), second = h.guided('confirm_search', 'handoff-a');await tick();
  assert.equal(h.posts().length, 1);
  assert.deepEqual(h.posts()[0].body, {action: 'guided_step', choice: 'confirm_search', handoff_id: 'handoff-a'});
  send.resolve(reply({...t, revision: 2, status: 'RUNNING', manual_request: null}));await Promise.all([first, second]);
});

test('page-sensitive native handoffs cannot be dispatched through the mobile task page', async () => {
  const t = demand();t.phase = 'CART';t.context.guided.step = 'cart_select';
  t.manual_request = {id: 'cart-now', type: 'guided_shop', buttons: [{id: 'confirm_cart', label: '读取购物车'}, {id: 'finish', label: '结束'}]};
  const h = await harness();h.attach(t);
  await h.guided('confirm_cart', 'cart-now');assert.equal(h.posts().length, 0);
  assert.match(h.taskView(), /dealpilot:\/\/progress/);
  assert.equal(h.webChoices(t).some(b => b.id === 'confirm_cart'), false);
});

test('cart preparation explains specs, add and selection while keeping capture in the shopping app',async()=>{
  const t={...demand(),phase:'CART',context:{guided:{step:'cart_select',platform:'JD'}},
    manual_request:{id:'cart-now',type:'guided_shop',title:'请自行加购并勾选商品',buttons:[{id:'confirm_cart',label:'已选好，开始核价'},{id:'finish',label:'结束'}]}};
  const h=await harness();h.attach(t);h.render(true);
  const html=h.html();
  for(const text of ['选择商品规格','加入购物车','勾选待核验商品','保持合计金额可见','已选好，开始核价'])assert.ok(html.includes(text));
  assert.match(html,/dealpilot:\/\/progress/);assert.doesNotMatch(html,/data-guided="confirm_cart"/);
  assert.equal(h.posts().length,0);
  t.status='PAUSED';h.render(true);
  assert.match(h.html(),/任务已暂停，进度保留/);assert.match(h.html(),/选择商品规格/);
  assert.doesNotMatch(h.html(),/class="primary chat-manual"/);assert.equal(h.primaryState().control,'resume');
});

test('unopened offers do not advance the user to add-to-cart guidance',async()=>{
  const t={...demand(),phase:'DETAIL_OFFER',context:{guided:{step:'offers_wait',offer_status:'unopened'}},
    manual_request:{id:'offers-now',type:'guided_shop',title:'优惠明细待核',instructions:'请重试查优惠，只有你选择跳过才继续加购。',buttons:[{id:'picture_offers',label:'重试查优惠'},{id:'skip_offers',label:'跳过'}]}};
  const h=await harness();h.attach(t);h.render(true);
  assert.match(h.html(),/优惠明细待核/);assert.match(h.html(),/只有你选择跳过才继续加购/);
  assert.doesNotMatch(h.html(),/class="chat-purchase-guide"|data-guided="skip_offers"/);
  assert.equal(h.posts().length,0);
});

test('a failed cart reread retains its current-step instructions without asking for another add',async()=>{
  const t={...demand(),phase:'CART',context:{guided:{step:'cart_select'}},
    manual_request:{id:'cart-retry',type:'guided_shop',retry_choice:'confirm_cart',title:'购物车合计未读全',instructions:'保持当前勾选，等待金额稳定后重试核价。',buttons:[{id:'confirm_cart',label:'重试当前核价'}]}};
  const h=await harness();h.attach(t);h.render(true);
  assert.match(h.html(),/购物车合计未读全/);assert.match(h.html(),/保持当前勾选，等待金额稳定后重试核价/);
  assert.doesNotMatch(h.html(),/class="chat-purchase-guide"/);
  t.status='PAUSED';h.render(true);
  assert.match(h.html(),/保持当前勾选，等待金额稳定后重试核价/);
  assert.doesNotMatch(h.html(),/class="chat-purchase-guide"/);assert.equal(h.posts().length,0);
});

test('a finished result retains the product identity without a running tool or shopping handoff',async()=>{
  const h=await harness();h.attach(structuredClone(quoteSourceFixture));h.render(true);
  assert.match(h.html(),/chat-product-info/);assert.match(h.html(),/笔记本电脑/);assert.match(h.html(),/核价结论/);
  assert.doesNotMatch(h.html(),/class="chat-tool"|class="primary chat-manual"/);
  assert.match(h.html(),/左右切换平台/);
});

test('archived task progress does not invite the user to resume or repeat cart preparation',async()=>{
  const t={...demand(),status:'PAUSED',phase:'CART',archived_at:'2026-11-30T00:00:00Z',context:{guided:{step:'cart_select'}}};
  const h=await harness();h.attach(t);h.render(true);
  assert.match(h.html(),/已归档/);
  assert.doesNotMatch(h.html(),/class="chat-tool"|class="chat-purchase-guide"|准备好后点输入框旁的恢复按钮/);
  assert.equal(h.primaryState().disabled,true);
});

test('uncertain mutation stays locked if selected-task refresh fails despite successful task listing', async () => {
  const t = demand();
  const h = await harness(r => r.url.includes('?') ? reply([t]) : Promise.reject(new TypeError('selected task unreadable')));
  h.attach(t);h.state.uncertain.set(t.id, {revision: 1});
  await h.actions['resolve-control']();
  assert.equal(h.state.uncertain.has(t.id), true);
});

test('a successful selected-task reread allows explicit recovery from uncertain state', async () => {
  const t = demand();
  const h = await harness(r => reply(r.url.includes('?') ? [t] : t));h.attach(t);h.state.uncertain.set(t.id, {revision: 1});
  await h.actions['resolve-control']();assert.equal(h.state.uncertain.has(t.id), false);
});

test('late task responses cannot replace a newly selected task', async () => {
  const pending = deferred(), a = demand(), b = demand('task-b', 'handoff-b');
  const h = await harness(r => r.url.endsWith('task-a') ? pending.promise : reply(r.url.includes('?') ? [a, b] : b));
  const first = h.selectTask(a.id);await h.selectTask(b.id);pending.resolve(reply(a));await first;
  assert.equal(h.state.taskId, b.id);assert.equal(h.state.task.id, b.id);
});

test('supplement read cannot submit an old request against a newly selected task', async () => {
  const a = {id: 'task-a', revision: 1, status: 'HUMAN_WAIT', input: {text: '耳机'}, context: {}, manual_request: {type: 'clarify', id: 'legacy-a'}}, b = {...a, id: 'task-b', manual_request: {type: 'clarify', id: 'legacy-b'}};
  const h = await harness(r => reply(r.url.includes('?') ? [a, b] : b));h.attach(a);
  h.state.supplements.set(h.invKey(a), [{file: {name: 'evidence.png', size: 1, type: 'image/png'}}]);
  const sending = h.legacy('continue');await tick();assert.equal(h.readers.length, 1);
  h.attach(b);h.readers[0].result = 'data:image/png;base64,eA==';h.readers[0].onload();await sending;
  assert.equal(h.posts().length, 0, 'old task payload must not be sent after selection changes');
});

test('poll rendering retains typed demand, focus and selection when task revisions update', async () => {
  const h = await harness();h.state.view = 'home';h.state.draft.text = '正在输入新的型号';h.render(true);
  const input = h.elements.get('demand');input.focus();input.setSelectionRange(2, 5);
  h.state.tasks = [demand()];h.render();
  const next = h.elements.get('demand');assert.equal(next, input, 'background task changes must not replace the home textarea');
  assert.equal(h.document.activeElement, next);assert.equal(next.value, '正在输入新的型号');
  assert.deepEqual([next.selectionStart, next.selectionEnd], [2, 5]);
});

test('home uses the compact composer and keeps real settings reachable from records', async () => {
  const h = await harness();h.state.tasks = [demand()];h.render(true);
  assert.match(h.html(), /class="home-dock"/);
  assert.match(h.html(), /id="home-send" type="submit"/);
  assert.match(h.html(), /data-action="sidebar" aria-label="打开任务侧栏"/);
  assert.doesNotMatch(h.html(), /class="task-card"|class="tabbar"|class="discovery"|最近比价|demo-keyboard|sample-demand/);
  assert.equal(h.state.draft.source_platform, 'AUTO');
  h.actions.history();assert.match(h.html(), /class="drawer-profile" data-action="me"/);
  h.actions.me();assert.match(h.html(), /dealpilot:\/\/accessibility/);assert.match(h.html(), /dealpilot:\/\/settings/);
});

test('plus menu keeps composition focus and exposes the existing tools without submitting', async () => {
  const h = await harness(), input=h.elements.get('demand');input.focus();input.value='正在选规格';input.setSelectionRange(2,4);
  h.documentEvents.get('input')({target:input});
  let prevented=false;
  h.documentEvents.get('pointerdown')({target:{closest:q=>q.startsWith('.home-tools')?{}:null},preventDefault(){prevented=true}});
  assert.ok(prevented);h.actions['home-tools']();
  assert.equal(h.document.activeElement,input);assert.equal(h.elements.get('demand'),input);
  assert.equal(h.elements.get('home-add-menu').hidden,false);
  assert.equal(h.elements.get('home-add-button').attributes['aria-expanded'],'true');
  assert.match(h.html(), /data-action="upload"/);assert.match(h.html(), /data-action="link"/);assert.match(h.html(), /data-action="preferences"/);
  assert.equal(h.posts().length,0);h.actions['home-tools']();assert.equal(h.elements.get('home-add-menu').hidden,true);
});

test('home input updates the send affordance without replacing its textarea', async () => {
  const h=await harness(),input=h.elements.get('demand');input.focus();input.value='';
  h.documentEvents.get('input')({target:input});assert.equal(h.elements.get('home-send').disabled,true);
  input.value='给孩子买一副耳机';h.documentEvents.get('input')({target:input,isComposing:true});
  assert.equal(h.elements.get('home-send').disabled,false);assert.equal(h.state.draft.text,input.value);
  h.state.tasks=[demand('other')];await h.refresh();
  assert.equal(h.elements.get('demand'),input);assert.equal(h.document.activeElement,input);
  assert.equal(h.posts().length,0);
});

test('Chinese composition disables sending without changing the pending text', async () => {
  let composing=false,changed=()=>{};
  const composer={mount(){},focus(){},isComposing:()=>composing,onCompositionChange:callback=>{changed=callback}};
  const h=await harness(undefined,{homeComposer:composer}),input=h.elements.get('demand');
  input.value='正在输入 pin';h.documentEvents.get('input')({target:input});
  composing=true;changed();assert.equal(h.elements.get('home-send').disabled,true);
  await h.createTask();assert.equal(h.posts().length,0);assert.equal(input.value,'正在输入 pin');assert.equal(h.state.draft.text,input.value);
  input.value='正在输入品牌';h.documentEvents.get('input')({target:input});composing=false;changed();
  assert.equal(h.elements.get('home-send').disabled,false);assert.equal(input.value,'正在输入品牌');
});

test('streamed content follows only the outer conversation when the reader is at its end', async () => {
  let mounted;const controller={mount:config=>{mounted=config},suspend(){},forget(){}};
  const h=await harness(undefined,{resultReveal:{create:()=>controller}});h.attach(demand());h.render(true);
  const chat={scrollTop:90,scrollHeight:1600},old=h.elements.get('app').querySelector;
  h.elements.get('app').querySelector=q=>q==='.chat-scroll'?chat:old(q);
  h.state.chatFollow=false;mounted.onAppend('source',{});assert.equal(chat.scrollTop,90);
  h.state.chatFollow=true;mounted.onAppend('source',{});assert.equal(chat.scrollTop,1600);
});

test('a home image can be removed and the same original file selected again', async () => {
  const h=await harness(),file=Object.assign(new Blob(['image-bytes'],{type:'image/png'}),{name:'商品.png'});
  const upload={id:'image-file',files:[file],value:'chosen'};
  h.documentEvents.get('change')({target:upload});assert.equal(upload.value,'');assert.equal(h.state.uploads.length,1);
  const first=h.state.uploads[0].url;
  h.documentEvents.get('click')({target:{closest:q=>q==='[data-remove-upload]'?{dataset:{removeUpload:'0'}}:null}});
  assert.equal(h.state.uploads.length,0);
  upload.value='same-file';h.documentEvents.get('change')({target:upload});
  assert.equal(upload.value,'');assert.equal(h.state.uploads.length,1);assert.equal(h.state.uploads[0].file,file);
  assert.notEqual(h.state.uploads[0].url,first);assert.equal(h.posts().length,0);
  URL.revokeObjectURL(h.state.uploads[0].url);
});

test('compact home retains all purchase settings in the real create request', async () => {
  const h=await harness(request=>reply(request.url==='/api/tasks?archived=all'?[]:request.method==='POST'?demand():demand()));
  h.state.draft={text:'耳机',url:'https://item.jd.com/123.html',quantity:3,requirements:'黑色，降噪',source_platform:'TAOBAO_FAMILY'};
  await h.createTask();const body=h.posts()[0].body;
  assert.deepEqual(JSON.parse(JSON.stringify(body)),{text:'耳机',url:'https://item.jd.com/123.html',quantity:3,requirements:'黑色，降噪',source_platform:'TAOBAO_FAMILY',images:[],conversation_mode:true});
});

test('native readiness event updates the real settings labels without leaking secret fields', async () => {
  const h = await harness();h.state.view = 'me';
  h.windowEvents.get('dealpilot:native-state')({detail: {accessibilityConnected: true, modelConfigured: true, searchConfigured: true, version: '0.5.54', apiKey: 'never-render-this'}});
  assert.match(h.html(), /已连接/);assert.match(h.html(), /已配置/);assert.match(h.html(), /0.5.54/);
  assert.doesNotMatch(h.html(), /never-render-this/);
});

test('basket amounts and pending promotions remain separate in summary and evidence detail', async () => {
  const frame = 'a'.repeat(32), row = {platform: 'JD', cart_frame_ref: frame, cart: {quote_scope: 'user_selected_cart', basket_total_minor: 47000},
    purchase: {baseline: {status: 'verified', amount_minor: 47000, evidence_ref: frame, price_basis: 'user_selected_cart_total', selected_count: 2, items: []},
      cart_promotions: {discount_total_minor: 3000, items: [{text: '满300减30', status: 'threshold_met', threshold_minor: 30000, reduction_minor: 3000, applied_minor: 3000}]},
      opportunities: [{label: '会员券', amount_minor: 5000, condition: '资格待核', missing: ['会员资格']}]}};
  const t = {id: 'task-a', revision: 1, status: 'COMPLETED', context: {guided: {step: 'result'}, platform_reports: {source: row}}, result: {result_kind: 'GUIDED_SHOPPING'}};
  const h = await harness();h.attach(t);h.render(true);h.quoteDetail(0);
  assert.match(h.html(), /合计已核实/);assert.match(h.html(), /470\.00/);
  const detail = h.elements.get('sheet').innerHTML;
  assert.match(detail, /共优惠 ¥30.00，已包含/);assert.match(detail, /适用待核实/);
  assert.doesNotMatch(detail, /¥440\.00|¥420\.00/);
});

test('recorded bean reward is visible on the result card and has readable conditions and source in detail', async () => {
  const ref='dc2f1c94d8ce4acc92624007d78b557a',reward={fact_id:'beans',kind:'COINS',benefit_type:'points',verification:'image_verified',
    source_text:'订单完成后最高可返539京豆，以订单实际返豆为准',label:'京东购物返京豆',evidence_refs:[ref],
    reward:{quantity:539,unit:'京豆',quantity_basis:'up_to',status:'conditional',condition:'订单完成后，特殊渠道不参与',evidence_refs:[ref]}};
  const row={platform:'JD',cart_frame_ref:'a'.repeat(32),purchase:{baseline:{status:'verified',amount_minor:1078800,evidence_ref:'a'.repeat(32),
    price_basis:'user_selected_cart_total'},benefits:[reward],offer_ledger:[reward]}};
  const t={id:'task-a',status:'COMPLETED',context:{guided:{step:'result'},platform_reports:{source:row}}};
  const h=await harness();h.attach(t);h.render(true);
  assert.match(h.html(),/offer-interpretation[\s\S]*最高 539 京豆/);
  const visible=h.html().replace(/<details class="result-dossier"[\s\S]*?<\/details>/g,'');
  assert.doesNotMatch(visible,/data-quote=|查看原文|截图/);
  assert.match(h.html(),/<details class="result-dossier" data-result-dossier data-ui-key="result-dossier">/);
  assert.match(h.html(),/<details class="result-dossier"[\s\S]*data-quote="0"/);
  assert.match(h.html(),/特殊渠道不参与/);assert.doesNotMatch(h.html(),/已到账|¥5\.39/);
  h.quoteDetail(0);const detail=h.elements.get('sheet').innerHTML;
  assert.match(detail,/有效期<\/dt><dd>尚未读到/);
  assert.match(detail,/来源截图 1/);
  assert.match(detail,new RegExp('/artifacts/task-a/screen-'+ref+'\\.png'));
});

test('old reports recover noncash reward text from raw offers without changing quote', async () => {
  const t={id:'task-a',status:'COMPLETED',context:{guided:{step:'result'},platform_reports:{source:{platform:'JD',
    purchase:{baseline:{status:'pending',price_basis:'user_selected_cart_total'},benefits:[],offer_ledger:[]},
    offers:[{kind:'COINS',text:'订单完成后最高返539京豆',amount_minor:5390,verification:'image_verified',evidence_ref:'<img src=x>'}]}}}};
  const h=await harness();h.attach(t);h.render(true);h.quoteDetail(0);
  assert.match(h.html(),/最高返539京豆/);assert.match(h.html(),/待核价/);
  const detail=h.elements.get('sheet').innerHTML;
  assert.doesNotMatch(detail,/&lt;img src=x&gt;/);assert.doesNotMatch(detail,/<img src=x|screen-<img|¥53\.90|已到账/);
});

test('untrusted task content is escaped and remote artifact URLs cannot become evidence images', async () => {
  const attack = '<img src=x onerror=alert(1)>', t = demand();
  t.input.text = attack;t.manual_request.review.product = attack;t.manual_request.review.query = attack;
  const h = await harness();h.attach(t);h.render(true);
  assert.doesNotMatch(h.html(), /<img src=x/);assert.match(h.html(), /&lt;img/);
  t.context.guided.offer_evidence = [{ref: 'a'.repeat(32), route: attack, url: 'https://evil.example/artifacts/private.png'},
    {ref: 'b'.repeat(32), route: '优惠原图', url: '/artifacts/task-a/screen-' + 'b'.repeat(32) + '.png'}];
  h.actions['current-evidence']();const sheet = h.elements.get('sheet').innerHTML;
  assert.doesNotMatch(sheet, /evil\.example|<img src=x/);assert.match(sheet, /src="\/artifacts\/task-a/);
});

test('same-task invitation replacement while reading a supplement rejects the old handoff', async () => {
  const t = {id: 'task-a', revision: 1, status: 'HUMAN_WAIT', input: {text: '耳机'}, context: {}, manual_request: {type: 'clarify', id: 'old-request'}};
  const h = await harness(r => reply(r.url.includes('?') ? [t] : t));h.attach(t);
  h.state.supplements.set(h.invKey(t), [{file: {name: 'evidence.png', size: 1, type: 'image/png'}}]);
  const sending = h.legacy('continue');await tick();
  h.attach({...t, revision: 2, manual_request: {type: 'clarify', id: 'new-request'}});
  h.readers[0].result = 'data:image/png;base64,eA==';h.readers[0].onload();await sending;
  assert.equal(h.posts().length, 0);
});

test('a local image read failure keeps the draft editable because no create request was sent', async () => {
  const h = await harness();h.state.draft.text = '耳机';
  h.state.uploads = [{file: {name: 'unreadable.png', size: 20, type: 'image/png'}, url: 'blob:local-preview'}];
  const creating = h.createTask();await tick();h.readers[0].onerror();await creating;
  assert.equal(h.posts().length, 0);
  assert.equal(h.state.createPending, false);
  assert.equal(h.state.createUncertain, false);
  assert.equal(h.state.draft.text, '耳机');assert.equal(h.state.uploads.length, 1);
});

test('typed full URLs obey the backend size limit without leaving an uncertain submission', async () => {
  const h = await harness();h.state.draft.text = 'https://example.com/product?value=' + 'x'.repeat(4096);
  await h.createTask();assert.equal(h.posts().length, 0);
  assert.equal(h.state.createUncertain, false);
  assert.match(h.elements.get('toast-region').children.at(-1).textContent, /链接过长/);
});

test('Android back closes a sheet and sidebar without leaving the active conversation', async () => {
  const h=await harness();h.attach(demand());h.state.view='home';h.render(true);h.actions.link();
  let consumed=0;const back=()=>h.windowEvents.get('dealpilot:back')({preventDefault(){consumed++;}});
  back();assert.equal(h.elements.get('sheet').open,false);assert.equal(h.state.taskId,'task-a');
  h.actions.sidebar();back();assert.equal(h.state.sidebar,false);assert.equal(h.state.view,'home');back();
  assert.equal(consumed,2);assert.equal(h.state.taskId,'task-a');
});

test('actual repeated coupon is one detail card with no second raw-offer section or technical gap list', async () => {
  const t=structuredClone(require('./fixtures/offer-summary-3d4f.json'));
  const h=await harness();h.attach(t);h.render(true);
  assert.equal((h.html().match(/data-reveal-text="满100减20元店铺优惠券"/g)||[]).length,1);
  assert.match(h.html(),/此处店铺优惠不可叠加；适用范围以该区域原文为准/);
  assert.doesNotMatch(h.html(),/not_visible_in_saved_image/);
  h.quoteDetail(0);const detail=h.elements.get('sheet').innerHTML;
  assert.equal((detail.match(/class="offer-detail"/g)||[]).length,1);
  assert.doesNotMatch(detail,/页面优惠说明|优惠原文片段|not_visible_in_saved_image|截图引用：/);
  assert.match(detail,/来源截图 1/);assert.match(detail,/25aca12f5f34487196cb0b2f8a662c9c\.png/);
  assert.match(detail,/权益还需核对/);
  for(const frame of t.context.guided.offer_evidence){
    assert.ok(detail.includes('src="'+frame.url+'"'),'each real screenshot remains reachable through its related facts');
  }
});

test('demand review keeps user intent, quantity and platform clear without blocking on optional unknowns', async () => {
  const t=demand();t.input.quantity=2;
  Object.assign(t.manual_request.review,{product:'适合通勤的耳机',query:'降噪耳机',requirements:[{key:'color',value:'黑色'},{key:'budget',value:'未知'}],
    unknowns:['颜色选择','颜色选择','购物平台未知','预算未提供','型号待选择']});
  const h=await harness();h.attach(t);h.render(true);const html=h.html();
  assert.match(html,/class="chat-product-info"><strong>适合通勤的耳机/);
  assert.match(html,/京东<\/span><span>计划购买 2 件/);assert.match(html,/颜色：黑色/);
  assert.match(html,/其他待选条件 <span>可稍后决定/);
  assert.equal((html.match(/颜色选择/g)||[]).length,1);assert.doesNotMatch(html,/购物平台未知|预算：未知|待确认的条件/);
  assert.match(html,/data-action="revise"/);assert.match(html,/data-guided="confirm_search"[^>]*>/);
  assert.doesNotMatch(html,/data-guided="confirm_search"[^>]*disabled/);
  assert.match(html,/未确定的规格不影响继续/);
  assert.doesNotMatch(html,/京东优惠页签采集/,'capture status is not shown before any offer observation');
});

test('a revised demand heading uses the current review without replacing the old confirmation', async () => {
  const t=demand(),h=await harness();
  t.context.guided.confirmed_review={product:'旧款耳机',requirements:'黑色'};
  t.manual_request.review.product='  新款 <手机>  ';
  h.attach(t);h.render(true);
  assert.match(h.html(),/class="chat-product-info"><strong>新款 &lt;手机&gt;<\/strong>/);
  assert.doesNotMatch(h.html(),/class="chat-product-info"><strong>旧款耳机/);
  assert.deepEqual(t.context.guided.confirmed_review,{product:'旧款耳机',requirements:'黑色'});
  assert.equal(t.manual_request.review.product,'  新款 <手机>  ');
  assert.equal(h.posts().length,0);
  t.manual_request.review.product='  ';h.render(true);
  assert.match(h.html(),/class="chat-product-info"><strong>旧款耳机<\/strong>/);
  t.manual_request.review.product='新款手机';t.manual_request.type='guided_shop';h.render(true);
  assert.match(h.html(),/class="chat-product-info"><strong>旧款耳机<\/strong>/);
});

test('current demand research sources are expandable and safe without inventing a selected model', async () => {
  const t=demand();t.manual_request.review.product='最新的苹果手机';t.manual_request.review.query='iPhone 最新系列';
  t.context.current_product_resolution={web_search:true,checked_as_of:'2026-11-25',sources:[
    {title:'苹果官网 <来源>',url:'https://www.apple.com/cn/iphone/'},
    {title:'bad',url:'javascript:alert(1)'},{title:'duplicate',url:'https://www.apple.com/cn/iphone/'}]};
  const h=await harness();h.attach(t);h.render(true);const html=h.html();
  assert.match(html,/最新的苹果手机<\/strong>/);assert.match(html,/已参考 1 个资料来源/);
  assert.match(html,/<details class="demand-sources">/);assert.match(html,/资料核对日期：2026-11-25/);
  assert.match(html,/rel="noopener noreferrer"/);assert.doesNotMatch(html,/javascript:|已选定型号/);
});

test('actual 48b9 shows scoped restrictions and named reward uncertainty on the result page', async () => {
  const t=structuredClone(require('./fixtures/offer-rules-48b9.json')),h=await harness();h.attach(t);h.render(true);
  const html=h.html();
  const visible=html.replace(/<details class="result-dossier"[\s\S]*?<\/details>/g,'');
  assert.match(html,/此处店铺优惠不可叠加/);
  assert.doesNotMatch(visible,/尚未读到天猫积分明细/);
  assert.doesNotMatch(visible,/原文与取证|data-quote=/);
  assert.match(html,/<details class="result-dossier" data-result-dossier data-ui-key="result-dossier">/);
  assert.match(html,/<details class="result-dossier"[\s\S]*尚未读到天猫积分明细/);
  for(const frame of t.context.guided.offer_evidence)assert.ok(!html.includes('src="'+frame.url+'"'),'evidence stays in the second-level detail view');
  assert.doesNotMatch(html,/reward_details_unconfirmed|not_visible_in_saved_image|已到账/);
  assert.equal(t.context.guided.purchase.offer_ledger.length,2,'run the unchanged old report');
  assert.equal((html.match(/data-reveal-text="商品优惠券"/g)||[]).length,1);
  assert.match(html,/适用范围有分歧（商品 \/ 店铺），仍需核实/);
  h.quoteDetail(0);const detail=h.elements.get('sheet').innerHTML;
  assert.match(detail,/此处店铺优惠不可叠加/);assert.equal((detail.match(/class="offer-detail"/g)||[]).length,1);
  for(const frame of t.context.guided.offer_evidence)assert.ok(detail.includes('src="'+frame.url+'"'));
});

test('switching completed result pages never dispatches a control or changes the active platform', async () => {
  const t=structuredClone(quoteSourceFixture),h=await harness();t.status='COMPLETED';h.attach(t);h.render(true);
  const pages=h.resultPages(t);assert.equal(pages.length,2);
  h.selectResult(pages[1].key);h.render(true);assert.equal(h.state.conversations.get(t.id).active,pages[1].key);
  assert.equal(h.posts().length,0);assert.equal(t.platform,quoteSourceFixture.platform);
  assert.match(h.html(),/role="tablist"/);assert.match(h.html(),/class="conversation-track" style="transform:translateX\(-100%\)"/);
  assert.doesNotMatch(h.html(),/<img[^>]+class="evidence-img"|完整运行记录/);
});

test('a new task snapshot preserves which platform the reader chose', async () => {
  const t=structuredClone(quoteSourceFixture),h=await harness();h.attach(t);h.render(true);
  h.selectResult('target');h.state.task={...t,revision:(t.revision||0)+1};h.render();
  assert.equal(h.state.conversations.get(t.id).active,'target');
  assert.match(h.html(),/data-result-page="target"/);
});

test('screenshot deletion uses its explicit list and preserves the recorded task', async () => {
  const t={id:'task-a',revision:1,status:'COMPLETED',input:{text:'耳机'},context:{}},deleted={...t,revision:2,evidence_deleted:{at:'2026-11-26T12:00:00Z',names:['screen-'+ 'a'.repeat(32)+'.png']}};
  const h=await harness(r=>reply(r.method==='DELETE'?{task:deleted,deleted_names:deleted.evidence_deleted.names}:r.url.endsWith('/screenshots')?{screenshots:[]}:r.url.includes('?')?[deleted]:deleted));
  h.attach(t);h.confirmDeleteScreenshots(t.id,deleted.evidence_deleted.names);await h.deleteSaved('screenshots');
  const request=h.requests.find(r=>r.method==='DELETE');assert.equal(request.url,'/api/tasks/task-a/screenshots');assert.deepEqual(request.body,{names:deleted.evidence_deleted.names});
  assert.equal(h.state.task.id,t.id);assert.equal(h.state.task.revision,2);assert.equal(h.posts().length,0);
});

test('deleting an active record first cancels it and then deletes the same task', async () => {
  const t={id:'task-a',revision:1,status:'RUNNING',input:{text:'耳机'},context:{}};
  const h=await harness(r=>reply(r.method==='POST'?{...t,status:'CANCELLED',revision:2}:r.method==='DELETE'?{deleted_task_id:t.id}:[]));
  h.attach(t);h.confirmDeleteTask();await h.deleteSaved('task');
  const mutations=h.requests.filter(r=>r.method!=='GET');assert.equal(mutations.length,2);
  assert.equal(mutations[0].url,'/api/tasks/task-a/control');assert.deepEqual(mutations[0].body,{action:'cancel'});
  assert.equal(mutations[1].method,'DELETE');assert.equal(mutations[1].url,'/api/tasks/task-a');assert.equal(h.state.view,'home');assert.equal(h.state.sidebar,true);
});

test('deletion confirmation cannot remove a different task after selection changes', async () => {
  const a={id:'task-a',status:'COMPLETED',context:{}},b={...a,id:'task-b'},h=await harness();
  h.attach(a);h.confirmDeleteTask();h.attach(b);await h.deleteSaved('task');assert.equal(h.requests.length,0);
});

test('busy deletion keeps the existing record when the worker has not stopped yet', async () => {
  const t={id:'task-a',status:'COMPLETED',context:{}};
  const h=await harness(r=>r.method==='DELETE'?reply({detail:'任务正在停止，请稍后重试'},409):reply(r.url.includes('?')?[t]:t));
  h.attach(t);h.confirmDeleteTask();await h.deleteSaved('task');assert.equal(h.state.task.id,t.id);assert.equal(h.state.view,'task');
  assert.ok(h.elements.get('sheet').open);assert.match(h.elements.get('sheet').innerHTML,/任务正在停止/);assert.match(h.elements.get('sheet').innerHTML,/重试删除/);
});

test('deleted screenshot names suppress image rendering while preserving recorded prices and readable explanation',async()=>{
  const t=structuredClone(quoteSourceFixture),h=await harness(),row=MobileModel.purchase(t)[0],ref=row.evidenceRef;
  t.evidence_deleted={at:'2026-11-26T12:00:00Z',names:['screen-'+ref+'.png']};h.attach(t);h.render(true);h.quoteDetail(0);
  const html=h.elements.get('sheet').innerHTML;assert.match(html,/截图已删除，已读取信息保留/);assert.match(html,/7899\.00/);
  assert.doesNotMatch(html,new RegExp('src="[^"]*screen-'+ref+'\\.png"'));
});

test('late task snapshots cannot resurrect a record after confirmed deletion',async()=>{
  const t={id:'task-a',revision:1,status:'COMPLETED',context:{}},h=await harness(r=>reply(r.method==='DELETE'?{deleted_task_id:t.id}:[]));
  h.attach(t);h.confirmDeleteTask();await h.deleteSaved('task');h.update({...t,revision:2});assert.equal(h.state.tasks.length,0);
});

test('FAILED is a saved terminal result and cannot display a resume the runtime rejects',async()=>{
  const t={id:'task-a',status:'FAILED',context:{guided:{step:'blocked'}},input:{text:'耳机'}},h=await harness();h.attach(t);h.render(true);
  assert.doesNotMatch(h.html(),/data-control="resume"|dealpilot:\/\/progress/);assert.match(h.html(),/这一步未完成，已读取内容保留/);
});

test('old stop confirmation cannot cancel the newly opened task',async()=>{
  const a={id:'task-a',revision:1,status:'RUNNING',context:{}},b={...a,id:'task-b'};
  const h=await harness(r=>reply(r.url.endsWith('task-b')?b:r.url.includes('?')?[a,b]:a));h.attach(a);h.actions['confirm-cancel']();
  assert.match(h.elements.get('sheet').innerHTML,/data-control-task="task-a"/);
  await h.selectTask(b.id);assert.equal(h.elements.get('sheet').open,false);
  await h.legacy('cancel',undefined,a.id);assert.equal(h.posts().length,0);assert.equal(h.state.task.id,b.id);
});

test('recoverable error exposes both retry and a task-bound stop confirmation',async()=>{
  const t={id:'task-a',revision:1,status:'ERROR',context:{guided:{step:'blocked'}}},h=await harness();h.attach(t);h.render(true);
  assert.match(h.html(),/data-control="resume"/);assert.match(h.html(),/data-action="confirm-cancel"/);h.actions['confirm-cancel']();
  assert.match(h.elements.get('sheet').innerHTML,/data-control="cancel" data-control-task="task-a"/);
});

test('partial screenshot deletion explains partial failure and retries only on an explicit tap',async()=>{
  const t={id:'task-a',revision:1,status:'COMPLETED',context:{}};let attempts=0;
  const h=await harness(r=>r.method==='DELETE'?(++attempts===1?reply({error:'deletion_incomplete',detail:'部分文件未能删除，记录仍保留，请重试'},409):reply({task:t,deleted_names:['screen-one.png','screen-two.png']})):reply(r.url.endsWith('/screenshots')?{screenshots:[]}:r.url.includes('?')?[t]:t));
  h.attach(t);h.confirmDeleteScreenshots(t.id,['screen-one.png','screen-two.png']);await h.deleteSaved('screenshots');
  assert.equal(attempts,1);assert.ok(h.elements.get('sheet').open);assert.match(h.elements.get('sheet').innerHTML,/部分文件未能删除/);assert.doesNotMatch(h.elements.get('sheet').innerHTML,/截图仍保留/);assert.equal(h.state.task.id,t.id);
  await h.actions['delete-screenshots']();assert.equal(attempts,2);assert.equal(h.state.deletion,null);assert.equal(h.state.task.id,t.id);
});

test('running conversation keeps the same composer and only shows compact status before results',async()=>{
  const t={...demand(),status:'RUNNING',manual_request:null,conversation:{messages:[{id:'u1',role:'user',content:'想买手机'}],pending:{request_id:'r1',text:'想买手机'}}};
  const h=await harness();h.attach(t);h.state.view='home';h.render(true);
  assert.match(h.html(),/chat-scroll scroll/);assert.match(h.html(),/id="demand"/);assert.match(h.html(),/class="chat-tool">理解需求</);
  assert.match(h.html(),/data-control="pause" data-control-task="task-a"/);assert.match(h.html(),/data-action="confirm-cancel"/);
  assert.doesNotMatch(h.html(),/conversation-head|按已读取内容更新|结果会逐项出现在这里|foot-action/);
  h.actions['collapse-task']();assert.ok(h.state.collapsed.has(t.id));assert.match(h.html(),/aria-label="展开比价任务"/);
  assert.equal(h.posts().length,0);assert.equal(h.state.task.status,'RUNNING');
});

test('in-progress follow-up sends one atomic message request and never creates another task directly',async()=>{
  const t={...demand(),status:'RUNNING',manual_request:null},send=deferred();
  const h=await harness(r=>r.url.endsWith('/messages')?send.promise:reply(r.url.includes('?')?[t]:t));h.attach(t);h.state.view='home';h.state.draft.text='只要 256G';
  const first=h.createTask(),duplicate=h.createTask();await tick();
  assert.equal(h.posts().length,1);assert.equal(h.posts()[0].url,'/api/tasks/task-a/messages');assert.equal(h.posts()[0].body.text,'只要 256G');assert.ok(h.posts()[0].body.request_id);
  assert.equal(h.state.draft.text,'只要 256G');assert.equal(h.primaryState().disabled,true);assert.match(h.html(),/data-action="confirm-cancel"/);
  send.resolve(reply({task:{...t,revision:2,conversation:{messages:[{id:'u2',role:'user',content:'只要 256G'}],pending:{request_id:h.posts()[0].body.request_id}}}},202));
  await Promise.all([first,duplicate]);assert.equal(h.state.view,'home');assert.equal(h.state.taskId,t.id);assert.equal(h.state.draft.text,'');
});

test('uncertain message retains text and locks duplicate submissions without losing task controls',async()=>{
  const t={...demand(),status:'RUNNING',manual_request:null};const h=await harness(r=>{if(r.url.endsWith('/messages'))throw Error('lost response');return reply(r.url.includes('?')?[t]:t)});
  h.attach(t);h.state.draft.text='预算改成 3000';await h.createTask();await h.createTask();
  assert.equal(h.posts().length,1);assert.equal(h.state.draft.text,'预算改成 3000');assert.ok(h.state.messageUncertain);
  assert.match(h.html(),/data-action="resolve-message"/);assert.match(h.html(),/data-action="confirm-cancel"/);assert.equal(h.primaryState().disabled,true);
});

test('new-message assistant prose is escaped and separately opts into streaming',async()=>{
  const t={...demand(),status:'PAUSED',conversation:{id:'conversation-1',messages:[{id:'a1',role:'assistant',content:'<img src=x onerror=alert(1)> 需要256G吗？'}]}};
  const h=await harness();h.attach(t);h.render(true);
  assert.match(h.html(),/data-reveal-key="reply"/);assert.match(h.html(),/&lt;img src=x/);assert.doesNotMatch(h.html(),/<img src=x/);
  assert.match(h.html(),/data-control="resume" data-control-task="task-a"/);
});

test('selecting an older task does not redirect to its newer conversation task',async()=>{
  const t={...demand(),status:'COMPLETED',conversation:{active_task_id:'task-new',messages:[]}};
  const h=await harness(r=>reply(r.url.includes('?')?[t]:t));await h.selectTask(t.id);await h.refresh();
  assert.equal(h.state.taskId,t.id);assert.ok(!h.requests.some(r=>r.url==='/api/tasks/task-new'));
});

test('explicit retry reuses the same message id and body after an uncertain response',async()=>{
  const t={...demand(),status:'RUNNING',manual_request:null};let attempts=0;
  const h=await harness(r=>{if(r.url.endsWith('/messages')){if(++attempts===1)throw Error('lost');return reply({task:{...t,revision:2}})}return reply(r.url.includes('?')?[t]:t)});
  h.attach(t);h.state.draft.text='改成白色';await h.createTask();const original=h.posts()[0].body;await h.actions['retry-message']();
  assert.equal(h.posts().length,2);assert.deepEqual(h.posts()[1].body,original);assert.equal(h.state.messageUncertain,null);assert.equal(h.state.draft.text,'');
});

test('confirmed submit clears the matching composer DOM but preserves a newer edit',async()=>{
  const t={...demand(),status:'RUNNING',manual_request:null},send=deferred();
  const h=await harness(r=>r.method==='POST'?send.promise:reply(r.url.includes('?')?[t]:t));h.state.draft.text='手机';h.render(true);h.elements.get('demand').value='手机';
  const pending=h.createTask();await tick();h.state.draft.text='另一条尚未发送';h.elements.get('demand').value='另一条尚未发送';
  send.resolve(reply(t));await pending;assert.equal(h.state.draft.text,'另一条尚未发送');assert.equal(h.elements.get('demand').value,'另一条尚未发送');
});

test('an answered follow-up still streams while shopping execution remains paused',async()=>{
  const mounts=[];const controller={mount:c=>mounts.push(c),suspend(){},forget(){}};
  const h=await harness(undefined,{resultReveal:{create:()=>controller}}),t={...demand(),status:'PAUSED',conversation:{id:'c1',decision:{intent:'answer'},messages:[{id:'a1',role:'assistant',content:'京豆需核实余额。'}]}};
  h.attach(t);h.state.view='home';h.render(true);
  const app=h.elements.get('app'),original=app.querySelectorAll;
  app.querySelectorAll=q=>q==='.from-assistant'?[{dataset:{platformKey:'a1'}}]:original(q);
  h.render(true);const replyMount=mounts.find(c=>c.paneSelector==='.from-assistant');assert.ok(replyMount);assert.notEqual(replyMount.paused,true);
});

test('refresh resolves an uncertain message by backend turn request_id without erasing a new draft',async()=>{
  let t={...demand(),status:'RUNNING',manual_request:null};const h=await harness(r=>{if(r.url.endsWith('/messages'))throw Error('lost');return reply(r.url.includes('?')?[t]:t)});
  h.attach(t);h.state.draft.text='改为256G';await h.createTask();const id=h.posts()[0].body.request_id;
  t={...t,revision:2,conversation:{turns:[{id:'different-turn-id',request_id:id}],pending:null}};h.state.draft.text='尚未发送的另一条';
  await h.actions['resolve-message']();assert.equal(h.state.messageUncertain,null);assert.equal(h.state.draft.text,'尚未发送的另一条');
});

test('cross-platform qualification appears once instead of repeating in every result',async()=>{
  const h=await harness();h.attach(structuredClone(quoteSourceFixture));const html=h.quotesView(h.state.task);
  assert.equal((html.match(/部分金额待核实/g)||[]).length,1);
  assert.doesNotMatch(html,/<\/section><p class="comparison-note"/);
});

test('one composer primary switches send pause resume based on current input and task',async()=>{
  const h=await harness();assert.equal(h.primaryState().disabled,true);assert.equal(h.primaryState().icon,'send');
  h.state.draft.text='想买手机';assert.equal(h.primaryState().type,'submit');assert.equal(h.primaryState().disabled,false);
  const t={...demand(),status:'RUNNING',manual_request:null};h.attach(t);h.state.draft.text='';h.state.view='home';h.render(true);
  assert.equal(h.primaryState().control,'pause');assert.equal((h.html().match(/id="home-send"/g)||[]).length,1);
  const dock=h.html().split('</form>')[0].split('<div class="home-tools"')[1];assert.doesNotMatch(dock,/data-action="edit-message"/);
  const input=h.elements.get('demand');input.value='换为512G';h.documentEvents.get('input')({target:input});
  assert.equal(h.primaryState().type,'submit');assert.equal(h.primaryState().control,undefined);assert.equal(h.elements.get('home-send').attributes['data-control'],undefined);
  input.value='';h.documentEvents.get('input')({target:input});assert.equal(h.elements.get('home-send').attributes['data-control'],'pause');
  h.state.task.status='PAUSED';h.render(true);assert.equal(h.primaryState().control,'resume');
  h.state.task.status='COMPLETED';h.render(true);assert.equal(h.primaryState().disabled,true);
});

test('offer failure and screenshots awaiting recognition remain visible without a cart quote',async()=>{
  for(const guide of [{step:'cart_select',offer_status:'unopened',offer_evidence:[],offer_coverage_note:'已保存 0 张优惠截图'}, {step:'offers_wait',offer_status:'pending',offer_evidence:[{ref:'a'.repeat(32)}]}, {step:'offers_wait',offer_status:'partial',offer_evidence:[{ref:'b'.repeat(32)}]}]){
    const t={...demand(),phase:'CART',context:{guided:guide},manual_request:{type:'guided_shop',id:'offer-wait',buttons:[]}},h=await harness();h.attach(t);h.render(true);
    assert.match(h.html(),/chat-offer-notice/);assert.match(h.html(),guide.offer_status==='pending'?/优惠截图已保存，正在识别/:guide.offer_evidence.length?/优惠尚未读全/:/优惠尚未读取/);
    assert.match(h.html(),/task-conversation/);assert.doesNotMatch(h.html(),/已核实购物车价/);
  }
});

test('empty home has no redundant top plus; existing conversations offer a named new-chat action',async()=>{
  const h=await harness();h.render(true);assert.doesNotMatch(h.html().split('</header>')[0],/data-action="new-chat"/);
  h.attach(demand());h.render(true);assert.match(h.html().split('</header>')[0],/>新对话</);
});

test('new chat pauses the unfinished task and preserves its draft when returning',async()=>{
  let t={...demand(),status:'RUNNING',manual_request:null};
  const h=await harness(r=>{if(r.method==='POST'){assert.equal(r.body.action,'pause');t={...t,status:'PAUSED',revision:2};return reply(t);}return reply(r.url.includes('?')?[t]:t)});
  h.attach(t);h.state.draft.text='只要黑色';await h.actions['new-chat']();
  assert.equal(h.posts().length,1);assert.equal(h.state.task,null);assert.equal(h.state.draft.text,'');
  await h.selectTask(t.id);assert.equal(h.state.draft.text,'只要黑色');assert.equal(h.state.task.status,'PAUSED');
});

test('new chat stays on the old task if pause cannot be confirmed',async()=>{
  const t={...demand(),status:'RUNNING',manual_request:null},h=await harness(r=>r.method==='POST'?reply({error:'unavailable'},503):reply(r.url.includes('?')?[t]:t));
  h.attach(t);h.state.draft.text='保留草稿';await h.actions['new-chat']();assert.equal(h.state.taskId,t.id);assert.equal(h.state.draft.text,'保留草稿');
});

test('batch selection and confirmation do not delete until confirmed, and only selected tasks are removed',async()=>{
  const tasks=new Map(['a','b','c'].map(id=>[id,{id,status:'COMPLETED',revision:1,input:{text:id},context:{}}]));
  const h=await harness(r=>{const id=r.url.split('/')[3];if(r.method==='DELETE'){tasks.delete(id);return reply({deleted_task_id:id});}return reply(r.url.includes('?')?[...tasks.values()]:tasks.get(id));});
  h.state.tasks=[...tasks.values()];h.state.sidebar=true;h.actions['batch-mode']();h.state.batchSelection=new Set(['a','c']);h.actions['confirm-batch-delete']();
  assert.equal(h.requests.filter(r=>r.method!=='GET').length,0);assert.match(h.elements.get('sheet').innerHTML,/删除所选 2 项任务/);
  await h.actions['delete-batch']();assert.deepEqual(h.requests.filter(r=>r.method==='DELETE').map(r=>r.url),['/api/tasks/a','/api/tasks/c']);assert.deepEqual([...tasks.keys()],['b']);assert.equal(h.state.batchSelection.size,0);
});

test('batch deletion cancels paused and running tasks, never deletes one whose stop failed',async()=>{
  const tasks=new Map([['a',{id:'a',status:'PAUSED',revision:1,context:{}}],['b',{id:'b',status:'RUNNING',revision:1,context:{}}]]);
  const h=await harness(r=>{const id=r.url.split('/')[3];if(r.method==='POST'){if(id==='b')return reply({error:'busy',detail:'正在停止'},409);const t={...tasks.get(id),status:'CANCELLED'};tasks.set(id,t);return reply(t);}if(r.method==='DELETE'){tasks.delete(id);return reply({deleted_task_id:id});}return reply(r.url.includes('?')?[...tasks.values()]:tasks.get(id));});
  h.state.tasks=[...tasks.values()];h.state.batchSelection=new Set(['a','b']);h.actions['confirm-batch-delete']();await h.actions['delete-batch']();
  assert.deepEqual(h.posts().map(r=>r.body.action),['cancel','cancel']);assert.deepEqual(h.requests.filter(r=>r.method==='DELETE').map(r=>r.url),['/api/tasks/a']);assert.deepEqual([...h.state.batchSelection],['b']);assert.match(h.elements.get('sheet').innerHTML,/已删除 1 项/);
});

test('batch failures keep only failed records selected and ignore repeated confirmation while pending',async()=>{
  const wait=deferred(),tasks=[{id:'a',status:'COMPLETED',context:{}},{id:'b',status:'COMPLETED',context:{}}];let first=true;
  const h=await harness(r=>{if(r.method==='DELETE'&&r.url.endsWith('/a')){if(first){first=false;return wait.promise;}throw Error('unexpected repeat');}if(r.method==='DELETE')return reply({error:'deletion_incomplete',detail:'文件正在使用'},409);return reply(r.url.includes('?')?tasks:tasks.find(t=>r.url.endsWith('/'+t.id)));});
  h.state.tasks=tasks;h.state.batchSelection=new Set(['a','b']);h.actions['confirm-batch-delete']();const deleting=h.actions['delete-batch']();await tick();await h.actions['delete-batch']();wait.resolve(reply({deleted_task_id:'a'}));await deleting;
  assert.equal(h.requests.filter(r=>r.method==='DELETE').length,2);assert.deepEqual([...h.state.batchSelection],['b']);assert.ok(h.state.deletedTaskIds.has('a'));assert.ok(!h.state.tasks.some(t=>t.id==='a'));
});

test('select all stays within the visible archive filter',async()=>{
  const h=await harness();h.state.tasks=[{id:'a',status:'COMPLETED'},{id:'b',status:'COMPLETED',archived_at:'now'}];h.actions['batch-mode']();h.actions['batch-all']();assert.deepEqual([...h.state.batchSelection],['a']);h.actions['show-archived']();assert.equal(h.state.batchSelection.size,0);h.actions['batch-all']();assert.deepEqual([...h.state.batchSelection],['b']);
});

test('a late conversation-follow response cannot reopen a task deleted by the batch',async()=>{
  const next=deferred(),a={...demand('a'),status:'COMPLETED',conversation:{active_task_id:'b'}},b={...demand('b'),status:'COMPLETED'};
  const tasks=new Map([['a',a],['b',b]]);let hold=true;
  const h=await harness(r=>{const id=r.url.split('/')[3];if(r.method==='DELETE'){tasks.delete(id);return reply({deleted_task_id:id});}if(r.url==='/api/tasks/b'&&hold){hold=false;return next.promise;}return reply(r.url.includes('?')?[...tasks.values()]:tasks.get(id));});
  h.attach(a);h.state.tasks=[a,b];h.state.followConversation='a';const refreshing=h.refresh();await tick();
  h.state.batchSelection=new Set(['b']);h.actions['confirm-batch-delete']();await h.actions['delete-batch']();
  next.resolve(reply(b));await refreshing;assert.equal(h.state.taskId,'a');assert.equal(h.state.task.id,'a');assert.ok(!h.state.tasks.some(t=>t.id==='b'));
});

test('a late successful message clears only its saved draft after switching tasks',async()=>{
  const sent=deferred(),a={...demand('a'),status:'PAUSED'},b={...demand('b'),status:'PAUSED'},tasks=[a,b];
  const h=await harness(r=>r.url.endsWith('/messages')?sent.promise:reply(r.url.includes('?')?tasks:tasks.find(t=>r.url.endsWith('/'+t.id))));
  h.attach(a);h.state.tasks=tasks;h.state.draft.text='已发送的补充';h.render(true);const pending=h.createTask();await tick();
  await h.selectTask('b');h.state.draft.text='B 的新草稿';h.elements.get('demand').value='B 的新草稿';
  sent.resolve(reply({task:{...a,revision:2}}));await pending;
  assert.equal(h.state.draft.text,'B 的新草稿');assert.equal(h.elements.get('demand').value,'B 的新草稿');
  await h.selectTask('a');assert.equal(h.state.draft.text,'');assert.equal(h.elements.get('demand').value,'');
  await h.selectTask('b');assert.equal(h.state.draft.text,'B 的新草稿');
});

test('a late failed message for a deleted task cannot lock sending in the surviving task',async()=>{
  const sent=deferred(),second=deferred(),a={...demand('a'),status:'COMPLETED'},b={...demand('b'),status:'PAUSED'},tasks=new Map([['a',a],['b',b]]);
  const h=await harness(r=>{const id=r.url.split('/')[3];if(r.url.endsWith('/messages'))return id==='a'?sent.promise:second.promise;if(r.method==='DELETE'){tasks.delete(id);return reply({deleted_task_id:id});}return reply(r.url.includes('?')?[...tasks.values()]:tasks.get(id));});
  h.attach(a);h.state.tasks=[a,b];h.state.draft.text='A 的新消息';const sending=h.createTask();await tick();await h.selectTask('b');
  h.state.batchSelection=new Set(['a']);h.actions['confirm-batch-delete']();await h.actions['delete-batch']();
  h.state.draft.text='B 的消息';const sendingB=h.createTask();await tick();
  sent.reject(Error('late disconnect'));await sending;assert.equal(h.state.messageUncertain,null);assert.equal(h.state.messagePending.task_id,'b');assert.equal(h.state.taskId,'b');
  second.resolve(reply({task:b}));await sendingB;assert.equal(h.posts().filter(r=>r.url==='/api/tasks/b/messages').length,1);assert.equal(h.state.messagePending,null);
});

test('restoring a saved active-task draft does not erase it during initial task selection',async()=>{
  const t={...demand(),status:'PAUSED'},saved=new Map([['dealpilot:chat-ui:v1',JSON.stringify({taskId:t.id,draft:{text:'恢复后继续编辑',url:'',quantity:1},scroll:42})]]);
  const h=await harness(r=>reply(r.url.includes('?')?[t]:t),{sessionStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)}});
  assert.equal(h.state.taskId,t.id);assert.equal(h.state.draft.text,'恢复后继续编辑');assert.equal(h.elements.get('demand').value,'恢复后继续编辑');
});

test('the unsubmitted home draft is independent of task drafts when browsing history',async()=>{
  const t={...demand('history'),status:'COMPLETED'},h=await harness(r=>reply(r.url.includes('?')?[t]:t));
  h.state.draft.text='首页尚未提交的商品';h.render(true);await h.selectTask(t.id);assert.equal(h.state.draft.text,'');
  h.state.draft.text='历史任务的追问';await h.actions['new-chat']();assert.equal(h.state.taskId,null);assert.equal(h.state.draft.text,'首页尚未提交的商品');
  assert.equal(h.elements.get('demand').value,'首页尚未提交的商品');await h.selectTask(t.id);assert.equal(h.state.draft.text,'历史任务的追问');
});

test('opening existing history completes only that snapshot while a newly created task streams',async()=>{
  const mounts=[],controller={mount:c=>mounts.push(c),suspend(){},forget(){}};
  const old={...demand('old'),status:'COMPLETED'},fresh=demand('fresh');
  const h=await harness(r=>reply(r.method==='POST'?fresh:r.url.includes('?')?[old]:r.url.endsWith('/fresh')?fresh:old),{resultReveal:{create:()=>controller}});
  await h.selectTask('old');assert.ok(mounts.some(c=>c.taskId==='old'&&c.completeExisting===true));
  mounts.length=0;h.render(true);assert.ok(mounts.some(c=>c.taskId==='old'&&c.completeExisting===false));
  await h.actions['new-chat']();h.state.draft.text='创建新任务';mounts.length=0;await h.createTask();
  assert.ok(mounts.some(c=>c.taskId==='fresh'));assert.ok(mounts.filter(c=>c.taskId==='fresh').every(c=>!c.completeExisting));
});

test('deleting one task retains reveal markers shared by a surviving conversation task',async()=>{
  const forgotten=[],controller={mount(){},suspend(){},forget:id=>forgotten.push(id)};
  const tasks=new Map(['a','b'].map(id=>[id,{...demand(id),status:'COMPLETED',conversation:{id:'shared'}}]));
  const h=await harness(r=>{const id=r.url.split('/')[3];if(r.method==='DELETE'){tasks.delete(id);return reply({deleted_task_id:id});}return reply(r.url.includes('?')?[...tasks.values()]:tasks.get(id));},{resultReveal:{create:()=>controller}});
  h.state.tasks=[...tasks.values()];h.state.batchSelection=new Set(['a']);h.actions['confirm-batch-delete']();await h.actions['delete-batch']();
  assert.ok(forgotten.includes('a'));assert.ok(!forgotten.includes('shared'));
});


test('saved editorial result reaches the shipped controller without waiting for its role',async()=>{
  const saved=require('./fixtures/offer-interpretation-087.json');
  for(const stage of ['ready','pending','fallback']){
    const report=structuredClone(saved);report.interpretation.state=stage;
    const task={id:'editorial-controller',status:'COMPLETED',platform:'JD',input:{text:'测试核价'},
      context:{guided:{step:'completed',platform:'JD'},runtime:{side:'SOURCE'},platform_reports:{source:report}}};
    const h=await harness();h.attach(task);h.render(true);const html=h.html();
    assert.match(html,/offer-conclusion/);assert.match(html,/¥6998\.00/);
    assert.match(html,/conclusion-saving[^>]*data-reveal-text="¥500\.00"/);
    assert.ok(html.indexOf('本单已省')<html.indexOf('其他优惠待确认'));
    assert.doesNotMatch(html,/interpretation-originals|查看原文|取证记录/);
    assert.doesNotMatch(html,/class="conversation-policies"/);
    assert.equal(h.posts().length,0,'rendering does not rerun shopping or output roles');
  }
});

test('pending cart guidance shows the requested action instead of a mixed-platform offer dump',async()=>{
  const h=await harness(),task=demand();task.status='PAUSED';task.phase='CART';
  task.context.guided={step:'cart_select',platform:'JD'};
  task.manual_request={type:'guided_shop',title:'待结算合计尚未读全',retry_choice:'confirm_cart',
    base_instructions:'请让购物车底部合计可见后继续。',
    instructions:'请让购物车底部合计可见后继续。\n已保留可见优惠：混杂的满减与京豆长摘要',buttons:[]};
  h.attach(task);h.render(true);
  assert.match(h.html(),/请让购物车底部合计可见后继续/);
  assert.doesNotMatch(h.html(),/混杂的满减与京豆长摘要/);
});

test('the comparison hint follows the model instead of hard-coding an identity warning',async()=>{
  const original=MobileModel.comparison;
  try{
    MobileModel.comparison=task=>({...original(task),comparable:true});
    const h=await harness();h.attach(structuredClone(quoteSourceFixture));const html=h.quotesView(h.state.task);
    assert.match(html,/同款规格已核实 · 左右切换平台/);
    assert.doesNotMatch(html,/同款规格待确认 · 左右切换平台/);
  }finally{MobileModel.comparison=original;}
});

test('approved home checklist stays neutral until the existing task is submitted',async()=>{
  const h=await harness();h.render(true);
  assert.match(h.html(),/<h1>商品比价<\/h1>/);
  for(const text of ['由你选择并进入商品详情','DP 读取优惠与使用条件','你选规格、加购勾选，DP 核价'])assert.ok(h.html().includes(text));
  assert.doesNotMatch(h.html(),/这次，想买什么|aria-current="step"/);
  assert.equal(h.posts().length,0);
  h.attach(demand());h.render(true);assert.doesNotMatch(h.html(),/class="home-flow"/);
  assert.match(h.html(),/id="demand"/);
});

test('platform switching restores each outer reading position without scrolling inner result panes',async()=>{
  const h=await harness();h.attach(structuredClone(quoteSourceFixture));h.render(true);
  const chat={scrollTop:210,scrollHeight:1400,clientHeight:600};
  const frame={dataset:{conversationTask:h.state.task.id}};
  const panes=['source','target'].map(key=>({dataset:{platformKey:key},scrollTop:0,inert:false,setAttribute(){}}));
  const app=h.elements.get('app');
  app.querySelector=query=>query==='.chat-scroll'?chat:query==='.task-conversation'?frame:null;
  app.querySelectorAll=query=>query==='.platform-result'?panes:[];
  h.selectResult('target');assert.equal(chat.scrollTop,210);chat.scrollTop=380;
  h.selectResult('source');assert.equal(chat.scrollTop,210);
  h.selectResult('target');assert.equal(chat.scrollTop,380);
  assert.deepEqual(panes.map(p=>p.scrollTop),[0,0]);assert.deepEqual(panes.map(p=>p.inert),[true,false]);
  assert.equal(h.posts().length,0,'reading-position changes cannot invoke shopping actions');
  h.actions['result-latest']();assert.equal(chat.scrollTop,1400);assert.equal(h.state.chatFollow,true);
});

test('native product link only offers a reference and never submits a task',async()=>{
  const h=await harness();h.state.draft.text='预算8000，只要256G';
  h.windowEvents.get('dealpilot:product-link')({detail:{url:'https://item.jd.com/123.html',platform:'TAOBAO_FAMILY'}});
  assert.match(h.html(),/发现京东商品链接/);assert.match(h.html(),/引用到输入框/);
  assert.equal(h.state.draft.text,'预算8000，只要256G');assert.equal(h.state.draft.url,'');
  assert.equal(h.state.task,null);assert.equal(h.posts().length,0);
  const upload={url:'blob:photo',file:{name:'商品图'}};h.state.uploads=[upload];
  h.actions['reference-product-link']();
  assert.equal(h.state.draft.url,'https://item.jd.com/123.html');assert.equal(h.state.draft.text,'预算8000，只要256G');
  assert.equal(h.state.uploads[0],upload);assert.equal(h.posts().length,0);
  h.actions['clear-home-link']();assert.equal(h.state.draft.text,'预算8000，只要256G');
  assert.match(h.html(),/home-clipboard-title/);
  h.windowEvents.get('dealpilot:product-link')({detail:{url:'https://item.m.jd.com/product/123.html'}});
  assert.match(h.html(),/home-clipboard-title/);
  h.actions['reference-product-link']();assert.equal(h.state.draft.url,'https://item.jd.com/123.html');
  assert.equal(h.state.uploads[0],upload);assert.equal(h.posts().length,0);
});

test('clipboard reference cannot alter an uncertain or in-flight submission',async()=>{
  for(const flag of ['createPending','createUncertain','messagePending','messageUncertain']){
    const h=await harness();h.state.draft.text='保留要求';h.state[flag]=flag.startsWith('message')?{task_id:'t'}:true;
    h.windowEvents.get('dealpilot:product-link')({detail:{url:'https://item.jd.com/123.html'}});
    assert.match(h.html(),/id="clipboard-reference"[^>]*disabled/);
    h.actions['reference-product-link']();assert.equal(h.state.draft.url,'');assert.equal(h.state.draft.text,'保留要求');
    assert.equal(h.posts().length,0);
  }
});

test('clipboard suggestion and ignore leave active shopping task and controls untouched',async()=>{
  const h=await harness(),t=demand();h.attach(t);h.state.draft.text='已有补充';
  h.windowEvents.get('dealpilot:product-link')({detail:{url:'https://detail.tmall.com/item.htm?id=123'}});
  h.actions['ignore-product-link']();
  h.windowEvents.get('dealpilot:product-link')({detail:{url:'https://detail.tmall.com/item.htm?id=123&spm=changed'}});
  assert.doesNotMatch(h.html(),/home-clipboard-title/);assert.equal(h.state.task,t);
  assert.equal(h.state.task.status,'HUMAN_WAIT');assert.equal(h.state.draft.text,'已有补充');assert.equal(h.posts().length,0);
});

test('untrusted clipboard payload is rejected and a clear notification removes a stale suggestion',async()=>{
  const h=await harness(),receive=h.windowEvents.get('dealpilot:product-link');
  receive({detail:{url:'https://item.jd.com.evil.test/123.html',platform:'JD'}});
  assert.doesNotMatch(h.html(),/home-clipboard-title/);
  receive({detail:{url:'https://item.jd.com/123.html'}});assert.match(h.html(),/home-clipboard-title/);
  receive({detail:{url:''}});assert.doesNotMatch(h.html(),/home-clipboard-title/);assert.equal(h.posts().length,0);
});

test('expired images show a notice without loading deleted files or hiding read amounts',async()=>{
  const ref='a'.repeat(32),fresh='b'.repeat(32),t={id:'task-a',status:'COMPLETED',input:{text:'示例商品'},
    context:{guided:{step:'result'},platform_reports:{source:{platform:'JD',cart_frame_ref:ref,
      offer_evidence:[{url:'/artifacts/task-a/screen-'+ref+'.jpg?view=1'},{ref:fresh,url:'/artifacts/task-a/screen-'+fresh+'.png'}],
      purchase:{baseline:{status:'verified',amount_minor:12300,evidence_ref:ref,price_basis:'user_selected_cart_total'},benefits:[]}}}},
    evidence_expired:{at:'2026-12-09T00:00:00Z',names:['screen-'+ref+'.png','screen-'+ref+'.jpg']}};
  const h=await harness();h.attach(t);h.render(true);h.quoteDetail(0);
  const html=h.elements.get('sheet').innerHTML;
  assert.match(html,/截图已过期，已读取信息保留/);
  assert.doesNotMatch(html,new RegExp('src="[^" ]*screen-'+ref));
  assert.match(html,new RegExp('src="[^" ]*screen-'+fresh));
  assert.match(h.html(),/123/);assert.equal(h.posts().length,0);
});

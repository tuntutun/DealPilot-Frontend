/* Same shortcuts in the mobile home and the advanced workbench. Only the phone owns receipts. */
(() => {
  'use strict';
  const names = {jd:'京东',tb:'淘宝',pd:'拼多多',mt:'美团',hx:'花小猪',dd:'滴滴',gd:'高德',fz:'飞猪',tc:'同程'};
  const groups = {
    food:['外卖','mt','tb','jd'], shop:['电商','tb','jd','pd'], flash:['闪购','mt','tb'],
    ride:['打车','hx','dd','gd'], stay:['酒店','fz','dd','tc'], flight:['机票','dd','tc']
  };
  const shops = ['jd','tb','pd'];
  const text = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money = value => '¥'+(value/100).toFixed(2);
  const ranking = prices => shops.filter(k=>Number.isSafeInteger(prices?.[k]?.minor)&&prices[k].minor>0)
    .map(k=>({...prices[k],site:names[k]})).sort((a,b)=>a.minor-b.minor);
  const ready = data => data.available.filter(k=>data.selected.includes(k)&&!data.locked.includes(k));
  const valid = data => data?.ok===true && data.protocol===1 && Number.isSafeInteger(data.total) && data.total>=0 &&
    ['available','selected','installed','pending','locked','history'].every(key=>Array.isArray(data[key]));
  if (typeof module!=='undefined'&&module.exports) {module.exports={ready,ranking,valid};return}
  const glyph = {
    scope:'M4 7h7m4 0h5M4 17h3m4 0h9M15 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM11 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
    ticket:'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4ZM15 6v2m0 3v2m0 3v2',
    compare:'M4 8h16l-4-4M20 16H4l4 4', next:'m9 6 6 6-6 6',
    history:'M4 11a8 8 0 1 1 2 7M4 5v6h5m3-4v5l3 2',
    orb:'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    close:'M6 6l12 12M6 18 18 6'
  };
  const icon = key => `<svg width="19" height="19" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true"><path d="${glyph[key]}"/></svg>`;
  const button = (cmd,copy,cls='',attrs='') => `<button type="button" class="qs-button ${cls}" data-quick="${cmd}" ${attrs}>${copy}</button>`;
  const badge = key => `<span class="qs-badge qs-${key}" aria-hidden="true">${key==='jd'?'JD':names[key].slice(0,1)}</span>`;
  let data=null, busy=false, error='', attention='', page='', timer, record='', selection=new Set();
  const dialog=document.createElement('dialog');
  dialog.className='qs-dialog';dialog.setAttribute('aria-labelledby','quick-title');document.body.append(dialog);
  function quoteRows(row,open=false){
    const quotes=ranking(row.prices), lowest=quotes[0]?.minor;
    return quotes.map(q=>{
      const key=shops.find(site=>names[site]===q.site);
      const rank=quotes.length<2?'':q.minor===lowest?'最低':'+'+money(q.minor-lowest);
      return `<div class="qs-price"><span>${text(q.site)}</span><b>${money(q.minor)}</b>${rank?`<small>${rank}</small>`:''}${open&&key?button('visit:'+key,'去查看','qs-link'):''}</div>${q.promotion?`<div class="qs-note">${text(q.promotion)}</div>`:''}`;
    }).join('');
  }
  function latest(row){
    if(!row)return '';
    return `<article class="qs-record qs-latest"><strong>${text(row.target)}</strong>${quoteRows(row,true)}
      ${shops.filter(s=>row.skipped?.[s]).map(s=>`<div class="qs-note">${names[s]} · ${text(row.skipped[s])}</div>`).join('')}
      ${button('repeat:'+text(row.id),'重新比价','qs-link')}</article>`;
  }
  function home() {
    const available=data?.available||[], pending=data?ready(data):[], installed=data?.installed||[];
    const selected=available.filter(k=>data.selected.includes(k));
    const sites=[...new Set(selected.map(k=>k.split('-')[0]))].filter(k=>Object.hasOwn(names,k));
    const active=data?.running||data?.comparing;
    const disabled=busy?'disabled':'';
    const retry=!data, none=!selected.length;
    const label=retry?(busy?'正在连接手机':'重新连接手机'):data.running?'结束领取':none?'选择领取范围':pending.length?'一键领优惠':'今日已处理';
    const note=error||attention||(data?.configError?'活动配置暂不可用，请联系维护人':data?.pending.length?'部分回执待确认，今天不重复领取':data?.message);
    return `<div class="qs-coupons">
      <section class="qs-ticket" aria-label="一键领优惠">
        <div class="qs-label">累计已领取</div><div class="qs-number"><strong>${data?data.total.toLocaleString('zh-CN'):'—'}</strong> 张</div>
        <div class="qs-controls">${button(retry?'reload':data.running?'stop':none?'scope':'claim',icon('ticket')+label,'qs-main',disabled||((data?.comparing||(!none&&!pending.length&&!active))?'disabled':''))}
        ${button('scope',icon('scope'),'qs-settings','aria-label="调整领取范围" '+(disabled||(!data||data.running?'disabled':'')))}</div>
      </section>
      ${button('scope',`<span class="qs-sites">${sites.map(badge).join('')}</span><span>领取范围${data?' · '+selected.length+' 项':''}</span>${icon('next')}`,'qs-range',disabled||(!data||data.running?'disabled':''))}
    </div>
    <section class="qs-compare">
      <div class="qs-heading"><h2>商品比价</h2>${button('history',icon('history')+'比价历史','qs-link',disabled||(!data?'disabled':''))}</div>
      <div class="qs-note">${data?.automation?'选好规格后点悬浮球，自动找同款、领券、加购并核价。':'选好规格，点悬浮球核对购物车结算价。'}</div>
      ${button(data?.comparing?'stop':'shops',icon('compare')+(data?.comparing?'结束当前比价':'一键商品比价'),'qs-black',disabled||(!data||data.running||!installed.some(k=>shops.includes(k))?'disabled':''))}
      ${!active&&data?.automation?latest(data.latest):''}
      <div class="qs-switchrow">${icon('orb')}<span>购物悬浮球</span>${button('orb','', 'qs-switch',`aria-label="购物悬浮球" role="switch" aria-checked="${!!data?.enabled}" ${disabled||(!data?'disabled':'')}`)}</div>
    </section>
    ${data?.automation&&location.pathname!=='/workbench.html'?`<a class="qs-overlay" href="dealpilot://overlay" data-native="overlay"><span>显示在其他应用上层</span><b>${data.overlayAllowed?'已允许':'去开启'} ›</b></a>`:''}
    ${note?`<div class="qs-info" role="status">${text(note)}${!data&&error&&location.pathname!=='/workbench.html'?'<a href="dealpilot://accessibility" data-native="accessibility">屏幕辅助</a>':''}</div>`:''}`;
  }
  function groupIds(cmd) {
    const [type,key]=cmd.split(':');
    return data.available.filter(id=> type==='all'||(type==='group'?id.endsWith('-'+key):type==='site'?id.startsWith(key+'-'):id===key));
  }
  function toggle(cmd,label,cls='') {
    const ids=groupIds(cmd), on=ids.length>0&&ids.every(id=>selection.has(id));
    return button(cmd,label==='全选'&&on?'取消全选':label,cls,`aria-pressed="${on}" ${ids.length?'':'disabled'}`);
  }
  function range() {
    const chosen=data.available.filter(id=>selection.has(id));
    const sites=Object.keys(names).filter(site=>data.installed.includes(site));
    const categories=Object.entries(groups).map(([id,[name,...keys]])=>`<section class="qs-group">
      <div class="qs-heading"><h3>${name}</h3>${toggle('group:'+id,'全选','qs-link')}</div>
      <div class="qs-options">${keys.map(key=>{
        const code=key+'-'+id;
        const state=!data.installed.includes(key)?'未安装':!data.available.includes(code)?'暂无活动':
          data.pending.includes(code)?'待确认':data.locked.includes(code)?'已处理':'';
        return toggle('item:'+code,`${names[key]}${state?'<small>'+state+'</small>':''}`,'qs-option');
      }).join('')}</div></section>`).join('');
    return `<div class="qs-note">只领免费券，每天零点刷新。成功后当天不再领，按钮变更时由模型核对活动画面。</div>
      <div class="qs-heading"><h3>按平台选择</h3>${toggle('all','全选','qs-link')}</div>
      <div class="qs-sites-grid">${sites.map(k=>toggle('site:'+k,badge(k)+names[k],'qs-option')).join('')}</div>
      ${categories}<footer>${button('save','保存领取范围 · '+chosen.length+' 项','qs-black',busy?'disabled':'')}</footer>`;
  }
  function history() {
    return data.history.length?data.history.map(row=>{
      return `<article class="qs-record"><strong>${text(row.target)}</strong><time>${new Date(Number(row.id)).toLocaleString('zh-CN')}</time>
        ${quoteRows(row)}
        ${button('repeat:'+text(row.id),'按原规格重新比价','qs-link',data.running||data.comparing?'disabled':'')}</article>`;
    }).join(''):'<div class="qs-note">还没有核实过的购物车价格。完成一次核价后，就能在这里按原规格重新比价。</div>';
  }
  function draw() {
    document.querySelectorAll('[data-quick-root]').forEach(node=>{node.innerHTML=home()});
    if(!page||!data)return;
    const scroll=dialog.scrollTop, focus=document.activeElement?.dataset?.quick;
    const title={scope:'领取范围',history:'比价历史',shops:'从哪个平台开始？'}[page];
    const copy=page==='scope'?range():page==='history'?history():`<div class="qs-note">${data.automation?(record?'沿用上次规格，从选定平台重新搜索。':'打开商品页选好规格，在悬浮窗点「开始自动比价」。')+'DP 会查找同款、领免费券、选规格、加购和勾选购物车，不会下单付款。':record?'沿用上次识别的商品和规格，重新核对购物车价格。':'先在商品详情选好规格，点悬浮球识别。去购物车只勾选这一款，再点核价。'}识别时会把当前画面发送到已配置的模型。</div>
      ${shops.filter(k=>data.installed.includes(k)).map(k=>button('shop:'+k,badge(k)+names[k]+icon('next'),'qs-shop',busy?'disabled':'')).join('')||'请先安装京东、淘宝或拼多多。'}`;
    dialog.innerHTML=`<header><h2 id="quick-title">${title}</h2>${button('close',icon('close'),'qs-close','aria-label="关闭"')}</header>
      ${error?`<div role="alert" class="qs-info">${text(error)}</div>`:''}${copy}`;
    if (!dialog.open) dialog.showModal();
    if (focus) [...dialog.querySelectorAll('button')].find(b=>b.dataset.quick===focus)?.focus({preventScroll:true});
    dialog.scrollTop=scroll;
  }
  function close(){page='';record='';dialog.close()}
  function show(next){page=next;draw();dialog.scrollTop=0}
  async function refresh(body) {
    if (busy) return;
    busy=true; error='';attention='';clearTimeout(timer);
    const controller=new AbortController(), deadline=setTimeout(()=>controller.abort(),12000);
    if(body)draw();
    try{
      const response=await fetch('/api/quick-shopping',{cache:'no-store',signal:controller.signal,
        ...(body?{method:'POST',headers:{'Content-Type':'application/json','X-DealPilot-Quick':'1'},body:JSON.stringify(body)}:{})});
      const next=await response.json();
      if(!response.ok||!valid(next)){
        if (!body||response.status===503) data=null;
        error=next.message||'请连接支持快捷购物的手机，仍可在下方输入需求比价。';
      }else{
        data=next;
        if(body&&dialog.open)close();
        if(!next.installed.some(k=>shops.includes(k)))attention='请先安装京东、淘宝或拼多多。';
      }
    }catch{
      data=null;error=body?'未确认操作结果，请先重新连接手机核对。':'快捷购物暂未连接，仍可输入商品信息比价。';
    }finally{
      busy=false;clearTimeout(deadline);
      if(!data&&dialog.open)close();
      draw();
      if(!document.hidden){
        const tomorrow=new Date();tomorrow.setHours(24,0,1,0);
        timer=setTimeout(()=>refresh(),(data?.running||data?.comparing)?2000:tomorrow-Date.now());
      }
    }
  }
  document.addEventListener('click',e=>{
    const cmd=e.target.closest?.('[data-quick]')?.dataset.quick;
    if(!cmd||busy)return;
    if(cmd==='close')return close();
    if(cmd==='reload')return refresh();
    if(!data)return;
    if(cmd==='scope'){selection=new Set(data.selected);return show('scope')}
    if(cmd.startsWith('visit:'))return refresh({action:'visit',site:cmd.split(':')[1]});
    if(cmd==='history')return show('history');
    if(cmd==='shops'||cmd.startsWith('repeat:')){record=cmd.split(':')[1]||'';return show('shops')}
    if(cmd.startsWith('shop:'))return refresh({action:record?'rerun':'compare',site:cmd.split(':')[1],id:record});
    if(cmd==='save')return refresh({action:'select',ids:[...selection]});
    if(cmd==='orb')return refresh({action:'orb',enabled:!data.enabled});
    if(cmd==='claim'||cmd==='stop')return refresh({action:cmd});
    const ids=groupIds(cmd),remove=ids.every(id=>selection.has(id));
    for(const id of ids)remove?selection.delete(id):selection.add(id);
    draw();
  });
  window.addEventListener('dealpilot:back',e=>{if(dialog.open){close();e.preventDefault()}});
  dialog.addEventListener('close',()=>{page='';record=''});
  window.addEventListener('dealpilot:quick-resume',()=>{if(!dialog.open)refresh()});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!dialog.open)refresh()});
  window.QuickShopping={markup:()=>`<div class="qs-root" data-ui-key="quick-shopping" data-quick-root>${home()}</div>`};
  refresh();
})();

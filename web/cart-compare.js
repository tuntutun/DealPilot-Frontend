// The Android host owns tasks and permissions. This view keeps only navigation state.
(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CartCompare = factory();
})(typeof globalThis === 'object' ? globalThis : this, function() {
  'use strict';

  const sites = {tb:'淘宝', jd:'京东', tm:'淘宝'};
  const storeLink = {tb:'compare-taobao',jd:'compare-jd'};
  const statuses = {running:'比价中',paused:'已暂停',interrupted:'待恢复',done:'已完成',
    partial:'部分结果',failed:'未完成',stopped:'已结束'};
  const validId = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
  const validRow = r => validId(r?.id) && ['tb','tm','jd'].includes(r.source) &&
    ((['tb','tm','jd'].includes(r.target) && (r.source==='jd') !== (r.target==='jd')) ||
      (r.legacy===true && r.target===''));
  const pending = r => validRow(r) && !r.legacy && ['running','paused','interrupted'].includes(r.status);
  const ended = r => validRow(r) && (['done','partial','failed','stopped'].includes(r.status) ||
    (r.legacy===true && r.status==='interrupted'));
  const list = items => Array.isArray(items) ? items : [];
  const validCount = n => Number.isSafeInteger(n) && n>0;
  const hasPrice = q => validCount(q?.cents);
  const comparable = h => !h.legacy && h.status==='done' && h.exact===true &&
    (h.modelKnown===true || (h.modelKnown===false && h.styleConfirmed===true)) && hasPrice(h.first) &&
    hasPrice(h.second) && validCount(h.qty) && h.first.qty===h.qty && h.second.qty===h.qty;
  const money = n => validCount(n)
    ? '¥'+(n/100).toLocaleString('en-US',{minimumFractionDigits:n%100?2:0,maximumFractionDigits:2}) : '待核实';
  const pad = n => String(n).padStart(2,'0');
  function when(ms, timeOnly=false) {
    const d=new Date(ms);
    if(!validCount(ms) || !Number.isFinite(d.getTime())) return '';
    const hhmm=pad(d.getHours())+':'+pad(d.getMinutes());
    return timeOnly ? hhmm+':'+pad(d.getSeconds()) : `${d.getMonth()+1}/${d.getDate()} ${hhmm}`;
  }
  function verdict(h) {
    // The native quote engine alone determines a saving, percentage or tie.
    if (comparable(h) && h.summary) return h.summary;
    if (h.legacy && h.summary) return h.summary;
    if (h.status==='done' && h.exact===false && h.summary) return h.summary;
    if (hasPrice(h.first) && hasPrice(h.second)) return '仅列合计，暂不算差价';
    if (hasPrice(h.first) || hasPrice(h.second)) return '已核实'+sites[hasPrice(h.first)?h.source:h.target]+'合计';
    return h.status==='stopped'?'比价已结束':'未能核实价格';
  }
  function saving(h) {
    if(!comparable(h) || !h.summary || !validCount(h.savingCents) || h.first.cents===h.second.cents) return '';
    const platform=sites[h.first.cents<h.second.cents?h.source:h.target];
    return `<span class="dp-saving"><small>${platform}便宜</small><strong>${money(h.savingCents)}</strong></span>`;
  }
  const quantity = (q,unit) => validCount(q) ? q+' '+(unit||'件') : '';
  const specText = (item,unit) => [...list(item?.specs),quantity(item?.qty,unit)].filter(Boolean).join(' · ');
  const name = h => h.name || (h.legacy ? '旧版记录 · 尚未识别商品' : h.step===0 ? '待确认商品' : '型号待确认');
  const icon = (n,size=18,cls='') => `<svg class="ico ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/cart-icons.svg#${n}"/></svg>`;
  const logo = (p,small=false) => `<span class="site ${p==='jd'?'jd':'tb'} ${small?'small':''}" aria-hidden="true">${({tb:'淘',jd:'JD',tm:'淘'})[p]}</span>`;
  const direction = h => `<span class="route">${logo(h.source,true)}${sites[h.source]}${icon('ArrowRight',14)}${h.target?logo(h.target,true)+sites[h.target]:"平台未记录"}</span>`;
  const artwork = p => `<span class="dp-mini-art" aria-hidden="true">${icon('Package',31)}${logo(p,true)}</span>`;
  const brand = '<img src="/assets/cart-logo.svg" alt="">';
  // Stored rows contain no product photos. Illustrations denote a category only.
  function picture(h) {
    const title=name(h);
    const category=/耳机|耳麦|headphones/i.test(title)?1:/鞋/.test(title)?2:
      /手机|iphone|小米\s*1[34567]|pixel\s*\d|galaxy\s*s/i.test(title)?0:null;
    const art=category===null?icon('Package',34):
      `<svg viewBox="0 0 180 200"><use href="/assets/cart-categories.svg#p${category}"/></svg>`;
    return `<span class="dp-mini-art dp-category" data-art="${h.id}" aria-hidden="true">${art}</span>`;
  }
  const filters={all:'全部',same:'同款',near:'近似款',pending:'待核实'};
  function category(h) {
    if (comparable(h)) return 'same';
    return !h.legacy && h.status==='done' && h.exact===false && hasPrice(h.first) &&
      hasPrice(h.second) && validCount(h.qty) && h.first.qty===h.qty && h.second.qty===h.qty &&
      /近似款|平替|规格或款式有差异/.test(h.summary||'')?'near':'pending';
  }
  function prices(h) {
    const pair=[[h.source,h.first],[h.target,h.second]].filter(([site,q])=>sites[site] && hasPrice(q));
    return '<span class="dp-prices">'+pair.map(([site,q])=>`<span aria-label="${sites[site]} ${money(q.cents)}">${logo(site,true)}${money(q.cents)}</span>`).join('')+'</span>';
  }
  const chevron = icon('ChevronRight',16,'dp-next');
  const spread = '<span class="spread"></span>';
  const button = (destination,label,cls='',attrs='') => `<button type="button" class="${cls}" data-action="cart-view" data-dest="${destination}" ${attrs}>${label}</button>`;
  // Only direct taps on links enter the native bridge. No command is executed by parsing a route.
  const native = (command,label,cls='',id='',attrs='') => `<a class="${cls}" data-native="${command}" href="dealpilot://${command}${id?'?id='+id:''}" ${attrs}>${label}</a>`;
  const operation = (h,op,label,cls='dp-dark') => native('compare-'+op,label,cls,h.id);
  const linkContent = (title,sub,key,last=chevron) => `<span class="dp-link-icon">${icon(key,19)}</span><span class="dp-link-txt"><b>${title}</b>${sub?'<small>'+sub+'</small>':''}</span>${last}`;
  const link = (page,title,sub,key) => button(page,linkContent(title,sub,key),'dp-link');
  const bar = (title,right='',back='back') => `<div class="dp-bar">${button(back,icon('ChevronLeft',23),'dp-icon','aria-label="返回"')}<b>${title}</b><div>${right}</div></div>`;
  const more = h => button('options:'+h.id,icon('Ellipsis',20),'dp-icon','aria-label="管理记录"');
  function tabs(page) {
    return `<nav class="dp-nav" aria-label="DealPilot 主导航">${[['home','House','比价'],['records','History','记录'],['me','UserRound','我的']]
      .map(([id,ic,label])=>button(id,icon(ic,22)+'<span>'+label+'</span>',page===id?'on':'',page===id?'aria-current="page"':'')).join('')}</nav>`;
  }

  function create(esc) {
    let n={}, current=null, rows=[], page='home', stack=[], sheet='', detail='', archived=false, guideIndex=-1;
    let filter='all', homeFilter='all';
    const motion=typeof document==='undefined'?null:cartMotion();
    const record = () => rows.find(h=>h.id===detail);
    const ready = () => n.accessibilityConnected===true && n.overlayGranted===true && n.compareEnabled===true;
    const canOpen = () => ready() && n.compareState==='ready' && !current;
    // Older native builds can still serve the new page while a release rolls out.
    const supportsHistory = () => Array.isArray(n.compareRecords);
    const overlayCommand = () => supportsHistory()?'compare-overlay':'compare';
    const perms = () => !n.accessibilityConnected ? ['accessibility','开启屏幕辅助','先开启屏幕辅助','用于读取你选中的规格、数量和合计。']
      : !n.overlayGranted ? [overlayCommand(),'允许上层显示','允许在其他应用上层显示','切到购物 App 时，仍然能点「比价」球。']
      : ['compare','开启悬浮比价','开启悬浮比价','进入购物车后，点「比价」球发起比价。'];
    const stateHint = () => ({chat:'已有任务占用设备',queued:'有任务正在排队',running:'比价任务进行中'})[n.compareState]||'正在连接手机';
    const summary = h => `<div class="dp-summary">${artwork(h.source)}<div><b>${esc(name(h))}</b><p>${esc(specText(h,h.unit)||'规格待确认')}</p></div></div>`;
    function tile(h) {
      const text=category(h)==='near'?'近似款 · 分别查看价格':verdict(h);
      return button('result:'+h.id,`${picture(h)}<span class="dp-capt"><b>${esc(name(h))}</b>
        <small>${esc(specText(h,h.unit)||statuses[h.status])}</small>${prices(h)}
        <span class="dp-difference">${esc(text)}</span></span>
        <span class="dp-age">${when(h.updated||h.started)}${chevron}</span>`,'dp-tile');
    }
    function historyLine(h) {
      const kind=category(h), same=kind==='same', tie=same && h.first.cents===h.second.cents;
      const lower=same && h.first.cents<h.second.cents?'source':'target';
      const amount=saving(h);
      let title='待核实',note=when(h.updated||h.started);
      if (amount) {
        title=sites[h[lower]]+' '+money(lower==='source'?h.first.cents:h.second.cents);
        note=`<span class="dp-saving">低 <strong>${money(h.savingCents)}</strong></span>`;
      } else if (tie) {
        title='两边同价';note=money(h.first.cents);
      } else if (same) {
        title='同款';note='查看合计';
      } else if(kind==='near') {
        title='近似款';note='规格有差异';
      } else if(hasPrice(h.first)!==hasPrice(h.second) && h.target) {
        note='缺'+sites[hasPrice(h.first)?h.target:h.source]+'合计';
      } else if (h.status!=='done' && h.status!=='partial') title=statuses[h.status];
      return button('result:'+h.id,`${picture(h)}<span class="dp-capt"><b>${esc(name(h))}</b>
        <small>${esc(specText(h,h.unit)||statuses[h.status])}</small></span>
        <span class="dp-out"><b>${title}</b><small>${note}</small></span>`,'dp-tile dp-tile-home');
    }
    function filterTabs(active) {
      return `<div class="dp-record-tabs" role="group" aria-label="筛选比价记录">${Object.entries(filters).map(([id,label])=>
        button('filter:'+id,label,active===id?'on':'',`aria-pressed="${active===id}"`)).join('')}</div>`;
    }
    const liveTile = h => button('task',`${artwork(h.source)}<span class="dp-capt"><b>${statuses[h.status]} · ${esc(name(h))}</b><small>${esc(h.reason||h.progress)}</small><span class="dp-difference">查看当前任务</span></span>${chevron}`,'dp-tile dp-live');

    function launch() {
      let title, body, actions;
      if(current) {
        title='当前有一单比价';
        body=esc(current.reason||current.progress||statuses[current.status]);
        actions=button('task','查看任务'+icon('ArrowRight',16),'dp-dark');
      } else if(!ready()) {
        const [command,label,heading,copy]=perms();
        title=heading;
        body=copy;
        actions=native(command,label,'dp-dark');
      } else if(canOpen()) {
        title='购物车比价';
        body='进购物车只勾选一行，再点「比价」悬浮球。';
        actions=['tb','jd'].map(p=>native(storeLink[p],logo(p)+'<b>'+sites[p]+'购物车</b>'+icon('ArrowRight',14),'dp-store','',
          'aria-label="打开'+(p==='tb'?'淘宝（含天猫）':sites[p])+'"')).join('');
      } else {
        title=stateHint();
        body=n.compareState==='chat'?'先暂停已有任务，保留进度后即可比价。':n.compareState==='running'?'请在悬浮球或进度条查看当前任务。':'请等手机就绪后再打开购物车。';
        actions=n.compareState==='chat'?native('compare-pause','暂停已有任务','dp-dark'):'';
      }
      return `<section class="dp-launch ${canOpen()?'is-ready':''}">
        <div class="dp-status" role="status"><h2>${title}</h2><p>${body}</p></div>
        ${actions?'<div class="dp-launch-actions">'+actions+'</div>':''}
        ${n.compareNotice?'<p class="dp-notice">'+esc(n.compareNotice)+'</p>':''}</section>`;
    }
    function home() {
      const recent=rows.filter(h=>!h.archived && (homeFilter==='all'||category(h)===homeFilter));
      const empty=homeFilter==='all'?'完成比价后可在这里回看。':'还没有'+filters[homeFilter]+'比价记录';
      return `<div class="dp-top">${button('drawer',brand+'<strong>DealPilot</strong>','dp-wordmark','aria-label="打开任务侧栏"')}${spread}
        ${!ready()?button('permissions',icon('Settings',20)+'<i class="dp-dot"></i>','dp-icon dp-settings','aria-label="权限设置"'):''}
        ${button('guide',icon('Help',21),'dp-icon','aria-label="使用指南"')}</div>
        <div class="dp-scroll dp-home">${launch()}
        <div class="dp-section-bar"><h3>${button('records','比价记录'+chevron,'','aria-label="全部比价记录与归档"')}</h3></div>
        ${filterTabs(homeFilter)}
        <section class="dp-recent">${recent.map(historyLine).join('')||'<div class="dp-none dp-first">'+icon('ShoppingCart',28)+empty+'</div>'}</section>
        </div>`;
    }

    function guide() {
      const info=[['从一边购物车开始','只勾选一行商品，点悬浮球里的「开始比价」。DP 会读取这行的规格、数量和合计。'],
        ['自动去另一家搜同款','先找同款，默认也比近似款。核对商品和规格后，按需自动加购，只勾选目标行。加购商品会留在购物车。'],
        ['再核一次购物车','加购前复核已选项。已在购物车的商品不重复加购，再核对商品、规格和购物车显示的件数。只比较连续两次读数一致的合计。近似款列出差异，价格未核实时不算差价。']];
      return `${bar('使用指南')}<div class="dp-scroll">
        <h2>只需准备一边购物车</h2><p class="dp-copy">淘宝（含天猫）和京东可以双向比价。</p>
        ${info.map(([title,copy],i)=>`<div class="dp-guide-step ${i===guideIndex?'selected':''}"><i>${i+1}</i><div><b>${title}</b><p>${copy}</p></div></div>`).join('')}
        <p class="dp-disclosure">${icon('ShieldCheck',17)}标品比价不领券、不下单、不付款。</p>
        </div><div class="dp-footer">${current?button('task','查看当前任务','dp-dark'):!ready()?button('permissions','去开启权限','dp-dark'):button('home','返回首页选择平台','dp-dark')}</div>`;
    }

    function me() {
      return `${bar('我的','','home')}<div class="dp-scroll dp-account">
        <div class="dp-identity">${brand}<div><h2>DealPilot</h2><p>买之前，核清楚。</p></div></div>
        <h4>购物辅助</h4>
        ${link('permissions','悬浮比价',ready()?'已就绪 · 每次单独授权':'还需要完成权限设置','Layers')}
        ${native('accessibility',linkContent('屏幕辅助',n.accessibilityConnected?'已连接':'未连接','ScanEye'),'dp-link')}
        ${link('guide','使用指南','查看比价步骤和操作范围','BookOpen')}
        <h4>我的数据</h4>
        ${link('records','比价记录','回看商品、规格和两边合计','History')}
        ${link('privacy','记录与隐私','查看数据的使用范围','ShieldCheck')}
        <h4>高级设置</h4>
        ${native('runtime',linkContent('检查运行状态','','Activity'),'dp-link')}
        ${native('settings',linkContent('服务端连接','','SlidersHorizontal'),'dp-link')}
        <div class="dp-caption">DealPilot ${esc(n.version)}</div></div>${tabs('me')}`;
    }
    function permissions() {
      const row=(command,title,desc,key,on,toggle=false)=>{
        const status=toggle?`<i class="switch ${on?'on':''}"></i>`:`<small class="dp-toggle-status ${on?'on':''}">${on?'已开启':'未开启'}</small>${chevron}`;
        return native(command,linkContent(title,desc,key,status),'dp-link','',toggle?`role="switch" aria-checked="${!!on}"`:'');
      };
      const [command,label]=perms();
      return `${bar('悬浮比价设置')}<div class="dp-scroll dp-settings-body">
        <div class="dp-perm-head"><span class="dp-orb">比价</span><b>${ready()?'悬浮比价已就绪':'完成设置后即可比价'}</b><p>${ready()?'进入购物车后，点屏幕边缘的「比价」球。':'请开启下方权限和悬浮比价开关。'}</p></div>
        ${row('accessibility','屏幕辅助','识别已选商品，自动搜索和核价','ScanEye',n.accessibilityConnected)}
        ${row(overlayCommand(),'上层显示','切换购物 App 后仍可查看进度','Layers',n.overlayGranted)}
        ${row('compare','悬浮比价','显示可拖动的比价球','CircleDot',n.compareEnabled,true)}
        <div class="dp-policy"><b>仅对本次比价生效</b><p>点「开始比价」后，同款和近似款都可自动加购。DP 只勾选目标行，暂停即停止自动操作。</p></div>
        <p class="dp-caption">${esc(n.compareNotice||'屏幕辅助和上层显示权限可在系统设置中管理。')}</p>
        </div><div class="dp-footer">${ready()?button('back','返回','dp-dark'):native(command,label,'dp-dark')}</div>`;
    }
    function privacy() {
      const sections=[['屏幕读取','比价会读取购物页面。商品行、搜索结果和规格面板的局部图会发给模型，用于识别商品和已选规格。'],
        ['加购和勾选','开始比价后默认允许加购同款或近似款，只勾选目标行。商品会保留在购物车，结束任务或删除记录不会撤销加购。'],
        ['比价记录','这里展示本机的商品、规格、合计、核价时间和操作过程。归档可恢复到列表，不会自动继续操作。']];
      return `${bar('记录与隐私')}<div class="dp-scroll dp-privacy"><h2>你能决定每次操作</h2>
        ${sections.map(([t,p])=>`<h3>${t}</h3><p class="dp-copy">${p}</p>`).join('')}
        ${link('records','管理比价记录','归档、恢复或删除单条记录','Archive')}</div>`;
    }

    function records() {
      const items=rows.filter(h=>!!h.archived===archived && (filter==='all'||category(h)===filter));
      const live=!archived && current && ['all','pending'].includes(filter);
      return `<div class="dp-record-title"><h2>${archived?'已归档':'比价记录'}</h2>${spread}
        ${button(archived?'active':'archived',icon(archived?'ArchiveRestore':'Archive',16)+(archived?'返回记录':'已归档'))}</div>
        ${filterTabs(filter)}
        <div class="dp-scroll dp-record-list">${live?liveTile(current):''}
        ${items.map(h=>`<div class="dp-record"><div class="dp-row">${direction(h)}${spread}${more(h)}</div>${tile(h)}</div>`).join('')}
        ${!items.length&&!live?`<div class="dp-none">${icon('Archive',30)}还没有${filter==='all'?(archived?'已归档的':''):filters[filter]}比价记录</div>`:''}
        </div>${tabs('records')}`;
    }
    function task(h) {
      const stages=['读取'+sites[h.source]+'购物车','在'+sites[h.target]+'查找同款','打开加购面板，核对规格','复核已选项与加购状态','核对'+sites[h.target]+'合计'];
      const step=Number.isInteger(h.step) && h.step>=0 && h.step<stages.length ? h.step : 0;
      const running=h.status==='running';
      const blocked=['waiting','queued','chat'].includes(n.compareState);
      const verify=h.status==='interrupted' && h.written===true;
      const resume=running?operation(h,'pause','暂停比价'):
        !ready()?button('permissions','去开启权限','dp-dark'):
        n.compareState==='chat'?native('compare-pause','暂停已有任务','dp-dark'):
        blocked?native('runtime','检查运行状态','dp-dark'):operation(h,'resume',verify?'去'+sites[h.target]+'核对':'继续比价');
      return `${bar('当前任务')}<div class="dp-scroll dp-task">
        <div class="dp-hintline">${direction(h)}${spread}${statuses[h.status]}</div>
        ${summary(h)}
        <div class="dp-policy" role="status"><b>${esc(h.progress||stages[step])}</b>
        ${h.reason?'<p>'+esc(h.reason)+'</p>':''}${blocked?'<p>'+esc(stateHint())+'</p>':''}
        ${verify?'<p>上次可能已经加购或勾选，请手动核对目标购物车。不会重复执行。</p>':''}
        ${n.compareNotice?'<p>'+esc(n.compareNotice)+'</p>':''}</div>
        <div class="dp-stage-list">${stages.map((title,i)=>{
          const price=i===0?h.first:i===4?h.second:null;
          return `<div class="dp-row ${i<=step?'ready':''}">${icon(i<step?'CircleCheck':i===step?'CircleDot':'Clock3',18)}${title}${spread}${hasPrice(price)?money(price.cents):i===step?'进行到这里':''}</div>`;
        }).join('')}</div>
        <p class="dp-caption">任务 ${h.id.slice(0,10)} · ${when(h.started)}</p>
        </div><div class="dp-footer">${button('stop:'+h.id,'结束任务','dp-light')}${resume}</div>`;
    }
    function result(h) {
      const both=comparable(h);
      const lower=both && h.first.cents!==h.second.cents ? (h.first.cents<h.second.cents?'source':'target') : '';
      const stale=[h.first,h.second].some(q=>hasPrice(q) && (!validCount(q.time) || q.time>Date.now() || Date.now()-q.time>=600000));
      const amount=saving(h);
      const tie=both && h.first.cents===h.second.cents;
      const cheapest=lower==='target'?h.second:h.first;
      const card=(q,side)=>{
        const p=h[side],better=side===lower,valid=hasPrice(q);
        if(!p) return '<p class="dp-copy">旧记录没有保存目标平台。</p>';
        const ref=both?'':[q?.name,specText(q,h.unit)].filter(Boolean).join(' · ');
        const desc=[ref,valid?when(q.time,true):'待重新核对'].filter(Boolean).join(' · ');
        const content=`${logo(p)}<span><b>${sites[p]}购物车合计</b><small>${esc(desc)}</small></span><strong>${valid?money(q.cents):'未核实'}</strong>`;
        return valid?button('snapshot:'+side,content,'dp-money'+(better?' better':''),better?'aria-label="'+sites[p]+'合计更低 '+money(q.cents)+'，查看快照"':'')
          :`<div class="dp-money">${content}</div>`;
      };
      const goCart=amount && !stale && canOpen();
      const again=h.legacy?button('home','返回比价首页','dp-dark'):current?button('task','返回当前任务','dp-dark'):!ready()?button('permissions','去开启权限','dp-dark'):
        canOpen()?operation(h,'repeat',icon('Repeat',16)+(h.modelKnown && list(h.specs).length?'按此规格再比':'重新确认规格'),goCart?'dp-recheck':'dp-dark'):button('home','返回比价首页','dp-dark');
      const head=amount||tie?`<h2 class="dp-cert">${icon('Checks',17)}${tie?'两边同价':sites[h[lower]]+'购物车合计'}</h2>
        <div class="dp-total">${money(cheapest.cents)}</div>${amount?'<div class="dp-lead">同款同规格 · '+amount+'</div>':'<p>同款、同规格、同数量，合计一致。</p>'}`:'';
      const note=h.detail||h.reason;
      return `<div class="dp-edge" aria-hidden="true"></div>${bar('比价结果',more(h))}<div class="dp-scroll dp-result">
        <section class="dp-result-head">${head||'<h2>'+esc(verdict(h))+'</h2>'}
        ${!both?'<div class="dp-hintline">'+when(h.updated||h.started)+' · '+statuses[h.status]+'</div>':''}
        ${h.archived?'<small>已归档</small>':''}</section>
        <section class="dp-result-info">
        <div class="dp-summary">${picture(h)}<div><b>${esc(name(h))}</b><p>${esc(specText(h,h.unit)||'规格待确认')}</p></div></div>
        ${!both&&note?'<p class="dp-copy">'+esc(note)+'</p>':''}
        ${h.reason&&h.reason!==note?'<p class="dp-copy">'+esc(h.reason)+'</p>':''}
        ${lower==='target'?card(h.second,'target')+card(h.first,'source'):card(h.first,'source')+card(h.second,'target')}
        ${stale?'<p class="dp-stale">价格已超过 10 分钟或核价时间不明，建议再核一次。</p>':''}
        ${h.effect?'<div class="dp-fact"><b>'+(sites[h.target]||'目标')+'购物车</b><span>'+esc(h.effect)+'</span></div>':''}
        ${button('process','<b>核价依据</b>'+spread+when(h.updated||h.started)+chevron,'dp-fact')}</section>
        </div><div class="dp-footer dp-result-actions">
        ${goCart?operation(h,lower,'去'+sites[h[lower]]+'购物车'+icon('ArrowRight',17)):''}${again}</div>`;
    }
    function process(h) {
      const a=h.first?.cents,b=h.second?.cents;
      const breakdown=comparable(h)?sites[h.source]+' '+money(a)+' · '+sites[h.target]+' '+money(b):'仅列出已确认的价格，不推算价差。';
      const entries=list(h.events).filter(Boolean);
      const evidence=[[h.source,h.first],[h.target,h.second]].filter(([p])=>sites[p]).map(([p,q])=>
        `<div class="dp-fact">${logo(p,true)}<b>${sites[p]}</b><span>${when(q?.time,true)}</span>${spread}<b>${hasPrice(q)?money(q.cents):'未核实'}</b></div>`).join('');
      return `<div class="dp-underlay" inert aria-hidden="true">${result(h)}</div>
        <div class="dp-shade" data-action="cart-view" data-dest="back"></div>
        <section class="dp-evidence" role="dialog" aria-label="核价依据" aria-modal="true">
        <div class="dp-grip"><b>核价依据</b>${spread}${button('back',icon('X',20),'dp-icon','aria-label="关闭核价依据"')}</div>
        <div class="dp-scroll dp-process">
        <b>${esc([name(h),specText(h,h.unit)].filter(Boolean).join(' · '))}</b>${evidence}
        <div class="dp-policy"><b>${esc(verdict(h))}</b><p>${esc(h.detail||breakdown)}</p></div>
        ${h.effect?'<p class="dp-copy">'+esc(h.effect)+'</p>':''}
        <details><summary>查看操作记录${Number.isSafeInteger(h.calls)?' · 模型调用 '+h.calls+' 次':''}</summary>
        ${entries.map(entry=>`<div class="dp-event"><div class="dp-event-meta"><small>${when(entry.time,true)}</small>${['tb','jd','tm'].includes(entry.site)?sites[entry.site]:''}
          ${entry.kind?`<i class="${String(entry.kind).startsWith('模型')?'ai':''}">${esc(entry.kind==='legacy'?'旧版':entry.kind)}</i>`:''}</div>
          <strong>${esc(entry.title)}</strong>${entry.note?'<p>'+esc(entry.note)+'</p>':''}</div>`).join('')||'<p class="dp-copy">未记录更多过程。</p>'}
        <p class="dp-caption">任务 ${h.id.slice(0,10)}</p></details></div></section>`;
    }
    function snapshot(h) {
      const source=page==='source',q=source?h.first:h.second,p=h[page];
      if(!p || !hasPrice(q)) return result(h);
      const visit=current?button('task','返回当前任务','dp-dark'):canOpen()?operation(h,page,'打开'+sites[p]+'购物车'):
        button(ready()?'home':'permissions',ready()?'返回比价首页':'去开启权限','dp-dark');
      return `${bar(sites[p]+'购物车')}<div class="dp-scroll dp-snapshot">
        <p class="dp-snapshot-note">核价时的商品快照</p>
        <div class="dp-merchant">${logo(p)}${esc(q.shop||sites[p])}</div>
        <div class="dp-summary">${artwork(p)}<div><b>${esc(q.name||'商品名称待确认')}</b><p>${esc(specText(q,h.unit))}</p></div></div>
        <div class="dp-row">购物车合计${spread}<strong>${money(q.cents)}</strong></div>
        <p class="dp-copy">${when(q.time)} 核价 · 仅供回看，当前价格以购物车为准。</p>
        </div><div class="dp-footer">${button('back','返回详情','dp-light')}${visit}</div>`;
    }

    function modal() {
      const mask='<div class="dp-mask" data-action="cart-view" data-dest="dismiss"></div>';
      if(sheet==='drawer') {
        const items=rows.filter(h=>!h.archived).slice(0,6);
        return `${mask}<section class="dp-drawer" role="dialog" aria-modal="true" aria-label="任务侧栏">
          <div class="dp-row"><b>任务与记录</b>${spread}${button('dismiss',icon('X',20),'dp-icon','aria-label="关闭侧栏"')}</div>
          ${current?liveTile(current):button(ready()?'home':'permissions',icon('Plus',17)+'新建比价','dp-dark')}
          <div class="dp-drawer-scroll">${items.map(h=>tile(h)).join('')||'<p class="dp-caption">还没有比价记录</p>'}</div>
          ${link('records','比价记录','','History')}${link('me','个人中心','','UserRound')}</section>`;
      }
      const h=sheet==='stop'?current:record();
      if(!h) return '';
      let title,copy='',actions;
      if(sheet==='stop') {
        title='结束这次比价？';
        copy='保留已核实的金额，不会删除已加入购物车的商品。';
        actions=operation(h,'stop','结束并保留记录');
      } else if(sheet==='delete') {
        title='删除这条比价记录？';
        copy='删除后无法恢复，不会改变购物车里的商品。';
        actions=operation(h,'delete','确认删除','dp-light dp-danger');
      } else {
        title=esc(name(h));
        actions=(h.archived?operation(h,'unarchive',icon('ArchiveRestore',17)+'恢复记录','dp-light'):
          operation(h,'archive',icon('Archive',17)+'归档记录','dp-light'))+
          button('delete',icon('Trash2',16)+'删除记录','dp-light dp-danger');
      }
      return `${mask}<section class="dp-sheet" role="dialog" aria-modal="true" aria-labelledby="dp-confirm"><h3 id="dp-confirm">${title}</h3>
        ${copy?'<p>'+copy+'</p>':''}${actions}${button('dismiss','取消','dp-cancel')}</section>`;
    }

    function go(destination,replace=false) {
      sheet='';
      if(destination==='home') stack=[];
      else if(!replace && destination!==page) {
        stack.push(page);
        if(stack.length>10) stack.shift();
      }
      page=destination;
    }
    function back() {
      if(sheet) { sheet=''; return true; }
      if(page==='home') return false;
      go(stack.pop()||'home',true);
      return true;
    }
    function action(value) {
      const [cmd,arg]=String(value).split(':');
      if(cmd===page && !sheet && ['home','me','records'].includes(page)) { motion?.toTop(); return; }
      switch(cmd) {
        case 'filter':
          if(Object.prototype.hasOwnProperty.call(filters,arg)) {
            if(page==='records') filter=arg;
            if(page==='home') homeFilter=arg;
          }
          break;
        case 'back': back(); break;
        case 'dismiss': sheet=''; break;
        case 'drawer': sheet='drawer'; break;
        case 'home': case 'me': case 'privacy': case 'permissions': case 'task': case 'process':
          if(cmd==='me') stack=[];
          go(cmd); break;
        case 'guide': guideIndex=Number(arg); go('guide'); break;
        case 'records': archived=false; stack=[]; go('records',true); break;
        case 'archived': case 'active': archived=cmd==='archived'; sheet=''; break;
        case 'result': case 'options':
          if(!rows.some(h=>h.id===arg)) break;
          detail=arg;
          if(cmd==='result') go('result'); else sheet='options';
          break;
        case 'stop': if(page==='task' && arg===current?.id && current) sheet='stop'; break;
        case 'delete': if(sheet==='options' && record()) sheet='delete'; break;
        case 'snapshot': if(['source','target'].includes(arg) && record()) go(arg); break;
      }
    }

    // Route messages select an existing local record only, never a host operation.
    function accept(next) {
      n=next||{};
      rows=list(n.compareRecords).filter(ended).sort((a,b)=>(b.updated||b.started)-(a.updated||a.started));
      const old=current;
      current=pending(n.compareCurrent)?n.compareCurrent:null;
      const route=n.compareRoute;
      if(route==='records') { filter='all'; action('records'); return true; }
      if(typeof route==='string' && route.startsWith('result:') && rows.some(h=>h.id===route.slice(7))) {
        filter='all';
        action('records');
        action(route);
        archived=!!record()?.archived;
        return true;
      }
      if(page==='task' && old && current?.id!==old.id) {
        action('records');
        if(rows.some(h=>h.id===old.id)) action('result:'+old.id);
      }
      if(['result','source','target','process'].includes(page) && !record()) action('records');
      if(sheet==='options'||sheet==='delete') {
        const row=record();
        if(!row || !!row.archived!==archived) { stack=[]; go('records',true); }
      }
      return false;
    }
    function render() {
      const views={home,me,permissions,privacy,guide,records,task,result,source:snapshot,target:snapshot,process};
      const h=page==='task'?current:record();
      if(!h && ['task','result','process','source','target'].includes(page)) go('home');
      const overlay=sheet?modal():'';
      const key=page==='home'?'home:'+homeFilter:page==='records'?[page,filter,archived].join(':'):h&&['result','source','target','process'].includes(page)?page+':'+h.id:page;
      motion?.beforePaint(page,key,detail);
      return `<div id="dp" data-scroll-key="${key}" data-page="${page}" data-ui-key="cart-${page}">
        <div class="dp-content" ${overlay?'inert':''}>${views[page](h)}</div>${overlay}</div>`;
    }
    return {action,back,accept,render};
  }
  // Rendering stays synchronous. Navigation never dispatches a native command.
  function cartMotion() {
    const positions=new Map(), tabs=['home','records','me'];
    const active=new Set();
    const reduced=()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scroller=root=>root?.querySelector(root.dataset.page==='process'?'.dp-process':'.dp-scroll');
    const root=()=>document.getElementById('dp');
    const ease='cubic-bezier(.22,.74,.16,1)';
    let sequence=0, drag=null, returning=false;

    function animate(el,frames,ms) {
      if(!el?.animate || reduced()) return;
      const a=el.animate(frames,{duration:ms,easing:ease});
      active.add(a);
      a.finished.then(()=>active.delete(a),()=>active.delete(a));
    }
    function beforePaint(page,key,id) {
      const old=root(), from=old?.dataset.page, previous=old?.dataset.scrollKey;
      const seq=++sequence;
      const scroll=scroller(old);
      if(previous && scroll) positions.set(previous,scroll.scrollTop);
      if(positions.size>80) positions.delete(positions.keys().next().value);
      const between=page==='result' && tabs.includes(from) || from==='result' && tabs.includes(page);
      const selector='[data-art="'+id+'"]';
      const start=between && id?old.querySelector(selector)?.getBoundingClientRect():null;
      const finishDrag=returning;
      returning=false;
      queueMicrotask(()=>{
        const next=root();
        if(seq!==sequence || next?.dataset.scrollKey!==key) return;
        const list=scroller(next);
        if(list) list.scrollTop=positions.get(key)||0;
        if(page==='process') {
          const prior=next.querySelector('.dp-underlay .dp-result');
          if(prior) prior.scrollTop=positions.get('result:'+id)||0;
          if(from!=='process') next.querySelector('.dp-grip button')?.focus({preventScroll:true});
        }
        if(previous===key || !from) return;
        drag=null;
        active.forEach(a=>a.cancel());
        active.clear();
        if(finishDrag || reduced()) return;
        if(page==='process') {
          animate(next.querySelector('.dp-evidence'),[{transform:'translateY(88%)'},{transform:'none'}],295);
          animate(next.querySelector('.dp-shade'),[{opacity:0},{opacity:1}],210);
          return;
        }
        const target=start && next.querySelector(selector);
        if(target && start.width>0) {
          const end=target.getBoundingClientRect(), box=next.getBoundingClientRect();
          if(end.width && end.top<box.bottom && start.bottom>box.top && end.bottom>box.top && start.top<box.bottom) {
            const dx=start.x+start.width/2-end.x-end.width/2, dy=start.y+start.height/2-end.y-end.height/2;
            // A noninteractive copy avoids clipping at either scroll boundary.
            const copy=target.cloneNode(true);
            copy.removeAttribute('data-art');
            Object.assign(copy.style,{position:'fixed',pointerEvents:'none',zIndex:'12',left:end.x+'px',top:end.y+'px',
              margin:'0',width:end.width+'px',height:end.height+'px',background:'none'});
            next.append(copy);
            const a=copy.animate([{transform:'translate('+dx+'px,'+dy+'px) scale('+(start.width/end.width)+')'},
              {transform:'none'}],{duration:page==='result'?355:290,easing:ease});
            active.add(a);
            target.style.visibility='hidden';
            const done=()=>{active.delete(a);copy.remove();target.style.visibility='';};
            a.finished.then(done,done);
          }
        }
        if(tabs.includes(page) && tabs.includes(from)) {
          const d=tabs.indexOf(page)>tabs.indexOf(from)?1:-1;
          animate(list,[{opacity:.55,transform:'translateX('+d*14+'px)'},{opacity:1,transform:'none'}],210);
        } else if(from!=='process') animate(list,[{opacity:.7},{opacity:1}],170);
      });
    }

    function begin(x,y,element) {
      const edge=element.closest('.dp-edge');
      const panel=element.closest('.dp-evidence');
      if(!edge && !panel || element.closest('button,a')) return null;
      const body=element.closest('.dp-process');
      if(body && body.scrollTop>0) return null;
      const node=panel||root().querySelector('.dp-content');
      return {x,y,node,body,edge:!!edge,started:performance.now(),distance:0};
    }
    function move(x,y,event) {
      const g=drag;
      if(!g) return;
      const along=g.edge?x-g.x:y-g.y, across=g.edge?y-g.y:x-g.x;
      if(!g.node.isConnected) { drag=null; return; }
      if(!g.moving) {
        if(Math.max(Math.abs(along),Math.abs(across))<6) return;
        if(along<0 || along<Math.abs(across)*1.2 || g.body?.scrollTop>0) { drag=null; return; }
        g.moving=true;
      }
      if(event.cancelable) event.preventDefault();
      g.distance=Math.max(0,along);
      if(!reduced()) g.node.style.transform='translate'+(g.edge?'X':'Y')+'('+g.distance+'px)';
    }
    function end(cancel) {
      const g=drag;
      drag=null;
      if(!g?.moving || !g.node.isConnected) return;
      const size=g.edge?g.node.clientWidth:g.node.clientHeight;
      const velocity=g.distance/Math.max(1,performance.now()-g.started);
      const close=!cancel && (g.distance>size*.32 || g.distance>42 && velocity>.65);
      const back=g.node.querySelector(g.edge?'.dp-bar [data-dest="back"]':'.dp-grip [data-dest="back"]');
      const transform=g.node.style.transform;
      g.node.style.transform='';
      if(close && back) {
        returning=true;
        back.click();
      } else if(transform) animate(g.node,[{transform},{transform:'none'}],195);
    }
    // Touch scroll wins until the evidence is at its top. Do not take over Android's back event.
    document.addEventListener('touchstart',event=>{
      if(drag) end(true);
      const t=event.touches[0];
      if(event.touches.length===1) drag=begin(t.clientX,t.clientY,event.target);
    },{passive:true});
    document.addEventListener('touchmove',event=>{
      if(!drag) return;
      const t=event.touches[0];
      if(event.touches.length!==1 || !event.cancelable) end(true);
      else move(t.clientX,t.clientY,event);
    },{passive:false});
    document.addEventListener('touchend',event=>{
      if(drag?.moving && event.cancelable) event.preventDefault();
      end(false);
    },{passive:false});
    document.addEventListener('touchcancel',()=>end(true));
    document.addEventListener('pointerdown',e=>{
      if(e.pointerType!=='mouse'||e.button!==0) return;
      drag=begin(e.clientX,e.clientY,e.target);
      if(drag) e.target.setPointerCapture(e.pointerId);
    });
    document.addEventListener('pointermove',e=>{if(e.pointerType==='mouse') move(e.clientX,e.clientY,e);});
    for(const type of ['pointerup','pointercancel']) document.addEventListener(type,e=>{
      if(e.pointerType==='mouse') end(type==='pointercancel');
    });
    return {beforePaint,toTop(){scroller(root())?.scrollTo({top:0,behavior:reduced()?'instant':'smooth'});}};
  }

  return {create};
});

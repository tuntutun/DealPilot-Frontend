import assert from 'node:assert/strict';
import {checkCartNavigation} from './cart-navigation.mjs';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

// Exercise the shipped page with synthetic data. The QA seam is never shipped.
const root=path.resolve(fileURLToPath(new URL('../web/',import.meta.url)));
const out=fileURLToPath(new URL('../.test-results/browser/',import.meta.url));
await mkdir(out,{recursive:true});
const checks=[],writes=[],pageErrors=[],externalRequests=[];
const server=createServer(async(req,res)=>{
  try{
    const pathname=new URL(req.url,'http://localhost').pathname;
    if(pathname.startsWith('/api/')){
      if(req.method!=='GET'){
        writes.push({method:req.method,path:pathname});
        res.writeHead(405,{'content-type':'application/json'});res.end('{}');return;
      }
      res.setHeader('content-type','application/json');
      res.end(pathname==='/api/tasks'?'[]':'{}');return;
    }
    const filename=path.resolve(root,pathname==='/'?'index.html':'.'+pathname);
    if(!filename.startsWith(root+path.sep))throw Error('Path outside web root');
    let data=await readFile(filename);
    if(pathname==='/mobile-app.js'){
      const source=data.toString(),exposed=source.replace(/\}\)\(\);\s*$/,
        'window.__qa={state,render,selectResult,actions,quoteDetail};})();');
      assert.notEqual(exposed,source,'controller QA boundary must exist');data=Buffer.from(exposed);
    }
    res.setHeader('cache-control','no-store');
    res.setHeader('content-type',filename.endsWith('.webp')?'image/webp':filename.endsWith('.svg')?'image/svg+xml':filename.endsWith('.css')?'text/css':filename.endsWith('.js')?'application/javascript':'text/html');
    res.end(data);
  }catch{res.writeHead(404);res.end('not found');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${server.address().port}`;
let browser,page;
const check=async(label,callback)=>{await callback();checks.push(label);console.log('PASS '+label);};
const visible=selector=>page.locator(selector).isVisible();
const resize=async(width,height=844)=>{
  await page.setViewportSize({width,height});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
};
const settle=()=>page.evaluate(()=>Promise.all(document.getAnimations().filter(animation=>
  animation.effect?.getComputedTiming().iterations!==Infinity).map(animation=>animation.finished.catch(()=>{}))));
const shot=async name=>{await settle();await page.locator('#toast-region').evaluate(node=>{node.textContent='';});return page.screenshot({path:path.join(out,name+'.png')});};
const offer=url=>page.evaluate(url=>window.dispatchEvent(new CustomEvent('dealpilot:product-link',{detail:{url}})),url);
const noOverflow=async()=>assert.equal(await page.evaluate(()=>{
  const scroller=document.querySelector('.chat-scroll,.dp-scroll');
  return document.documentElement.scrollWidth<=innerWidth+1&&scroller.scrollWidth<=scroller.clientWidth+1;
}),true,'page must fit the viewport horizontally');
const syntheticRow=(platform,amount,ref)=>({platform,cart_frame_ref:ref,
  purchase:{baseline:{status:'verified',amount_minor:amount,evidence_ref:ref,price_basis:'user_selected_cart_total'},benefits:[],offer_ledger:[]}});
const task={id:'browser-synthetic-result',status:'COMPLETED',input:{text:'示例商品，白色 256GB'},
  context:{guided:{step:'completed',platform:'JD'},runtime:{side:'SOURCE'},platform_reports:{
    source:syntheticRow('JD',699800,'a'.repeat(32)),target:syntheticRow('TAOBAO_FAMILY',714900,'b'.repeat(32))}}};
try{
  browser=await chromium.launch({headless:true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{})});
  const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1});
  await context.route('**/*',route=>{
    const url=route.request().url();
    if(!url.startsWith(origin+'/')){externalRequests.push(url);return route.abort();}
    return route.continue();
  });
  page=await context.newPage();page.on('pageerror',error=>pageErrors.push(error.message));
  await page.goto(origin);await page.waitForFunction(()=>!!window.__qa);
  await page.evaluate(()=>{clearInterval(__qa.state.timer);__qa.state.stream?.close();clearTimeout(__qa.state.streamRetry);});
  await check('compare is available only on supported phones, with a native consent prompt',async()=>{
    const setting=page.locator('a[href="dealpilot://compare"]');
    const render=payload=>page.evaluate(detail=>{
      __qa.state.view='me';
      window.dispatchEvent(new CustomEvent('dealpilot:native-state',{detail}));
    },payload);
    await render({accessibilityConnected:true});
    assert.equal(await setting.count(),0);
    await render({compareEnabled:false});
    assert.match(await setting.innerText(),/已关闭/);
    await render({compareEnabled:true,overlayGranted:false});
    assert.match(await setting.innerText(),/允许上层显示/);
    await render({compareEnabled:true,overlayGranted:true,accessibilityConnected:true});
    assert.match(await setting.innerText(),/每单单独授权/);
    await page.evaluate(()=>{__qa.state.view='home';__qa.state.native=null;__qa.render(true);});
    assert.equal(await page.getByText('一键领优惠').count(),0);
  });

  const mode=payload=>page.evaluate(detail=>window.dispatchEvent(new CustomEvent('dealpilot:native-state',{detail})),
    {compareHome:true,accessibilityConnected:true,compareEnabled:true,overlayGranted:true,compareState:'ready',compareRecords:[],...payload});
  const openCartView=dest=>page.locator('#dp [data-dest="'+dest+'"]').first().click();
  const assertCommand=async(command,id='')=>assert.equal(
    await page.locator('#dp [data-native="compare-'+command+'"]').first().getAttribute('href'),
    'dealpilot://compare-'+command+(id?'?id='+id:''));
  const androidBack=async()=>assert.equal(await page.evaluate(()=>window.dispatchEvent(new Event('dealpilot:back',{cancelable:true}))),false);
  const now=Date.now();
  const quote={cents:699900,time:now,name:'无线降噪耳机',shop:'品牌自营旗舰店',specs:['白色','标准版'],qty:1};
  const current={id:'a'.repeat(32),started:now-300000,updated:now,source:'tb',target:'jd',status:'paused',step:1,
    name:quote.name,specs:quote.specs,qty:1,unit:'件',modelKnown:true,first:quote,progress:'正在京东搜索同款',reason:'已返回 DealPilot，自动操作已暂停。'};
  const row={...current,id:'b'.repeat(32),status:'done',reason:'',step:4,exact:true,savingCents:20000,summary:'京东 1件 便宜200 元（约 2.86%）',effect:'已加购并勾选',calls:5,detail:'同款、同规格、同数量，均按购物车合计。',
    second:{...quote,cents:679900},events:[{time:now,site:'tb',kind:'模型识别',title:'读取已选规格',note:'白色 · 标准版'},
      {time:now,site:'jd',kind:'程序核价',title:'核对购物车合计',note:'连续两次合计一致'}]};
  const archived={...row,id:'c'.repeat(32),source:'jd',target:'tm',archived:true};
  const compareRecords=[row,archived];
  await check('cart-first phones only open chat explicitly and show the current permission or task',async()=>{
    await resize(390,774);
    await mode({overlayGranted:false,compareRecords:undefined});
    assert.equal(await page.locator('#new-task').count(),0);
    assert.equal(await page.locator('[data-native="compare"]').count(),1);
    await mode({overlayGranted:false});
    await assertCommand('overlay');
    await openCartView('permissions');
    await noOverflow();await shot('cart-permissions');
    await androidBack();
    await mode({compareState:'chat'});
    await assertCommand('pause');
    await mode({});
    assert.equal(await page.locator('.dp-store').count(),2);
    for(const command of ['taobao','jd']) await assertCommand(command);
    assert.equal(await page.locator('[data-native="compare-tmall"]').count(),0);
    assert.equal(await page.locator('.dp-tag,.dp-wordmark img').evaluateAll(imgs=>imgs.length===2 && imgs.every(i=>i.naturalWidth>0)),true);
    assert.equal(await page.getByText('查优惠').count(),0);
    assert.equal(await page.locator('.dp-tag').getAttribute('src'),'/assets/cart-bag.webp');
    assert.equal(await page.locator('.dp-nav .on').evaluate(el=>getComputedStyle(el).color),'rgb(8, 110, 106)');
    await noOverflow();await shot('cart-first');
    await openCartView('guide');
    const steps=await page.locator('.dp-scroll').innerText();
    assert.match(steps,/自动去另一家搜同款/);
    assert.match(steps,/默认也比近似款/);
    assert.match(steps,/按需自动加购，只勾选目标行/);
    assert.doesNotMatch(steps,/默认关闭|分别授权|确认原商品后/);
    assert.doesNotMatch(steps,/各放好|DP 不加购/);
    await androidBack();
    await mode({compareState:'running'});
    assert.match(await page.locator('.dp-status').innerText(),/悬浮球或进度条/);
    await mode({});
    await page.locator('[data-action="open-legacy"]').click();
    assert.equal(await page.locator('#new-task').count(),1);
    await noOverflow();await shot('cart-chat');
    await page.locator('[data-action="compare-home"]').click();
    assert.equal(await page.locator('#new-task').count(),0);
  });
  await check('filters, reading positions, evidence drag and edge navigation',()=>
    checkCartNavigation({page,mode,row,openCartView,androidBack,settle,shot}));
  await check('native comparison records, task controls and archive, restore and delete stay bound to the displayed id',async()=>{
    await mode({compareRecords});
    await noOverflow();await shot('cart-home');
    assert.equal(await page.locator('.dp-saving strong').innerText(),'¥200');
    await openCartView('drawer');
    assert.equal(await page.locator('#dp .dp-content[inert]').count(),1);
    await shot('cart-drawer');await androidBack();
    await openCartView('records');
    await noOverflow();await shot('cart-records');
    assert.equal(await page.locator('.dp-tile').count(),1);
    await openCartView('options:'+row.id);await assertCommand('archive',row.id);await androidBack();
    await openCartView('archived');
    await openCartView('options:'+archived.id);await assertCommand('unarchive',archived.id);
    assert.equal(await page.locator('[data-native="compare-delete"]').count(),0);
    await openCartView('delete');await assertCommand('delete',archived.id);await androidBack();
    await openCartView('home');
    await mode({compareRecords,compareCurrent:current,compareState:'running'});
    await openCartView('task');
    await noOverflow();await shot('cart-task');
    await assertCommand('resume',current.id);
    await openCartView('stop:'+current.id);await assertCommand('stop',current.id);await androidBack();
    await mode({compareRecords,compareCurrent:{...current,status:'running'},compareState:'running'});
    await assertCommand('pause',current.id);
    await mode({compareRecords:[{...row,id:current.id},...compareRecords]});
    await assertCommand('repeat',current.id);
    await openCartView('records');await openCartView('home');
  });
  await check('native route can open a real result from chat, with price evidence, platform links and narrow-screen navigation',async()=>{
    await page.locator('[data-action="open-legacy"]').click();
    await mode({compareRecords,compareRoute:'result:'+row.id});
    assert.equal(await page.locator('#dp h2').innerText(),row.summary);
    assert.equal(await page.locator('.dp-saving small').innerText(),'京东便宜');
    assert.equal(await page.locator('#dp').evaluate(el=>getComputedStyle(el).color),'rgb(16, 36, 36)');
    assert.equal(await page.locator('.dp-saving strong').evaluate(el=>getComputedStyle(el).color),'rgb(184, 248, 220)');
    await noOverflow();await shot('cart-result');await assertCommand('repeat',row.id);
    for(const side of ['source','target']) {
      await openCartView('snapshot:'+side);await assertCommand(side,row.id);
      await noOverflow();await shot('cart-snapshot-'+side);await androidBack();
    }
    await openCartView('process');
    assert.match(await page.locator('#dp .dp-policy').innerText(),/淘宝 ¥6,999 · 京东 ¥6,799/);
    await noOverflow();await shot('cart-process');await androidBack();
    await resize(320,640);await noOverflow();await shot('cart-result320');
    await mode({compareRecords:[{...row,first:{...quote,cents:1914467},savingCents:1234567}],compareRoute:'result:'+row.id});
    const price=page.locator('.dp-saving strong');
    assert.equal(await price.innerText(),'¥12,345.67');
    assert.ok(await price.evaluate(el=>el.clientHeight<parseFloat(getComputedStyle(el).lineHeight)*1.5));
    await noOverflow();
    await mode({compareRecords,compareRoute:'records'});
    await openCartView('me');await noOverflow();await shot('cart-me320');
    await openCartView('home');await noOverflow();await shot('cart-home320');
    await resize(390);await mode({});
    await page.evaluate(()=>{__qa.state.native=null;__qa.render(true)});
  });
  await check('home preserves the three shopping steps',async()=>assert.equal(await page.locator('.flow-item').count(),3));
  await check('home has no horizontal overflow',noOverflow);
  await check('DP App logo loads as an image',async()=>{
    await page.locator('.dp-app-mark').evaluate(image=>image.decode());
    assert.equal(await page.locator('.dp-app-mark').evaluate(image=>image.naturalWidth>0),true);
  });

  await page.locator('#demand').fill('只要256G，预算8000');
  await page.evaluate(()=>{
    __qa.state.draft.quantity=2;__qa.state.draft.requirements='白色';
    const pixels=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aP9sAAAAASUVORK5CYII='),c=>c.charCodeAt(0));
    const file=new File([pixels],'example.png',{type:'image/png'});
    window.__upload={file,url:URL.createObjectURL(file)};__qa.state.uploads=[window.__upload];
    window.__originalInput=document.querySelector('#demand');
  });
  await offer('https://item.jd.com/123.html?track=old#section');
  await check('clipboard observation preserves focused draft and image',async()=>assert.equal(await page.evaluate(()=>
    document.querySelector('#demand')===window.__originalInput&&document.querySelector('#demand').value==='只要256G，预算8000'&&
    __qa.state.uploads[0]===window.__upload&&__qa.state.draft.url===''&&!__qa.state.task),true));
  await check('clipboard is only a suggestion before user reference',async()=>assert.equal(await visible('.home-clipboard'),true));
  await page.evaluate(()=>document.querySelector('#demand').dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true})));
  await check('IME composition disables reference without losing the typed text',async()=>{
    assert.equal(await page.locator('#clipboard-reference').isDisabled(),true);
    assert.equal(await page.locator('#demand').inputValue(),'只要256G，预算8000');
  });
  await page.evaluate(()=>document.querySelector('#demand').dispatchEvent(new CompositionEvent('compositionend',{bubbles:true})));
  await check('IME completion restores reference',async()=>assert.equal(await page.locator('#clipboard-reference').isEnabled(),true));
  await page.locator('[data-action=reference-product-link]').click();
  await check('reference fills only URL and keeps original draft image and preferences',async()=>assert.equal(await page.evaluate(()=>
    __qa.state.draft.url==='https://item.jd.com/123.html?track=old'&&__qa.state.draft.text==='只要256G，预算8000'&&
    __qa.state.draft.quantity===2&&__qa.state.draft.requirements==='白色'&&__qa.state.uploads[0]===window.__upload&&
    document.querySelector('#demand')===window.__originalInput&&!document.querySelector('.home-clipboard')),true));
  await offer('https://item.m.jd.com/product/123.html?track=new');
  await check('same product does not repeatedly interrupt after reference',async()=>assert.equal(await page.locator('.home-clipboard').count(),0));
  await page.locator('[data-action=clear-home-link]').click();
  await check('clearing the reference restores the same product suggestion',async()=>{
    assert.equal(await visible('.home-clipboard'),true);assert.equal(await page.evaluate(()=>__qa.state.draft.url),'');
  });
  await page.locator('[data-action=reference-product-link]').click();
  await check('restored suggestion is usable and preserves image and text',async()=>assert.equal(await page.evaluate(()=>
    __qa.state.draft.url==='https://item.jd.com/123.html?track=old'&&__qa.state.uploads[0]===window.__upload&&
    __qa.state.draft.text==='只要256G，预算8000'),true));
  await page.locator('[data-action=clear-home-link]').click();await page.locator('[data-action=ignore-product-link]').click();
  await offer('https://item.jd.com/123.html?track=another');
  await check('explicit ignore suppresses the same product',async()=>assert.equal(await page.locator('.home-clipboard').count(),0));
  await offer('https://detail.tmall.com/item.htm?id=456&name=白色+手机');
  await check('different product can still be referenced',async()=>assert.equal(await visible('.home-clipboard'),true));
  await page.locator('[data-action=reference-product-link]').click();
  await check('reference preserves original query bytes across browser/native boundary',async()=>assert.equal(
    await page.evaluate(()=>__qa.state.draft.url),'https://detail.tmall.com/item.htm?id=456&name=白色+手机'));
  await page.locator('#demand').focus();await resize(390,440);
  await check('keyboard-sized viewport keeps composer visible',async()=>assert.equal(await page.evaluate(()=>document.querySelector('.home-dock').getBoundingClientRect().bottom<=innerHeight+1),true));
  await resize(390,844);
  await check('keyboard dismissal retains draft and linked item',async()=>assert.equal(await page.evaluate(()=>
    __qa.state.draft.text==='只要256G，预算8000'&&__qa.state.draft.url.includes('id=456')&&__qa.state.uploads[0]===window.__upload),true));
  await shot('clipboard-restored');
  await page.evaluate(task=>{
    document.querySelector('#demand').blur();document.querySelector('#demand').value='';URL.revokeObjectURL(window.__upload.url);__qa.state.uploads=[];
    Object.assign(__qa.state,{task,taskId:task.id,tasks:[task],sidebar:false,homeMenu:false,presentExistingTaskId:task.id,chatFollow:false});
    __qa.state.draft.text='';__qa.state.draft.url='';__qa.render(true);document.querySelector('.chat-scroll').scrollTop=0;
  },task);
  await check('compact tabs keep platform labels and leave totals in their own reports',async()=>{
    assert.equal(await page.locator('.platform-tab-product').count(),2);
    assert.equal(await page.locator('.platform-summary-price').count(),0);
    assert.match(await page.locator('.platform-result[data-platform=JD]').textContent(),/6,?998/);
    assert.match(await page.locator('.platform-result[data-platform=TAOBAO_FAMILY]').textContent(),/7,?149/);
  });
  const contrastResults=[];
  for(const width of [320,360,390,430]){
    await resize(width);
    for(const platform of ['JD','TAOBAO_FAMILY']){
      const selector=`.platform-tabs button[data-platform=${platform}]`;
      await page.locator(selector).click();await settle();
      await check(`${width}px ${platform}: selected card fits and selects the matching panel`,async()=>{
        await noOverflow();
        const measured=await page.locator(selector).evaluate(button=>{
          const linear=x=>{x/=255;return x<=0.04045?x/12.92:((x+0.055)/1.055)**2.4;};
          const rgb=value=>value.match(/[\d.]+/g).slice(0,3).map(Number);
          const luminance=value=>rgb(value).map(linear).reduce((sum,n,i)=>sum+n*[0.2126,0.7152,0.0722][i],0);
          const style=getComputedStyle(button),rect=button.getBoundingClientRect();
          // Stop-color contrast is conservative: it is not a per-glyph pixel measurement.
          const stops=style.backgroundImage.match(/rgba?\([\d.,\s]+\)/g),backgrounds=stops?.length?stops:[style.backgroundColor];
          return {selected:button.getAttribute('aria-selected'),background:style.backgroundColor,image:style.backgroundImage,border:parseFloat(style.borderTopWidth),
            contrastMeasurement:stops?.length?'gradient-stop-colors; not per-glyph pixels':'solid-background-color',
            matchingPanel:document.getElementById(button.getAttribute('aria-controls'))?.getAttribute('aria-hidden')==='false',
            texts:[...button.querySelectorAll('.platform-summary-name,.platform-tab-product')].map(node=>{
              const foreground=luminance(getComputedStyle(node).color),r=node.getBoundingClientRect();
              const stopContrasts=backgrounds.map(color=>{const background=luminance(color);return {background:color,ratio:(Math.max(background,foreground)+.05)/(Math.min(background,foreground)+.05)};});
              return {class:node.className,text:node.textContent,color:getComputedStyle(node).color,ratio:Math.min(...stopContrasts.map(stop=>stop.ratio)),stopContrasts,
                fits:r.left>=rect.left-1&&r.right<=rect.right+1&&node.scrollWidth<=node.clientWidth+1};
            })};
        });
        assert.equal(measured.selected,'true');assert.equal(measured.matchingPanel,true);assert.equal(measured.texts.length,2);
        for(const text of measured.texts)assert.equal(text.fits,true,`${text.class} must not clip`);
        contrastResults.push({width,platform,...measured});
        const lowContrast=measured.texts.filter(text=>text.ratio<4.5);
        assert.equal(lowContrast.length,0,'selected platform text must meet 4.5:1 contrast');
      });
      await check(`${width}px ${platform}: unselected stays white with dark text`,async()=>assert.equal(await page.evaluate(()=>{
        const s=getComputedStyle(document.querySelector('.platform-tabs [aria-selected=false]'));
        return s.backgroundColor==='rgb(255, 255, 255)'&&s.color==='rgb(32, 32, 32)';
      }),true));
      await shot(`cards-${width}-${platform.toLowerCase()}`);
    }
  }
  await resize(844,390);
  await check('rotation retains the result and active platform',async()=>assert.equal(await page.evaluate(()=>
    __qa.state.taskId==='browser-synthetic-result'&&document.querySelector('.platform-tabs [aria-selected=true]').dataset.platform==='TAOBAO_FAMILY'),true));
  await resize(390,844);
  await page.evaluate(()=>{
    __qa.state.task.evidence_expired={at:'2026-12-09T00:00:00Z',names:['screen-'+ 'a'.repeat(32)+'.png']};__qa.quoteDetail(0);
  });
  await page.locator('#sheet details').evaluateAll(details=>details.forEach(item=>{item.open=true;}));
  await check('expired screenshot shows a notice without loading a deleted image',async()=>{
    assert.match(await page.locator('#sheet').innerText(),/截图已过期，已读取信息保留/);
    assert.equal(await page.locator('#sheet img[src*="'+ 'a'.repeat(32)+'"]').count(),0);
    assert.match(await page.locator('#sheet').innerText(),/6998/);
  });
  await check('UI checks invoke no shopping or backend mutations',async()=>assert.deepEqual(writes,[]));
  await check('UI checks make no external requests',async()=>assert.deepEqual(externalRequests,[]));
  await check('no uncaught browser exception',async()=>assert.deepEqual(pageErrors,[]));
  await writeFile(path.join(out,'checks.json'),JSON.stringify({passed:checks.length,checks,contrastResults,contrastWarnings:[],
    contrastStatus:'no_stop_color_warning',
    scope:'Synthetic frontend layout, interaction and platform tab contrast checks. No model, live platform, OS clipboard permission or Android runtime.'},null,2));
  console.log(`Browser layout/function checks passed: ${checks.length}; checked platform cards: ${contrastResults.length}`);
}catch(error){
  if(page)await shot('failure').catch(()=>{});
  await writeFile(path.join(out,'failure.json'),JSON.stringify({passed:checks.length,checks,error:String(error),writes,pageErrors,externalRequests},null,2));
  console.error(error);process.exitCode=1;
}finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}

import assert from 'node:assert/strict';
import {checkCartNavigation} from './cart-navigation.mjs';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

// Exercise the shipped page with synthetic data.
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
  const scroller=document.querySelector('.dp-scroll');
  return document.documentElement.scrollWidth<=innerWidth+1&&scroller.scrollWidth<=scroller.clientWidth+1;
}),true,'page must fit the viewport horizontally');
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
  await page.goto(origin+'/#live?task=old');
  await check('cold start and delayed bridge never open an editor',async()=>{
    assert.equal(await visible('.empty-state'),true);
    assert.equal(await page.locator('input,textarea,[data-native]').count(),0);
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
  await check('cart-only phones show the current permission or task',async()=>{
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
    assert.ok(await page.locator('.dp-wordmark img').evaluate(img=>img.naturalWidth>0));
    assert.equal(await page.getByText('查优惠').count(),0);
    assert.equal(await page.locator('.dp-status h2').innerText(),'购物车比价');
    assert.equal(await page.locator('.dp-home .dp-record-tabs .on').evaluate(el=>getComputedStyle(el).color),'rgb(8, 110, 106)');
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
    await offer('https://item.jd.com/123.html');
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('dealpilot:open-task',{detail:{taskId:'old'}})));
    await openCartView('drawer');
    assert.equal(await page.locator('[data-action="open-legacy"],#new-task,textarea,input').count(),0);
    await androidBack();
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
    await androidBack();await openCartView('home');
  });
  await check('native route can open a real result with price evidence, platform links and narrow-screen navigation',async()=>{
    await mode({compareRecords,compareRoute:'result:'+row.id});
    assert.equal(await page.locator('#dp h2').innerText(),'京东购物车合计');
    assert.equal(await page.locator('.dp-saving small').innerText(),'京东便宜');
    assert.equal(await page.locator('#dp').evaluate(el=>getComputedStyle(el).color),'rgb(16, 36, 36)');
    assert.equal(await page.locator('.dp-saving strong').evaluate(el=>getComputedStyle(el).color),'rgb(8, 110, 106)');
    assert.equal(await page.locator('.dp-total').innerText(),'¥6,799');
    await assertCommand('target',row.id);
    await noOverflow();await shot('cart-result');await assertCommand('repeat',row.id);
    for(const side of ['source','target']) {
      await openCartView('snapshot:'+side);await assertCommand(side,row.id);
      await noOverflow();await shot('cart-snapshot-'+side);await androidBack();
    }
    await openCartView('process');
    assert.deepEqual(await page.locator('.dp-process .dp-fact b').allTextContents(),['淘宝','¥6,999','京东','¥6,799']);
    assert.ok(await page.locator('.dp-process .dp-policy').innerText().then(t=>t.includes(row.summary) && t.includes(row.detail)));
    await page.locator('.dp-process summary').click();
    assert.equal(await page.locator('.dp-process details[open] .dp-event').count(),2);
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
  });
  await check('workbench new route and N shortcut only show existing tasks',async()=>{
    await page.goto(origin+'/workbench.html#new');
    await page.keyboard.press('n');
    assert.equal(await visible('#view-live'),true);
    assert.equal(await page.locator('#task-form,#task-text,#task-images').count(),0);
    assert.equal(await page.locator('#task-export').count(),1);
  });
  await check('UI checks invoke no shopping or backend mutations',async()=>assert.deepEqual(writes,[]));
  await check('UI checks make no external requests',async()=>assert.deepEqual(externalRequests,[]));
  await check('no uncaught browser exception',async()=>assert.deepEqual(pageErrors,[]));
  await writeFile(path.join(out,'checks.json'),JSON.stringify({passed:checks.length,checks},null,2));
  console.log('Browser checks passed: '+checks.length);
}catch(error){
  if(page)await shot('failure').catch(()=>{});
  await writeFile(path.join(out,'failure.json'),JSON.stringify({passed:checks.length,checks,error:String(error),writes,pageErrors,externalRequests},null,2));
  console.error(error);process.exitCode=1;
}finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}

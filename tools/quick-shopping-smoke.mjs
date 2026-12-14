// Exercise the production web UI against a deterministic phone boundary. Never contact a real device.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {readFile, mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const web=path.resolve(fileURLToPath(new URL('../web/',import.meta.url)));
const out=fileURLToPath(new URL('../.test-results/quick/',import.meta.url));
await mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined});
try {
 const page=await browser.newPage();
 page.setDefaultTimeout(5000);
 const errors=[],writes=[];
 page.on('pageerror',err=>errors.push(err.message));
 const data={ok:true,protocol:1,installed:['jd','tb','pd','mt'],available:['jd-shop','tb-shop','pd-shop','mt-food'],
   selected:['jd-shop','pd-shop','tb-shop','mt-food'],locked:['jd-shop'],pending:[],total:6,enabled:true,
   history:[{id:'1797110000000',target:'<b>规格测试</b>',prices:{jd:{minor:23000},tb:{minor:12901,promotion:'满2件打折'}}}]};
 let online=true;
 await page.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url()),p=url.pathname;
   if(url.hostname!=='127.0.0.1'){errors.push(url.hostname);return route.abort()}
   if(p==='/api/quick-shopping'){
     if(!online)return route.fulfill({status:503,json:{message:'请连接手机'}});
     if(request.method()==='POST'){
       assert.equal(request.headers()['x-dealpilot-quick'],'1');
       const body=request.postDataJSON();writes.push(body);
       if(body.action==='select')data.selected=body.ids;
       if(body.action==='claim')data.running=true;
       if(body.action==='stop')data.running=false;
       if(body.action==='orb')data.enabled=body.enabled;
     }
     return route.fulfill({json:data});
   }
   if(p.startsWith('/api/'))return route.fulfill({json:p==='/api/tasks'||p==='/api/experiences'?[]:{}});
   const file=path.resolve(web,p==='/'?'index.html':'.'+p);
   if(!file.startsWith(web+path.sep))return route.abort();
   try{return await route.fulfill({body:await readFile(file),contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream'})}
   catch{return route.fulfill({status:404,body:''})}
 });
 const get=k=>page.locator('[data-quick="'+k+'"]');
 for(const width of [320,390,430,1440]){
   await page.setViewportSize({width,height:width===320?640:844});
   await page.goto('http://127.0.0.1/'+(width===1440?'workbench.html':''));
   await get('claim').waitFor();
   assert.equal(await page.locator('.qs-number strong').textContent(),'6');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   await page.screenshot({path:path.join(out,'home-'+width+'.png')});
   await get('scope').first().click();
   if(width===390)await page.screenshot({path:path.join(out,'scope.png')});
   assert.equal(await get('item:tc-stay').isDisabled(),true);
   assert.equal(await page.locator('.qs-dialog').evaluate(d=>d.scrollWidth>d.clientWidth),false);
   await get('close').click();
 }
 assert.deepEqual(writes,[]);
 await get('scope').first().click();
 await get('site:tb').click();await get('save').click();await page.locator('dialog.qs-dialog').waitFor({state:'hidden'});
 assert.deepEqual(writes.at(-1),{action:'select',ids:['jd-shop','pd-shop','mt-food']});
 await get('history').click();
 assert.equal(await page.locator('.qs-price').first().textContent(),'淘宝¥129.01最低');
 assert.equal(await page.locator('.qs-record strong b').count(),0);
 await get('repeat:1797110000000').click();await get('shop:tb').click();
 await get('claim').click();await get('stop').click();await get('orb').click();
 await page.waitForFunction(()=>document.querySelector('.qs-switch').getAttribute('aria-checked')==='false');
 assert.deepEqual(writes.map(x=>x.action),['select','rerun','claim','stop','orb']);
 data.automation=true;data.overlayAllowed=false;data.latest={...data.history[0],skipped:{pd:'未核实同款'}};
 await page.goto('http://127.0.0.1/');
 await get('visit:tb').waitFor();
 assert.equal(await page.locator('[href="dealpilot://overlay"]').innerText().then(s=>s.includes('去开启')),true);
 assert.equal(await page.locator('.qs-latest strong b').count(),0);
 assert.ok((await page.locator('.qs-latest').innerText()).includes('未核实同款'));
 await get('visit:jd').click();await page.waitForFunction(()=>document.querySelector('.qs-black:not(:disabled)'));
 assert.deepEqual(writes.at(-1),{action:'visit',site:'jd'});
 online=false;
 await page.goto('http://127.0.0.1/');await get('reload').waitFor();
 assert.equal(await page.locator('.qs-number strong').textContent(),'—');
 assert.equal(await page.locator('#demand').isVisible(),true);
 assert.deepEqual(errors,[]);
 console.log('Quick shopping passed: 4 widths, saved scope, receipt lock, history, rerun, start, stop, orb, offline.');
} finally { await browser.close() }

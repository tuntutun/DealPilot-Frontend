import assert from 'node:assert/strict';

export async function checkCartNavigation({page,mode,row,openCartView,androidBack,settle,shot}) {
  const records=Array.from({length:16},(_,i)=>({
    ...row,id:(100+i).toString(16).padStart(32,'0'),updated:row.updated-i*2000,
    name:['小米 15 Ultra 手机','无线降噪耳机','运动跑鞋'][i%3],
    events:Array.from({length:18},(_,j)=>({...row.events[0],title:'核价步骤 '+j})),
    ...(i%3===1?{summary:'规格或款式有差异，只列两边价格',exact:false}:{}),
    ...(i===2?{status:'partial',second:null}:{})
  }));
  await mode({compareRecords:records});
  await shot('cart-navigation');
  await openCartView('filter:near');
  assert.equal(await page.locator('.dp-tile-home').count(),5);
  assert.equal(await page.locator('.dp-home .dp-saving').count(),0);
  await openCartView('filter:all');
  await openCartView('records');
  for (const [key,count] of [['pending',1],['near',5],['same',10],['all',16]]) {
    await openCartView('filter:'+key);
    assert.equal(await page.locator('.dp-record').count(),count);
    if(key==='near') assert.equal(await page.locator('.dp-saving').count(),0);
  }
  const list=page.locator('.dp-record-list');
  await list.evaluate(el=>{el.scrollTop=420;});
  const top=()=>list.evaluate(el=>el.scrollTop);
  const saved=await top();
  assert.ok(saved>100);
  await openCartView('me');
  await openCartView('records');
  assert.equal(await top(),saved);
  await settle();
  const item=await page.locator('[data-dest="result:'+records[4].id+'"]').boundingBox();
  assert.equal(await top(),saved);
  // Use a real in-viewport pointer so automation does not scroll the row before tapping.
  await page.mouse.click(item.x+item.width/2,item.y+item.height/2);
  await settle();
  assert.equal(await page.locator('.dp-result').count(),1);
  assert.equal(await page.locator('.dp-result .dp-saving').count(),0);
  await openCartView('process');
  await settle();
  const drag=async(x,y,dx,dy)=>{
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+dx,y+dy,{steps:10});
    await page.mouse.up();
    await settle();
  };
  const panel=page.locator('.dp-process');
  await panel.locator('summary').click();
  await panel.evaluate(el=>{el.scrollTop=180;});
  const box=await panel.boundingBox();
  await drag(90,box.y+10,0,200);
  assert.equal(await panel.count(),1);
  await panel.evaluate(el=>{el.scrollTop=0;});
  await drag(90,box.y+10,0,212);
  assert.equal(await panel.count(),0);
  await drag(7,210,19,0);
  assert.equal(await page.locator('.dp-result').count(),1);
  await drag(7,210,170,0);
  assert.equal(await top(),saved);
  await openCartView('filter:near');
  await openCartView('result:'+records[1].id);
  await androidBack();
  assert.equal(await page.locator('[data-dest="filter:near"]').getAttribute('aria-pressed'),'true');
  await openCartView('filter:all');
  await openCartView('home');
  await settle();
  await openCartView('result:'+records[0].id);
  await settle();
  const session=await page.context().newCDPSession(page);
  const swipe=async(x,y,dx,dy)=>{
    const touch=(type,t)=>session.send('Input.dispatchTouchEvent',{type,
      touchPoints:type==='touchEnd'?[]:[{x:x+dx*t,y:y+dy*t}]});
    await touch('touchStart',0);
    for(let i=1;i<=8;i++) await touch('touchMove',i/8);
    await touch('touchEnd',1);
    await settle();
  };
  await openCartView('process');
  await settle();
  await swipe(120,355,0,231);
  assert.equal(await panel.count(),0);
  await swipe(8,280,174,0);
  assert.equal(await page.locator('#dp').getAttribute('data-page'),'home');
  await session.detach();
  await settle();
}

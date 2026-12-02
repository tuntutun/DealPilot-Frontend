const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const Home=require('../web/home-composer');

test('visible viewport uses actual resized height without subtracting a keyboard twice',()=>{
  assert.deepEqual(Home.visibleViewport({height:412,offsetTop:0,scale:1},412),{height:412,top:0});
  assert.deepEqual(Home.visibleViewport({height:412,offsetTop:8,scale:1},800),{height:412,top:8});
  assert.deepEqual(Home.visibleViewport({height:206,offsetTop:40,scale:2},412),{height:412,top:0});
  assert.deepEqual(Home.visibleViewport(null,780),{height:780,top:0});
});

test('long input scrolls within a bounded composer and can shrink again',()=>{
  const node={isConnected:true,style:{},scrollTop:25,scrollHeight:220,value:'规格'.repeat(70)};
  Home.fitInput(node);assert.equal(node.style.height,'112px');assert.equal(node.style.overflowY,'auto');assert.equal(node.scrollTop,25);
  node.scrollHeight=24;Home.fitInput(node);assert.equal(node.style.height,'24px');assert.equal(node.style.overflowY,'hidden');
});

test('small visible IME area reserves room for the attachment and send controls',()=>{
  const node={isConnected:true,style:{},scrollTop:0,scrollHeight:144,value:'规格\n'.repeat(6)};
  Home.fitInput(node,320);
  assert.equal(node.style.height,'60px');assert.equal(node.style.maxHeight,'60px');assert.equal(node.style.overflowY,'auto');
  assert.equal(Home.inputHeightLimit(240),24);assert.equal(Home.inputHeightLimit(800),112);
  assert.equal(node.value,'规格\n'.repeat(6));
});

test('mounting the same native input preserves Chinese composition and listens to the actual viewport',()=>{
  const events={},nodeEvents={},properties={},classes={},frames=[];
  const page={classList:{toggle:(name,value)=>classes[name]=value}};
  const node={isConnected:true,style:{},scrollTop:0,scrollHeight:24,selectionEnd:0,value:'',closest:()=>page,addEventListener:(name,fn)=>nodeEvents[name]=fn};
  const document={activeElement:null,documentElement:{dataset:{nativeApp:'true'},style:{setProperty:(key,value)=>properties[key]=value}},getElementById:()=>node,addEventListener:(name,fn)=>events[name]=fn};
  const window={document,innerHeight:800,visualViewport:{height:800,offsetTop:0,scale:1,addEventListener:(name,fn)=>events['viewport:'+name]=fn},
    requestAnimationFrame:fn=>{frames.push(fn);return frames.length},cancelAnimationFrame(){},addEventListener:(name,fn)=>events[name]=fn};
  vm.createContext(window);vm.runInContext(fs.readFileSync(path.join(__dirname,'../web/home-composer.js'),'utf8'),window);
  window.HomeComposer.mount();document.activeElement=node;nodeEvents.compositionstart();window.HomeComposer.mount();
  assert.equal(window.HomeComposer.isComposing(),true);
  assert.equal(classes['input-mode'],true,'focus shows the compact checklist even before IME resize');
  window.innerHeight=410;window.visualViewport.height=410;events['viewport:resize']();frames.shift()();
  assert.equal(properties['--home-visible-height'],'410px');assert.equal(classes['keyboard-open'],true);
  node.value='只要黑色';window.innerHeight=800;window.visualViewport.height=800;window.HomeComposer.syncViewport();
  assert.equal(classes['input-mode'],false,'dismissing IME restores the checklist without requiring blur');
  assert.equal(node.value,'只要黑色');assert.equal(window.HomeComposer.isComposing(),true);
  nodeEvents.pointerdown();window.HomeComposer.syncViewport();assert.equal(classes['input-mode'],true,'tapping a still-focused textarea opens the compact flow again');
  nodeEvents.compositionend();assert.equal(window.HomeComposer.isComposing(),false);
  assert.ok(events['dealpilot:insets']);assert.ok(events['viewport:scroll']);
});

test('production composer includes no simulated keyboard or sample purchase flow',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../web/home-composer.js'),'utf8');
  assert.doesNotMatch(source,/demo-keyboard|keyboardHTML|data-kb-action|小米手环|resetExample/);
});

test('rotation resets the keyboard baseline while preserving the focused draft and composition',()=>{
  const properties={},classes={},nodeEvents={};
  const page={classList:{toggle:(name,value)=>classes[name]=value}};
  const node={isConnected:true,style:{},scrollTop:0,scrollHeight:48,selectionStart:2,selectionEnd:2,value:'只要黑色',closest:()=>page,addEventListener:(name,fn)=>nodeEvents[name]=fn};
  const document={activeElement:null,documentElement:{dataset:{},style:{setProperty:(key,value)=>properties[key]=value}},getElementById:()=>node,addEventListener(){}};
  const window={document,innerWidth:390,innerHeight:800,visualViewport:{height:800,offsetTop:0,scale:1,addEventListener(){}},requestAnimationFrame(){},cancelAnimationFrame(){},addEventListener(){}};
  vm.createContext(window);vm.runInContext(fs.readFileSync(path.join(__dirname,'../web/home-composer.js'),'utf8'),window);
  const home=window.HomeComposer;home.mount();document.activeElement=node;nodeEvents.compositionstart();
  window.innerHeight=410;window.visualViewport.height=410;home.syncViewport();
  assert.equal(classes['keyboard-open'],true);assert.equal(properties['--home-visible-height'],'410px');
  window.innerWidth=800;window.innerHeight=240;window.visualViewport.height=240;home.syncViewport();
  // Closing the keyboard does not necessarily blur the input. Landscape must
  // establish its own full height before another IME opening.
  window.innerHeight=390;window.visualViewport.height=390;home.syncViewport();
  assert.equal(classes['keyboard-open'],false);assert.equal(properties['--home-visible-height'],'390px');
  window.innerHeight=240;window.visualViewport.height=240;home.syncViewport();assert.equal(classes['keyboard-open'],true);
  window.innerWidth=390;window.innerHeight=800;window.visualViewport.height=800;home.syncViewport();
  window.innerHeight=410;window.visualViewport.height=410;home.syncViewport();
  assert.equal(classes['keyboard-open'],true);assert.equal(properties['--home-visible-height'],'410px');
  assert.equal(document.activeElement,node);assert.equal(node.value,'只要黑色');assert.equal(node.selectionStart,2);assert.equal(node.selectionEnd,2);assert.equal(home.isComposing(),true);
});

const test=require('node:test');
const assert=require('node:assert/strict');
const ProductLink=require('../web/product-link');

test('recognizes product URLs and known short links without product metadata or requests',()=>{
  const jd=['https://item.jd.com/123.html','http://item.m.jd.com/product/123.html',
    'https://item.m.jd.com/ware/view.action?wareId=123','https://u.jd.com/abc_123','https://3.cn/Abc'];
  const tb=['https://item.taobao.com/item.htm?id=123','https://detail.tmall.com/item.htm?id=123',
    'https://detail.m.tmall.com/item.htm?id=123','https://h5.m.taobao.com/awp/core/detail.htm?id=123',
    'https://m.tb.cn/h.Abc123','https://e.tb.cn/h.Abc123?tk=x'];
  for(const [platform,urls] of [['JD',jd],['TAOBAO_FAMILY',tb]])for(const url of urls){
    const parsed=ProductLink.parse('复制这段分享文字 '+url+'，查看商品');
    assert.equal(parsed.platform,platform,url);assert.equal(parsed.url,url);
    assert.deepEqual(Object.keys(parsed).sort(),['key','platform','url']);
  }
});

test('ignores homepages, search links, unrelated hosts and ambiguous URL authorities',()=>{
  const invalid=['https://jd.com','https://www.jd.com/','https://item.jd.com/',
    'https://search.jd.com/Search?keyword=phone','https://item.jd.com.evil.test/123.html',
    'https://evil.test/?url=https%3A%2F%2Fitem.jd.com%2F123.html',
    'https://u.jd.com/','https://m.tb.cn/','https://m.tb.cn/profile','https://tb.cn/h.Abc',
    'https://item.taobao.com/item.htm','https://detail.tmall.com/item.htm?id=oops',
    'https://h5.m.taobao.com/other/detail.htm?id=123','javascript:https://evil.test/',
    'https://person@item.jd.com/123.html','https://item.jd.com:443/123.html',
    'https://item.jd.com:80/123.html','https://item.jd.com\\@evil.test/123.html',
    'https://item.jd.com/123.html?q='+'a'.repeat(2048),'a'.repeat(16385)];
  for(const url of invalid)assert.equal(ProductLink.parse(url),null,url.slice(0,100));
});

test('retains selected SKU and useful query parameters, and discards only fragment',()=>{
  const value=ProductLink.parse('https://item.taobao.com/item.htm?id=123&skuId=456&spm=abc#detail');
  assert.equal(value.url,'https://item.taobao.com/item.htm?id=123&skuId=456&spm=abc');
  assert.notEqual(value.key,ProductLink.parse(value.url.replace('456','789')).key);
});

test('reference preserves all draft fields and only fills the existing link field',()=>{
  const state=ProductLink.create(),draft={text:'预算8000，只要256G',quantity:2,requirements:'白色',source_platform:'AUTO',url:''};
  assert.equal(state.offer('https://item.jd.com/123.html'),true);
  assert.equal(state.reference(draft),true);
  assert.deepEqual(draft,{text:'预算8000，只要256G',quantity:2,requirements:'白色',source_platform:'AUTO',url:'https://item.jd.com/123.html'});
  assert.equal(state.current(),null);
  assert.equal(state.offer('https://item.m.jd.com/product/123.html?track=new'),false);
});

test('shared native/web link vectors preserve exact validated URLs',()=>{
  for(const item of require('./shared/product-links.json')){
    const actual=ProductLink.parse(item.input);
    assert.deepEqual(actual?{url:actual.url,platform:actual.platform}:null,item.expected,item.id);
  }
});

test('clearing an attached reference restores it without forgetting explicit dismissals',()=>{
  const state=ProductLink.create(),draft={text:'只要256G',url:''},url='https://item.jd.com/123.html';
  state.offer(url);state.reference(draft);assert.equal(state.current(draft),null);
  state.release(draft.url);draft.url='';assert.equal(state.current(draft).url,url);
  state.reference(draft);state.offer('普通文字');state.release(draft.url);draft.url='';
  state.offer(url);assert.equal(state.current(draft).url,url);
  state.dismiss();state.release(url);state.offer(url);assert.equal(state.current(draft),null);
});

test('submitted references stay quiet when the draft is reset; replacement can be restored independently',()=>{
  const state=ProductLink.create(),draft={url:''};state.offer('https://item.jd.com/123.html');state.reference(draft);
  draft.url='';assert.equal(state.current(draft),null,'submission resets must not re-prompt');
  state.offer('https://item.jd.com/456.html');state.reference(draft);state.release(draft.url);draft.url='';
  assert.equal(state.current(draft).url,'https://item.jd.com/456.html');
});

test('ignored items stay quiet across tracking changes and new invalid clipboard clears the card',()=>{
  const state=ProductLink.create();state.offer('https://item.jd.com/123.html?track=old');state.dismiss();
  assert.equal(state.offer('https://item.jd.com/123.html?track=new'),false);
  state.offer('https://item.jd.com/456.html');assert.ok(state.current());
  state.offer('https://item.jd.com/123.html');assert.equal(state.current(),null);
  state.offer('https://item.jd.com/456.html');state.offer('银行卡密码等普通文字');assert.equal(state.current(),null);
});

test('a URL already typed or attached is not suggested a second time',()=>{
  const state=ProductLink.create();state.offer('https://item.jd.com/123.html');
  assert.equal(state.current({url:'https://item.m.jd.com/product/123.html'}),null);
  assert.equal(state.current({text:'预算8000 https://item.jd.com/123.html'}),null);
  assert.ok(state.current({text:'预算8000'}));
});

test('share text preserves native token boundaries instead of extracting embedded product URLs',()=>{
  for(const text of ['javascript:https://item.jd.com/123.html','data:https://item.jd.com/123.html',
    'xhttps://item.jd.com/123.html','next=https://item.jd.com/123.html',
    'https://evil.test/?next=https://item.jd.com/123.html','https://evil.test/#https://item.jd.com/123.html']){
    assert.equal(ProductLink.parse(text),null,text);
  }
  for(const delimiter of ['，','。','；','：','！','？','、','）','】','》','」','』']){
    assert.equal(ProductLink.parse('商品（https://item.jd.com/123.html'+delimiter+'查看').url,'https://item.jd.com/123.html');
  }
  assert.equal(ProductLink.parse('非商品 https://example.com/\n购买地址：https://item.jd.com/123.html').platform,'JD');
});

test('ambiguous, encoded, zero and overlength product ids are rejected consistently with native',()=>{
  for(const url of ['https://item.taobao.com/item.htm?id=123&id=456',
    'https://item.taobao.com/item.htm?id=123&id=123','https://item.taobao.com/item.htm?id=123&id=',
    'https://item.m.jd.com/ware/view.action?wareId=123&wareId=456',
    'https://item.taobao.com/item.htm?%69d=123','https://item.taobao.com/item.htm?id=%31%32%33',
    'https://item.jd.com/0.html','https://item.jd.com/0123.html',
    'https://item.taobao.com/item.htm?id=0','https://item.m.jd.com/ware/view.action?wareId=0123',
    'https://item.jd.com/'+'1'.repeat(25)+'.html','https://item.taobao.com/item.htm?id='+'1'.repeat(25)]){
    assert.equal(ProductLink.parse(url),null,url);
  }
  assert.ok(ProductLink.parse('https://item.jd.com/'+'1'.repeat(24)+'.html'));
  assert.ok(ProductLink.parse('https://item.taobao.com/item.htm?id='+'1'.repeat(24)+'&skuId=456'));
});

test('raw authority, raw path and unsafe encodings cannot be normalized into allowed product links',()=>{
  const urls=['https://%69tem.jd.com/123.html','https://item.jd.com/%31%32%33.html',
    'https://item.jd.com/ignored/../123.html','https://item.taobao.com/ignored/../item.htm?id=123',
    'https://item.taobao.com/%69tem.htm?id=123'];
  for(const unsafe of ['%00','%0a','%1F','%7f','%5c','%5C','\u0000','\u007f','\u0085','\u202e','\u200b'])
    urls.push('https://item.jd.com/123.html?x='+unsafe+'value');
  for(const url of urls)assert.equal(ProductLink.parse(url),null,JSON.stringify(url));
  assert.equal(ProductLink.parse('https://ITEM.JD.COM/123.html?skuId=456&share=%E4%B8%AD%E6%96%87').key,'JD:item:123:sku:456');
});

test('short link tokens have the same inclusive 128 character bound as native',()=>{
  for(const prefix of ['https://u.jd.com/','https://3.cn/','https://m.tb.cn/h.','https://e.tb.cn/h.']){
    assert.ok(ProductLink.parse(prefix+'a'.repeat(128)),prefix);
    assert.ok(ProductLink.parse(prefix+'a'.repeat(128)+'/'),prefix);
    assert.equal(ProductLink.parse(prefix+'a'.repeat(129)),null,prefix);
  }
});

test('reference refuses a candidate already manually typed or attached without modifying the draft',()=>{
  for(const draft of [
    {text:'预算8000 https://item.m.jd.com/product/123.html?from=typed',url:''},
    {text:'只要256G',url:'https://item.jd.com/123.html?from=attached'}
  ]){
    const state=ProductLink.create();state.offer('https://item.jd.com/123.html?from=clipboard');
    const before=JSON.stringify(draft);
    assert.equal(state.current(draft),null);assert.equal(state.reference(draft),false);
    assert.equal(JSON.stringify(draft),before);
  }
});

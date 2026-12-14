const {test}=require('node:test');
const assert=require('node:assert/strict');
const {ready,ranking,valid}=require('../web/quick-shopping.js');

test('only installed, selected, unlocked campaigns may be retried',()=>{
  const data={available:['tb-shop','jd-shop','pd-shop'],selected:['tb-shop','jd-shop','mt-food'],locked:['tb-shop']};
  assert.deepEqual(ready(data),['jd-shop']);
  assert.deepEqual(ready({...data,locked:['jd-shop','tb-shop']}),[]);
  assert.deepEqual(ready({...data,locked:[]}),['tb-shop','jd-shop']);
});
test('no fabricated totals on missing phone or old protocol',()=>{
  assert.equal(valid({}),false);
  const response={ok:true,protocol:1,total:0,available:[],installed:[],selected:[],locked:[],pending:[],history:[]};
  assert.equal(valid(response),true);
  assert.equal(valid({...response,total:null}),false);
  assert.equal(valid({...response,total:-1}),false);
  assert.equal(valid({...response,protocol:0}),false);
});
test('only positive integer cart amounts from e-commerce platforms can rank',()=>{
  const prices={jd:{minor:18900},pd:{minor:null},tb:{minor:17000,promotion:'满2件打折'},mt:{minor:200}};
  assert.deepEqual(ranking(prices).map(r=>[r.site,r.minor]),[['淘宝',17000],['京东',18900]]);
  assert.deepEqual(ranking({jd:{minor:0},tb:{minor:'99'},pd:{minor:8.2}}),[]);
  assert.equal(ranking(prices)[0].promotion,'满2件打折');
});

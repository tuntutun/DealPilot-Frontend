const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const read = path => readFileSync(__dirname+'/../'+path,'utf8');
const cart = require('../web/cart-compare').create(String);
test('cart shell contains no old composer or task creation path',()=>{
  const html = read('web/index.html');
  assert.deepEqual([...html.matchAll(/<script src="\/(.*?)"/g)].map(m=>m[1]),['cart-compare.js','mobile-app.js']);
  assert.doesNotMatch(html+read('web/mobile-app.js'),/task-form|type="file"|open-legacy|product-link|sessionStorage|\/api\/tasks|new EventSource/);
  for (const page of ['home','drawer','me','privacy','records']) {
    cart.action(page);
    assert.doesNotMatch(cart.render(),/对话|选购|商品名或链接|open-legacy|<textarea|<input/);
  }
});
test('workbench keeps existing task management and cannot create old tasks',()=>{
  const web = read('web/workbench.html')+read('web/app.js');
  assert.doesNotMatch(web,/view-new|submitTask|task-form|id="task-text"|task-images|task-url|showView\('new'|api\('\/api\/tasks',/);
  assert.match(web,/task-export/);
  assert.match(web,/recent-tasks/);
});
test('old notifications navigate home without reading a clipboard or resuming tasks',()=>{
  const host = read('android/src/main/java/com/dealpilot/mobile/MainActivity.kt');
  assert.doesNotMatch(host,/ClipboardManager|primaryClip|ProductLinkClipboard|dealpilot:product-link|#live\?task/);
  assert.match(host,/history\.replaceState\(null, '', '#home'\)/);
  assert.match(host,/pausableTask == id/);
});

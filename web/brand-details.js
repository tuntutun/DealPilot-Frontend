/* Presentation only: no recognition, execution or network requests. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.BrandDetails=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const states={
    idle:'<path d="M12 16h7"/>',
    understand:'<circle cx="15.5" cy="16" r="1.6" fill="currentColor" stroke="none"/>',
    search:'<path d="m12 19 6-6m-4 0h4v4"/>',
    pick:'<circle cx="16" cy="16" r="2"/>',
    read:'<path d="M12 14h7m-7 4h5"/>',
    cart:'<path d="M12 13v6h7v-6"/>',
    verify:'<path d="m12 16 3 3 5-6"/>',
    paused:'<path d="M13 13v6m5-6v6"/>',
    failed:'<path d="M16 12v5m0 3h.01"/>'
  };
  function mark(stage='idle'){
    const key=Object.hasOwn(states,stage)?stage:'idle';
    return `<svg class="dp-brand-mark" data-brand-state="${key}" viewBox="0 0 32 32" aria-hidden="true"><path class="dp-brand-outline" d="M23.8 9A10.6 10.6 0 0 0 16 5H7v22h9a10.6 10.6 0 0 0 7.8-4"/><g class="dp-brand-indicator">${states[key]}</g></svg>`;
  }
  function linkMessage(message){
    // A link card names its source only. Current selected-product titles cannot
    // establish what an earlier link referred to, so never substitute one here.
    if(message?.role!=='user'||typeof message.content!=='string')return null;
    const original=message.content.trim();
    if(!/^https?:\/\/\S+$/i.test(original))return null;
    try{const url=new URL(original);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)return null;return {title:'商品链接',source:url.hostname,original:message.content};}catch{return null;}
  }
  return {mark,linkMessage};
});

(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.ProductLink=api;
})(typeof window==='object'?window:globalThis,function(){
  'use strict';
  // Only recognize a link. Resolving a product and starting a task remain in
  // the existing user-confirmed flow; this module never requests the network.
  const productId=/^[1-9][0-9]{0,23}$/;
  const unsafeEncoding=/%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)/i;
  const blockedPrefix=/[A-Za-z0-9+.:/_=%\\-]/;
  function parse(text){
    if(typeof text!=='string'||text.length<1||text.length>16384)return null;
    // Match the native extractor's token and boundary rules. An embedded URL
    // inside another scheme or a query parameter is not a clipboard product.
    const links=text.matchAll(/https?:\/\/[^\s<>"'`，。；：！？、（）【】《》「」『』)\]}]+/gi);
    for(const match of links){
      if(match.index>0&&blockedPrefix.test(text[match.index-1]))continue;
      const raw=match[0].replace(/[.,;:!?]+$/,'');
      if(raw.length>2048||/[\\\u0000-\u001f\u007f-\u009f\p{Cf}]/u.test(raw)||unsafeEncoding.test(raw))continue;
      try{
        const u=new URL(raw),host=u.hostname.toLowerCase();
        // WHATWG URL can decode a hostname or normalize dot segments. Native
        // URI does neither for these allowlists, so validate the raw parts.
        const parts=raw.match(/^https?:\/\/([^/?#]+)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/i);
        if(!parts||!['http:','https:'].includes(u.protocol)||u.username||u.password||
          !/^[A-Za-z0-9.-]+$/.test(parts[1])||parts[1].toLowerCase()!==host)continue;
        const path=parts[2],query=parts[3]||'';
        const queryId=name=>{
          const fields=query.split('&').filter(field=>field.split('=',1)[0]===name);
          if(fields.length!==1)return null;
          const index=fields[0].indexOf('='),value=index<0?'':fields[0].slice(index+1);
          return productId.test(value)?value:null;
        };
        let platform=null,item=null;
        if(host==='item.jd.com')item=path.match(/^\/([1-9][0-9]{0,23})\.html$/)?.[1];
        if(host==='item.m.jd.com')item=path.match(/^\/product\/([1-9][0-9]{0,23})\.html$/)?.[1];
        if(host==='item.m.jd.com'&&path==='/ware/view.action')item=queryId('wareId');
        if(item)platform='JD';
        if(!platform&&['item.taobao.com','detail.tmall.com','detail.m.tmall.com'].includes(host)
            &&path==='/item.htm'&&(item=queryId('id')))platform='TAOBAO_FAMILY';
        if(!platform&&host==='h5.m.taobao.com'&&path==='/awp/core/detail.htm'&&(item=queryId('id')))
          platform='TAOBAO_FAMILY';
        if(!platform&&['u.jd.com','3.cn'].includes(host)&&/^\/[A-Za-z0-9_-]{1,128}\/?$/.test(path))platform='JD';
        if(!platform&&['m.tb.cn','e.tb.cn'].includes(host)&&/^\/h\.[A-Za-z0-9]{1,128}\/?$/.test(path))platform='TAOBAO_FAMILY';
        // Keep query bytes and casing exactly as native URI does. URL is only
        // used for validation/identity, never to reserialize a signed share URL.
        if(platform)return {url:raw.split('#',1)[0],platform,key:platform+':'+(item?'item:'+item+(u.searchParams.get('skuId')?':sku:'+u.searchParams.get('skuId'):''):host+path)};
      }catch{}
    }
    return null;
  }

  function create(){
    let candidate=null;
    const dismissed=new Set(),referenced=new Set();
    const remember=(set,key)=>{set.add(key);if(set.size>64)set.delete(set.values().next().value);};
    function current(draft={}){
      if(!candidate||referenced.has(candidate.key))return null;
      if([draft.url,draft.text].some(value=>parse(value)?.key===candidate.key))return null;
      return {...candidate};
    }
    return {
      offer(value){
        const next=parse(value);
        if(!next){const changed=!!candidate;candidate=null;return changed;}
        if(dismissed.has(next.key)){const changed=!!candidate;candidate=null;return changed;}
        if(candidate?.key===next.key)return false;
        candidate=next;return true;
      },
      current,
      dismiss(){if(candidate)remember(dismissed,candidate.key);candidate=null;},
      release(value){const key=parse(value)?.key;if(key)referenced.delete(key);},
      reference(draft){
        if(!candidate||!draft||!current(draft))return false;
        draft.url=candidate.url;
        remember(referenced,candidate.key);
        return true;
      },
    };
  }
  return {parse,create};
});

// Build embeds all runtime hashes. Only policy.core is required at install.
const assets = {"data/archives.json":"7a3b21c56e8446d037e420982420c3d47d479f5dfee5607e01abfb33034b2fea","data/article-media-v1.json":"6036f1e1bfd4526e66752b5b779f35f3e5d271dc2c2d5bdf66feae6e24c78142","data/background.json":"999a4231e086471c094ac02670f01fc4e645e53558302674bd1a9c1e1ca68082","data/books-v2/2026-12-27.json":"2a73bc1e3679399b1d64c9ec4972b3efde5dd59cc7c4bdd6cbd56f3834407d9d","data/books-v2/2026-12-28.json":"7627a86a1c51cfb906a165135b0d6b6a1e90e69ef815112434aae84fb36e20fd","data/books-v2/2026-12-29.json":"0b8cae6510acd0ace25bad04266b8c8730db42c3a1d9e6637244ce7b085f1a65","data/books-v2/2026-12-31.json":"2f274e0e8908d406c4c1b92ea37227419db06279c698e5b4860b052635720fb2","data/books-v2/index.json":"f93116633a706fac460855b8ac0ba8d086ea411d7094b1eaeb8148e8600fce34","data/books.json":"06200267a019bd020bf94660fcd4477244d418664aaf71cba1b1f8ff171444b9","data/current.json":"f0cbb35cde8054cf80c685cbe3abb26ccc6c094972fbb1d7309968af6ea928aa","data/deep-v1/2026-12-28.json":"dd1d2612ad394a2390b46d5208945026c0e03b8205e4f64b2079f24041dd9819","data/deep-v1/2026-12-29.json":"fc19f3b586387059a616f90aad865600583bdc4cbb9aa6456dc442ecf57791ed","data/deep-v1/2026-12-31.json":"984e4b357f27650c075a84c66b40818ce27b5d5994ddf4e74d046e992c458803","data/deep-v1/index.json":"129028da27af8cd3b9e5cc46a604f8782017efad98f65126d482a4b8255b3576","data/issues/2026-12-26.json":"76d9e1607f8b9644a27b045493caff2c583f89ae1f1b431845401d153833df76","data/issues/2026-12-27.json":"5be0dd79aaa037e988d5ae1ee043a1614c9de55c0f277a666c4d20a02fdc1c08","data/issues/2026-12-28.json":"874b5b10798b124beeb832662164c7a08e982e8ec93b0023678a87646bb8d651","data/issues/2026-12-29.json":"4cac005aa778406b0f27cf79d8ff5ba748c0cdc78264e621f9bdd0836d6aa8de","data/issues/2026-12-31.json":"f0cbb35cde8054cf80c685cbe3abb26ccc6c094972fbb1d7309968af6ea928aa","data/manifest.json":"298f04ca1f26cfb99e52730a7a8224a651eb5ca20f22903fa88863efbee4ae0a","data/media-map.json":"a86db44289c34ad8ee2145876791b7e63ef1f23f5359e271212e5eb6eb6e0603","icon.svg":"5fa5b6c037d400d9507d0209a7b28fac466101d1883346b6b3b2fc93053be7fd","index.html":"c5141c5a72b163acc445132d5698eb6fbaa6ee454a6579a18459c7462045fee3","index/archives.json":"7a3b21c56e8446d037e420982420c3d47d479f5dfee5607e01abfb33034b2fea","local-export.mjs":"b4c76462f1c5b72cd4349cc6772a15409905fcfe9c48bc966bcd491ca43df430","manifest.webmanifest":"efc773d0c39c690299480f3f3a9a2b4a7c4b0ba095b4b078c4fd682a935b11a1","media/48d351aad7f9c4bce196c75efad7d15d12d806439b19b00d89885082045e5ea2.webp":"48d351aad7f9c4bce196c75efad7d15d12d806439b19b00d89885082045e5ea2","media/4d988df3c1b98b7710b471d422488547e277364ba17167208263e7aa198120b7.webp":"4d988df3c1b98b7710b471d422488547e277364ba17167208263e7aa198120b7","media/59b5d3e1dd2a2a39cda9d15b1a8e8e5ab7cfac820c88f6ae9630c7d1c8d11f8d.webp":"59b5d3e1dd2a2a39cda9d15b1a8e8e5ab7cfac820c88f6ae9630c7d1c8d11f8d","media/bdfcfc692defd1eb05e2e3780bfaa9c9a4c967bbcdb6b6d9799864a0085f15a7.webp":"bdfcfc692defd1eb05e2e3780bfaa9c9a4c967bbcdb6b6d9799864a0085f15a7","media/c632d06d7c80b4d6d662b137c778dab0c59b22417493fecc77a996d21379c247.webp":"c632d06d7c80b4d6d662b137c778dab0c59b22417493fecc77a996d21379c247","media/ce802221dfb23906dd6550250e416317e0ba58f08ebab0ec1775d4787202915e.webp":"ce802221dfb23906dd6550250e416317e0ba58f08ebab0ec1775d4787202915e","media/cfb81e06922e283d107d8d3e643d75c5d8f939fb99beba6f23c518037ff3b375.jpg":"cfb81e06922e283d107d8d3e643d75c5d8f939fb99beba6f23c518037ff3b375","media/e4da1b0a6ae4ea7e4954d5e32e6687e511984e342de4b8e5233b04b47bebf04f.webp":"e4da1b0a6ae4ea7e4954d5e32e6687e511984e342de4b8e5233b04b47bebf04f","reader.mjs":"5c35b8470f9d07769b5840c917fc1b12b6137718e918a7c6246e63f2ba36f629","reading-core.mjs":"017056f4c8d72813292f6614b10c4f5fa4463ba2ef45c7612b6de19e2fe892d5","styles.css":"059bc14300c277e6c4dac6f82c17734b7e188eff45588ac290ec2211496cbb78","wm-register.js":"96a8c037fd8b678df6144782935880a4e2f3b6493ea0e440d5ab42f63fdca291"};
const policy = {"version":"1.2.5","dates":{"news":"2026-12-31","deep":"2026-12-31","books":"2026-12-31"},"status":"published","core":["data/archives.json","data/article-media-v1.json","data/books-v2/2026-12-31.json","data/books-v2/index.json","data/books.json","data/current.json","data/deep-v1/2026-12-31.json","data/deep-v1/index.json","data/issues/2026-12-31.json","data/manifest.json","data/media-map.json","icon.svg","index.html","index/archives.json","local-export.mjs","manifest.webmanifest","media/48d351aad7f9c4bce196c75efad7d15d12d806439b19b00d89885082045e5ea2.webp","media/4d988df3c1b98b7710b471d422488547e277364ba17167208263e7aa198120b7.webp","media/59b5d3e1dd2a2a39cda9d15b1a8e8e5ab7cfac820c88f6ae9630c7d1c8d11f8d.webp","media/bdfcfc692defd1eb05e2e3780bfaa9c9a4c967bbcdb6b6d9799864a0085f15a7.webp","media/c632d06d7c80b4d6d662b137c778dab0c59b22417493fecc77a996d21379c247.webp","media/ce802221dfb23906dd6550250e416317e0ba58f08ebab0ec1775d4787202915e.webp","media/e4da1b0a6ae4ea7e4954d5e32e6687e511984e342de4b8e5233b04b47bebf04f.webp","reader.mjs","reading-core.mjs","styles.css","wm-register.js"],"bytes":974327,"history":{"data/background.json":["background",8282],"data/books-v2/2026-12-27.json":["2026-12-27",3768],"data/books-v2/2026-12-28.json":["2026-12-28",11720],"data/books-v2/2026-12-29.json":["2026-12-29",10068],"data/deep-v1/2026-12-28.json":["2026-12-28",17002],"data/deep-v1/2026-12-29.json":["2026-12-29",18532],"data/issues/2026-12-26.json":["2026-12-26",35282],"data/issues/2026-12-27.json":["2026-12-27",13921],"data/issues/2026-12-28.json":["2026-12-28",30672],"data/issues/2026-12-29.json":["2026-12-29",36401],"media/cfb81e06922e283d107d8d3e643d75c5d8f939fb99beba6f23c518037ff3b375.jpg":["2026-12-26",119335]}};
const scope = self.registration.scope;
const prefix = 'wm-pwa:' + encodeURIComponent(scope) + ':';
const name = prefix + '6360cfda93d81b9ae55616f6d5421e6911ee75994a33ec477dd8f302c91e9d00';
const releaseId=name.slice(prefix.length);
const historyName=name+':history';
const root=new URL(scope);
const absolute=path=>new URL(path,scope).href;
const paths=new Map(Object.keys(assets).map(path=>[absolute(path),path]));
const historyInfo=new Map(Object.entries(policy.history||{}).map(([key,value])=>[absolute(key),value]));
const core=(policy.core||[]).map(absolute);

async function verify(url,response) {
  if(!response?.ok || response.redirected) throw Error('asset unavailable');
  const bytes=await response.clone().arrayBuffer();
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  const hex=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  if(hex!==assets[paths.get(url)]) throw Error('asset version mismatch');
  return response;
}
async function load(url) {
  return verify(url,await fetch(url,{cache:'no-store',redirect:'error'}));
}
async function checkCore() {
  const cache=await caches.open(name);
  for(const url of core) await verify(url,await cache.match(url));
}

self.addEventListener('install',event=>event.waitUntil((async()=>{
  if(!core.length) throw Error('build required');
  const cache=await caches.open(name);
  try {
    for(let i=0;i<core.length;i+=4) {
      const urls=core.slice(i,i+4);
      const responses=await Promise.all(urls.map(load));
      for(const [j,url] of urls.entries()) await cache.put(url,responses[j]);
    }
    await checkCore();
  } catch(error) {
    await caches.delete(name);
    throw error;
  }
})()));

self.addEventListener('activate',event=>event.waitUntil((async()=>{
  await checkCore();
  const keys=await caches.keys();
  await Promise.all(keys.filter(k=>k.startsWith(prefix) && k!==name && k!==historyName)
    .map(k=>caches.delete(k)));
  await self.clients.claim();
})()));

// Only a persisted, user-requested handoff with one scoped page may take over.
// All other updates follow normal waiting-worker lifecycle.
self.addEventListener('message',event=>{
  const port=event.ports[0];
  if(!port) return;
  const message=event.data;
  if(message?.type==='WM_STATUS') {
    port.postMessage({version:policy.version,releaseId,dates:policy.dates,status:policy.status});
  } else if(message?.type==='WM_APPLY' && message.releaseId===releaseId) {
    event.waitUntil((async()=>{
      try {
        await checkCore();
        const pages=(await self.clients.matchAll({includeUncontrolled:true,type:'window'}))
          .filter(c=>c.url.startsWith(scope));
        if(pages.length!==1 || pages[0].id!==event.source?.id) throw Error('other clients');
        await self.skipWaiting();
        port.postMessage({ok:true});
      } catch(error) { port.postMessage({ok:false,reason:error.message}); }
    })());
  }
});

// Serialize only CacheStorage operations. Network misses may proceed in parallel.
// Recover membership from cache.keys after a restart or interrupted metadata write.
const orderKey=absolute('.wm-history-order');
let queue=Promise.resolve();
function serialized(work) {
  const result=queue.then(work);
  queue=result.catch(()=>{});
  return result;
}
async function remember(cache,url,response) {
  const [group,size]=historyInfo.get(url);
  const groups=new Map();
  let bytes=0;
  for(const key of await cache.keys()) {
    const info=historyInfo.get(key.url);
    if(!info || key.url===url) continue;
    if(!groups.has(info[0])) groups.set(info[0],[]);
    groups.get(info[0]).push(key.url);
    bytes+=info[1];
  }
  let saved=[];
  try { saved=await (await cache.match(orderKey)).json(); } catch {}
  const order=new Set(Array.isArray(saved)?saved.filter(k=>groups.has(k)):[]);
  for(const k of groups.keys()) order.add(k);
  order.delete(group);
  order.add(group);
  if(response) {
    bytes+=size;
    while(order.size>45 || bytes+JSON.stringify([...order]).length>24*1024*1024) {
      const oldest=order.values().next().value;
      if(oldest===group) return;
      for(const key of groups.get(oldest)) {
        if(!await cache.delete(key)) throw Error('history eviction failed');
        bytes-=historyInfo.get(key)[1];
      }
      order.delete(oldest);
    }
    await cache.put(url,response);
  }
  await cache.put(orderKey,new Response(JSON.stringify([...order])));
}

async function serve(url) {
  const historical=historyInfo.has(url);
  const cache=await caches.open(historical?historyName:name).catch(()=>null);
  async function cached() {
    const hit=await cache.match(url);
    if(!hit) return;
    try { await verify(url,hit); }
    catch { await cache.delete(url); return; }
    if(historical) await remember(cache,url,null).catch(()=>{});
    return hit;
  }
  if(cache) {
    const hit=await (historical?serialized(cached):cached()).catch(()=>null);
    if(hit) return hit;
  }
  const response=await load(url);
  // Storage failure must not invalidate the verified network response.
  if(cache) {
    const copy=response.clone();
    await (historical?serialized(()=>remember(cache,url,copy)):cache.put(url,copy)).catch(()=>{});
  }
  return response;
}
self.addEventListener('fetch',event=>{
  const req=event.request;
  if(req.method!=='GET') return;
  const u=new URL(req.url);
  if(u.origin!==root.origin || !u.pathname.startsWith(root.pathname)) return;
  u.search=''; u.hash='';
  const url=u.href===scope?absolute('index.html'):u.href;
  if(paths.has(url)) event.respondWith(serve(url));
  else if(/^(data|media|index)\//.test(url.slice(scope.length)))
    event.respondWith(Promise.resolve(new Response('',{status:404})));
});

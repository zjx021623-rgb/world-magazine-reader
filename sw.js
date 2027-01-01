// Build embeds all runtime hashes. Only policy.core is required at install.
const assets = {"data/archives.json":"232ccca10e97b215dcb0b7b0f7b8143b82a5a0c1b1113352531267250bf1d7ff","data/article-media-v1.json":"58a56d4bb7d26b3538915ac9de12444729181622709bd1c0b1bf418eb33a469b","data/background.json":"999a4231e086471c094ac02670f01fc4e645e53558302674bd1a9c1e1ca68082","data/books-v2/2026-12-27.json":"2a73bc1e3679399b1d64c9ec4972b3efde5dd59cc7c4bdd6cbd56f3834407d9d","data/books-v2/2026-12-28.json":"7627a86a1c51cfb906a165135b0d6b6a1e90e69ef815112434aae84fb36e20fd","data/books-v2/2026-12-29.json":"0b8cae6510acd0ace25bad04266b8c8730db42c3a1d9e6637244ce7b085f1a65","data/books-v2/2026-12-31.json":"2f274e0e8908d406c4c1b92ea37227419db06279c698e5b4860b052635720fb2","data/books-v2/2027-01-01.json":"f19f6d383e42da0852bd7ff3e18cfb7d294f6025cd7575ffe006ed5d9dcfe9c5","data/books-v2/index.json":"850ccbaf0f6080a33f3cabc5deb6ce459d57ad9a6db78e1c489e281a64576d94","data/books.json":"06200267a019bd020bf94660fcd4477244d418664aaf71cba1b1f8ff171444b9","data/current.json":"f71f81f7a4a4242431f19959a3a54de4bd9938cf4f7389b2dfe34f43c32894e6","data/deep-v1/2026-12-28.json":"dd1d2612ad394a2390b46d5208945026c0e03b8205e4f64b2079f24041dd9819","data/deep-v1/2026-12-29.json":"fc19f3b586387059a616f90aad865600583bdc4cbb9aa6456dc442ecf57791ed","data/deep-v1/2026-12-31.json":"984e4b357f27650c075a84c66b40818ce27b5d5994ddf4e74d046e992c458803","data/deep-v1/2027-01-01.json":"2b4d9afb60a200470f84d2da042b7c854b34a7d594e4d082750e90bd70f9aacd","data/deep-v1/index.json":"39a42c78c2bfffe18039097e166f58429504808733f743dd7cc45dcdcce5f727","data/issues/2026-12-26.json":"76d9e1607f8b9644a27b045493caff2c583f89ae1f1b431845401d153833df76","data/issues/2026-12-27.json":"5be0dd79aaa037e988d5ae1ee043a1614c9de55c0f277a666c4d20a02fdc1c08","data/issues/2026-12-28.json":"874b5b10798b124beeb832662164c7a08e982e8ec93b0023678a87646bb8d651","data/issues/2026-12-29.json":"4cac005aa778406b0f27cf79d8ff5ba748c0cdc78264e621f9bdd0836d6aa8de","data/issues/2026-12-31.json":"f0cbb35cde8054cf80c685cbe3abb26ccc6c094972fbb1d7309968af6ea928aa","data/issues/2027-01-01.json":"f71f81f7a4a4242431f19959a3a54de4bd9938cf4f7389b2dfe34f43c32894e6","data/manifest.json":"861bf72e2e6a66a570b32a1d0dc69b08263e3039907d4af01480df56e2e6ab3d","data/media-map.json":"a86db44289c34ad8ee2145876791b7e63ef1f23f5359e271212e5eb6eb6e0603","icon.svg":"5fa5b6c037d400d9507d0209a7b28fac466101d1883346b6b3b2fc93053be7fd","index.html":"c5141c5a72b163acc445132d5698eb6fbaa6ee454a6579a18459c7462045fee3","index/archives.json":"232ccca10e97b215dcb0b7b0f7b8143b82a5a0c1b1113352531267250bf1d7ff","local-export.mjs":"b4c76462f1c5b72cd4349cc6772a15409905fcfe9c48bc966bcd491ca43df430","manifest.webmanifest":"efc773d0c39c690299480f3f3a9a2b4a7c4b0ba095b4b078c4fd682a935b11a1","media/43f52a87b92f29de4d9b61aab75e3b19e8e4f312416be0293a96fbc401774e84.webp":"43f52a87b92f29de4d9b61aab75e3b19e8e4f312416be0293a96fbc401774e84","media/48d351aad7f9c4bce196c75efad7d15d12d806439b19b00d89885082045e5ea2.webp":"48d351aad7f9c4bce196c75efad7d15d12d806439b19b00d89885082045e5ea2","media/4d988df3c1b98b7710b471d422488547e277364ba17167208263e7aa198120b7.webp":"4d988df3c1b98b7710b471d422488547e277364ba17167208263e7aa198120b7","media/59b5d3e1dd2a2a39cda9d15b1a8e8e5ab7cfac820c88f6ae9630c7d1c8d11f8d.webp":"59b5d3e1dd2a2a39cda9d15b1a8e8e5ab7cfac820c88f6ae9630c7d1c8d11f8d","media/5f302c98bba9fcd352abacd7a0ad25ab61b54cfba86c1ff3366d8e8ed6e057e2.webp":"5f302c98bba9fcd352abacd7a0ad25ab61b54cfba86c1ff3366d8e8ed6e057e2","media/6b6ec8be01b7bcf5757ca2d271e369bb09633b23716254f1cd438b1289f8b6cc.webp":"6b6ec8be01b7bcf5757ca2d271e369bb09633b23716254f1cd438b1289f8b6cc","media/7922fdfb235a3632a90818ed6c9bae284fa04c32cb55a16e67d55ac6185ded7c.webp":"7922fdfb235a3632a90818ed6c9bae284fa04c32cb55a16e67d55ac6185ded7c","media/a885edbd5f22f8161afced30489a7c2583e54c92fe95639fc841f555e6f3475c.webp":"a885edbd5f22f8161afced30489a7c2583e54c92fe95639fc841f555e6f3475c","media/ab1634ba926f66f44c8ea79374dfb6f329d8a68b91e85d3e5086263e50a74181.webp":"ab1634ba926f66f44c8ea79374dfb6f329d8a68b91e85d3e5086263e50a74181","media/bdfcfc692defd1eb05e2e3780bfaa9c9a4c967bbcdb6b6d9799864a0085f15a7.webp":"bdfcfc692defd1eb05e2e3780bfaa9c9a4c967bbcdb6b6d9799864a0085f15a7","media/c632d06d7c80b4d6d662b137c778dab0c59b22417493fecc77a996d21379c247.webp":"c632d06d7c80b4d6d662b137c778dab0c59b22417493fecc77a996d21379c247","media/ce802221dfb23906dd6550250e416317e0ba58f08ebab0ec1775d4787202915e.webp":"ce802221dfb23906dd6550250e416317e0ba58f08ebab0ec1775d4787202915e","media/cfb81e06922e283d107d8d3e643d75c5d8f939fb99beba6f23c518037ff3b375.jpg":"cfb81e06922e283d107d8d3e643d75c5d8f939fb99beba6f23c518037ff3b375","media/e4da1b0a6ae4ea7e4954d5e32e6687e511984e342de4b8e5233b04b47bebf04f.webp":"e4da1b0a6ae4ea7e4954d5e32e6687e511984e342de4b8e5233b04b47bebf04f","media/fc2e6d1f9ca54e8b225d80b69b03c9c3be657c1aafc962b18e8725a817112925.webp":"fc2e6d1f9ca54e8b225d80b69b03c9c3be657c1aafc962b18e8725a817112925","reader.mjs":"5c35b8470f9d07769b5840c917fc1b12b6137718e918a7c6246e63f2ba36f629","reading-core.mjs":"017056f4c8d72813292f6614b10c4f5fa4463ba2ef45c7612b6de19e2fe892d5","styles.css":"059bc14300c277e6c4dac6f82c17734b7e188eff45588ac290ec2211496cbb78","wm-register.js":"96a8c037fd8b678df6144782935880a4e2f3b6493ea0e440d5ab42f63fdca291"};
const policy = {"version":"1.2.5","dates":{"news":"2027-01-01","deep":"2027-01-01","books":"2027-01-01"},"status":"published","core":["data/archives.json","data/article-media-v1.json","data/books-v2/2027-01-01.json","data/books-v2/index.json","data/books.json","data/current.json","data/deep-v1/2027-01-01.json","data/deep-v1/index.json","data/issues/2027-01-01.json","data/manifest.json","data/media-map.json","icon.svg","index.html","index/archives.json","local-export.mjs","manifest.webmanifest","media/43f52a87b92f29de4d9b61aab75e3b19e8e4f312416be0293a96fbc401774e84.webp","media/5f302c98bba9fcd352abacd7a0ad25ab61b54cfba86c1ff3366d8e8ed6e057e2.webp","media/6b6ec8be01b7bcf5757ca2d271e369bb09633b23716254f1cd438b1289f8b6cc.webp","media/7922fdfb235a3632a90818ed6c9bae284fa04c32cb55a16e67d55ac6185ded7c.webp","media/a885edbd5f22f8161afced30489a7c2583e54c92fe95639fc841f555e6f3475c.webp","media/ab1634ba926f66f44c8ea79374dfb6f329d8a68b91e85d3e5086263e50a74181.webp","media/fc2e6d1f9ca54e8b225d80b69b03c9c3be657c1aafc962b18e8725a817112925.webp","reader.mjs","reading-core.mjs","styles.css","wm-register.js"],"bytes":975248,"history":{"data/background.json":["background",8282],"data/books-v2/2026-12-27.json":["2026-12-27",3768],"data/books-v2/2026-12-28.json":["2026-12-28",11720],"data/books-v2/2026-12-29.json":["2026-12-29",10068],"data/books-v2/2026-12-31.json":["2026-12-31",8911],"data/deep-v1/2026-12-28.json":["2026-12-28",17002],"data/deep-v1/2026-12-29.json":["2026-12-29",18532],"data/deep-v1/2026-12-31.json":["2026-12-31",11036],"data/issues/2026-12-26.json":["2026-12-26",35282],"data/issues/2026-12-27.json":["2026-12-27",13921],"data/issues/2026-12-28.json":["2026-12-28",30672],"data/issues/2026-12-29.json":["2026-12-29",36401],"data/issues/2026-12-31.json":["2026-12-31",29913],"media/48d351aad7f9c4bce196c75efad7d15d12d806439b19b00d89885082045e5ea2.webp":["2026-12-31",80232],"media/4d988df3c1b98b7710b471d422488547e277364ba17167208263e7aa198120b7.webp":["2026-12-31",33876],"media/59b5d3e1dd2a2a39cda9d15b1a8e8e5ab7cfac820c88f6ae9630c7d1c8d11f8d.webp":["2026-12-31",47300],"media/bdfcfc692defd1eb05e2e3780bfaa9c9a4c967bbcdb6b6d9799864a0085f15a7.webp":["2026-12-31",112316],"media/c632d06d7c80b4d6d662b137c778dab0c59b22417493fecc77a996d21379c247.webp":["2026-12-31",22048],"media/ce802221dfb23906dd6550250e416317e0ba58f08ebab0ec1775d4787202915e.webp":["2026-12-31",25288],"media/cfb81e06922e283d107d8d3e643d75c5d8f939fb99beba6f23c518037ff3b375.jpg":["2026-12-26",119335],"media/e4da1b0a6ae4ea7e4954d5e32e6687e511984e342de4b8e5233b04b47bebf04f.webp":["2026-12-31",61526]}};
const scope = self.registration.scope;
const prefix = 'wm-pwa:' + encodeURIComponent(scope) + ':';
const name = prefix + '9139c6e774d3a16bd5dcb74843d399b89866253e9d4e1e81e307b82357bfad2f';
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

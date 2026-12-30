// Build embeds all runtime hashes. Only policy.core is required at install.
const assets = {"data/archives.json":"2c09e3c7249885e354ed75ad83dca59601da7ad374e3d4d0307a5e9c150b6e5b","data/background.json":"999a4231e086471c094ac02670f01fc4e645e53558302674bd1a9c1e1ca68082","data/books-v2/2026-12-27.json":"2a73bc1e3679399b1d64c9ec4972b3efde5dd59cc7c4bdd6cbd56f3834407d9d","data/books-v2/2026-12-28.json":"7627a86a1c51cfb906a165135b0d6b6a1e90e69ef815112434aae84fb36e20fd","data/books-v2/2026-12-29.json":"0b8cae6510acd0ace25bad04266b8c8730db42c3a1d9e6637244ce7b085f1a65","data/books-v2/index.json":"306773057b20053e2274014ecb152b5325aac72a851a5993d45d54658ffe2615","data/books.json":"06200267a019bd020bf94660fcd4477244d418664aaf71cba1b1f8ff171444b9","data/current.json":"4cac005aa778406b0f27cf79d8ff5ba748c0cdc78264e621f9bdd0836d6aa8de","data/deep-v1/2026-12-28.json":"dd1d2612ad394a2390b46d5208945026c0e03b8205e4f64b2079f24041dd9819","data/deep-v1/2026-12-29.json":"fc19f3b586387059a616f90aad865600583bdc4cbb9aa6456dc442ecf57791ed","data/deep-v1/index.json":"d09b386dcf60d3e19900479bf8e09b1c387373adb66117b8b8273c04b5f44b69","data/issues/2026-12-26.json":"76d9e1607f8b9644a27b045493caff2c583f89ae1f1b431845401d153833df76","data/issues/2026-12-27.json":"5be0dd79aaa037e988d5ae1ee043a1614c9de55c0f277a666c4d20a02fdc1c08","data/issues/2026-12-28.json":"874b5b10798b124beeb832662164c7a08e982e8ec93b0023678a87646bb8d651","data/issues/2026-12-29.json":"4cac005aa778406b0f27cf79d8ff5ba748c0cdc78264e621f9bdd0836d6aa8de","data/manifest.json":"7255aa06273c1235a1ba1905fd79a1ccc3dea2d7e8caeb2d0140d6c167efaed9","data/media-map.json":"a86db44289c34ad8ee2145876791b7e63ef1f23f5359e271212e5eb6eb6e0603","icon.svg":"5fa5b6c037d400d9507d0209a7b28fac466101d1883346b6b3b2fc93053be7fd","index.html":"7dee820d430637afd2309be4291addb0d7d82806d64739f681ac2d06e9695bfc","index/archives.json":"2c09e3c7249885e354ed75ad83dca59601da7ad374e3d4d0307a5e9c150b6e5b","local-export.mjs":"b4c76462f1c5b72cd4349cc6772a15409905fcfe9c48bc966bcd491ca43df430","manifest.webmanifest":"efc773d0c39c690299480f3f3a9a2b4a7c4b0ba095b4b078c4fd682a935b11a1","media/cfb81e06922e283d107d8d3e643d75c5d8f939fb99beba6f23c518037ff3b375.jpg":"cfb81e06922e283d107d8d3e643d75c5d8f939fb99beba6f23c518037ff3b375","reader.mjs":"9e5659c4d6f5e35b3cf0c645ed35e0c5d829997fc7fcde1e3c2a5129b1a806ac","reading-core.mjs":"017056f4c8d72813292f6614b10c4f5fa4463ba2ef45c7612b6de19e2fe892d5","styles.css":"92dab9fee110a7a5e4d4d085b8946b19fd97ae8774e2bc79f3615e1c3fb25dbd","wm-register.js":"bfb4e71b30cb7831b9f4409d7d7990e718b9b7760cdbd6fc6d2a701c0dde34b7"};
const policy = {"version":"1.2.0","dates":{"news":"2026-12-29","deep":"2026-12-29","books":"2026-12-29"},"status":"published","core":["data/archives.json","data/books-v2/2026-12-29.json","data/books-v2/index.json","data/books.json","data/current.json","data/deep-v1/2026-12-29.json","data/deep-v1/index.json","data/issues/2026-12-29.json","data/manifest.json","data/media-map.json","icon.svg","index.html","index/archives.json","local-export.mjs","manifest.webmanifest","reader.mjs","reading-core.mjs","styles.css","wm-register.js"],"bytes":592868,"history":{"data/background.json":["background",8282],"data/books-v2/2026-12-27.json":["2026-12-27",3768],"data/books-v2/2026-12-28.json":["2026-12-28",11720],"data/deep-v1/2026-12-28.json":["2026-12-28",17002],"data/issues/2026-12-26.json":["2026-12-26",35282],"data/issues/2026-12-27.json":["2026-12-27",13921],"data/issues/2026-12-28.json":["2026-12-28",30672],"media/cfb81e06922e283d107d8d3e643d75c5d8f939fb99beba6f23c518037ff3b375.jpg":["2026-12-26",119335]}};
const scope = self.registration.scope;
const prefix = 'wm-pwa:' + encodeURIComponent(scope) + ':';
const name = prefix + '35c9aab54e31595d7171d8a6e50221938533328b23b5abd2c2a3c7e4b1395717';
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

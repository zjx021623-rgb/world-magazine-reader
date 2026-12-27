// Build replaces these tokens with the exact shell and data digests.
const assets = {"data/archives.json":"905ea262d96543114167fd95abd369739944868a5c5e3d30d4f4454dd82760fb","data/background.json":"999a4231e086471c094ac02670f01fc4e645e53558302674bd1a9c1e1ca68082","data/current.json":"5be0dd79aaa037e988d5ae1ee043a1614c9de55c0f277a666c4d20a02fdc1c08","data/issues/2026-12-26.json":"76d9e1607f8b9644a27b045493caff2c583f89ae1f1b431845401d153833df76","data/issues/2026-12-27.json":"5be0dd79aaa037e988d5ae1ee043a1614c9de55c0f277a666c4d20a02fdc1c08","data/manifest.json":"c66e10e99b27ca53802c97af77158fb4613885f67c21ca9f25c7b5083bc0cdb2","data/media-map.json":"a86db44289c34ad8ee2145876791b7e63ef1f23f5359e271212e5eb6eb6e0603","icon.svg":"5fa5b6c037d400d9507d0209a7b28fac466101d1883346b6b3b2fc93053be7fd","index.html":"8982d810ba99da0a170c313fe1442ef4adc8c8ab6e04220241dc3389d329fe9b","index/archives.json":"905ea262d96543114167fd95abd369739944868a5c5e3d30d4f4454dd82760fb","manifest.webmanifest":"efc773d0c39c690299480f3f3a9a2b4a7c4b0ba095b4b078c4fd682a935b11a1","media/cfb81e06922e283d107d8d3e643d75c5d8f939fb99beba6f23c518037ff3b375.jpg":"cfb81e06922e283d107d8d3e643d75c5d8f939fb99beba6f23c518037ff3b375","reader.mjs":"b1ca30d52b91a8503ca7532984bb2dd84016e88ce97e69a919e4f0d5499030d2","styles.css":"3fad5a125135ec33394d3ddf53f92cd7ce089c25cb1177c2189fd17f241e4dc1","wm-register.js":"43b5995ed250613fc6cce1f2639fbcd7ea0bb49107867117a6cfbf79330fe761"};
const scope = self.registration.scope;
const prefix = 'wm-pwa:' + encodeURIComponent(scope) + ':';
const name = prefix + '014ca29760f77a88517434c29e12ca1f64a86bc5ca21b22afe9eb588325d8d34';
const root = new URL(scope);
const urls = new Map(Object.entries(assets).map(([path,hash])=>[new URL(path,scope).href,hash]));

async function load(url) {
  const response = await fetch(url,{cache:'no-store',redirect:'error'});
  if (!response.ok) throw Error('asset unavailable');
  const digest = await crypto.subtle.digest('SHA-256',await response.clone().arrayBuffer());
  const hex = Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
  if (hex !== urls.get(url)) throw Error('asset version mismatch');
  return response;
}
self.addEventListener('install',event=>event.waitUntil((async()=>{
  if (!urls.size) throw Error('build required');
  const cache = await caches.open(name);
  // Do not activate a partial release. Existing controlled clients finish on their version.
  const responses = await Promise.all([...urls.keys()].map(async url=>[url,await load(url)]));
  await Promise.all(responses.map(([url,res])=>cache.put(url,res)));
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  const keys = await caches.keys();
  await Promise.all(keys.filter(k=>k.startsWith(prefix)&&k!==name).map(k=>caches.delete(k)));
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const req=event.request;
  if(req.method!=='GET') return;
  const u=new URL(req.url);
  if(u.origin!==root.origin || !u.pathname.startsWith(root.pathname)) return;
  u.search=''; u.hash='';
  const url=u.href===scope ? new URL('index.html',scope).href : u.href;
  if(!urls.has(url)) return;
  event.respondWith((async()=>{
    const cache=await caches.open(name);
    const hit=await cache.match(url);
    if(hit) return hit;
    const res=await load(url);
    await cache.put(url,res.clone());
    return res;
  })());
});

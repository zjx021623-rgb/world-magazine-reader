// Build replaces these tokens with the exact shell and data digests.
const assets = {"data/archives.json":"e77ef5d5a10da9b17bc2ed7667107d40b7110b217498c76a9ae60158e12f67e4","data/current.json":"6cf3af923a7ad67e86aa455519567b599a437fd31e1988704fa01f2a00800997","data/issues/2026-12-26.json":"6cf3af923a7ad67e86aa455519567b599a437fd31e1988704fa01f2a00800997","data/manifest.json":"7d84eec1d0699e771bf9dd055b29b4bc1d0b8a7a658ba9927be64ef23b4363f1","data/media-map.json":"a86db44289c34ad8ee2145876791b7e63ef1f23f5359e271212e5eb6eb6e0603","icon.svg":"5fa5b6c037d400d9507d0209a7b28fac466101d1883346b6b3b2fc93053be7fd","index/archives.json":"e77ef5d5a10da9b17bc2ed7667107d40b7110b217498c76a9ae60158e12f67e4","index.html":"8982d810ba99da0a170c313fe1442ef4adc8c8ab6e04220241dc3389d329fe9b","manifest.webmanifest":"efc773d0c39c690299480f3f3a9a2b4a7c4b0ba095b4b078c4fd682a935b11a1","media/cfb81e06922e283d107d8d3e643d75c5d8f939fb99beba6f23c518037ff3b375.jpg":"cfb81e06922e283d107d8d3e643d75c5d8f939fb99beba6f23c518037ff3b375","reader.mjs":"1bd550fc6731597768c4742eb1b863075768252076f9aff955f0178aadd7dca7","styles.css":"019c052f02e1afc610d228223efdc750f9e395d4af639dd4cd796adbcecf2697","wm-register.js":"43b5995ed250613fc6cce1f2639fbcd7ea0bb49107867117a6cfbf79330fe761"};
const scope = self.registration.scope;
const prefix = 'wm-pwa:' + encodeURIComponent(scope) + ':';
const name = prefix + '2bbcc0a27b99f72cedd6770e6ac254ee28fda4990b9be3ebd204c5658302d1b0';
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

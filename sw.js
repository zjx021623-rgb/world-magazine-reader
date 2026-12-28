// Build replaces these tokens with the exact shell and data digests.
const assets = {"data/archives.json":"2069fe6bdb1c7cf68932de913a13ccd86ca266805d29884244f4508066926cb2","data/background.json":"999a4231e086471c094ac02670f01fc4e645e53558302674bd1a9c1e1ca68082","data/books-v2/2026-12-27.json":"2a73bc1e3679399b1d64c9ec4972b3efde5dd59cc7c4bdd6cbd56f3834407d9d","data/books-v2/2026-12-28.json":"7627a86a1c51cfb906a165135b0d6b6a1e90e69ef815112434aae84fb36e20fd","data/books-v2/index.json":"7b35e355ea8b2301978a65640dffeb938ff1540f41d5abff5ed4fadfab1373dc","data/books.json":"06200267a019bd020bf94660fcd4477244d418664aaf71cba1b1f8ff171444b9","data/current.json":"874b5b10798b124beeb832662164c7a08e982e8ec93b0023678a87646bb8d651","data/deep-v1/2026-12-28.json":"dd1d2612ad394a2390b46d5208945026c0e03b8205e4f64b2079f24041dd9819","data/deep-v1/index.json":"2b19ea5d3ff3acb6ef96657c412510896d075b1046a71cad022861ef2e8fb471","data/issues/2026-12-26.json":"76d9e1607f8b9644a27b045493caff2c583f89ae1f1b431845401d153833df76","data/issues/2026-12-27.json":"5be0dd79aaa037e988d5ae1ee043a1614c9de55c0f277a666c4d20a02fdc1c08","data/issues/2026-12-28.json":"874b5b10798b124beeb832662164c7a08e982e8ec93b0023678a87646bb8d651","data/manifest.json":"2ab3abce716f9869f519d25104b8408d8a2a4c9a71c77ac32a6d90730b4fb004","data/media-map.json":"a86db44289c34ad8ee2145876791b7e63ef1f23f5359e271212e5eb6eb6e0603","icon.svg":"5fa5b6c037d400d9507d0209a7b28fac466101d1883346b6b3b2fc93053be7fd","index/archives.json":"2069fe6bdb1c7cf68932de913a13ccd86ca266805d29884244f4508066926cb2","index.html":"7dee820d430637afd2309be4291addb0d7d82806d64739f681ac2d06e9695bfc","manifest.webmanifest":"efc773d0c39c690299480f3f3a9a2b4a7c4b0ba095b4b078c4fd682a935b11a1","media/cfb81e06922e283d107d8d3e643d75c5d8f939fb99beba6f23c518037ff3b375.jpg":"cfb81e06922e283d107d8d3e643d75c5d8f939fb99beba6f23c518037ff3b375","reader.mjs":"02721b8b1df48f16e80d13d61d3e362b77887a9d4cb2900f6aa9bf44f2e356f9","reading-core.mjs":"5ea937562db6593320ef80386a4d39f8ed625ea3dea4e6097d532c1b8ec9a7d8","styles.css":"3b9b4ab9778e58012df39c1b1cd40a8c1601e02be452664cdc6348d4d5dbc5b6","wm-register.js":"43b5995ed250613fc6cce1f2639fbcd7ea0bb49107867117a6cfbf79330fe761"};
const scope = self.registration.scope;
const prefix = 'wm-pwa:' + encodeURIComponent(scope) + ':';
const name = prefix + 'de24dccd623788b7ccddd7d3ba37662961f4efaf6fced9968f7e481697a191d2';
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

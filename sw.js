// Build replaces these tokens with the exact shell and data digests.
const assets = {"data/archives.json":"5dfd2c06fb4a0edea7a6b0d4b36ff941a51709fd8411479eb0c14c0c8cca37ae","data/current.json":"251058da731b2d8bdd897f0bbc287a526fd7555d7bc88cca2ff9a2cbed5431d4","data/issues/2026-12-26.json":"251058da731b2d8bdd897f0bbc287a526fd7555d7bc88cca2ff9a2cbed5431d4","data/manifest.json":"b0c55bd98e6188db73bf7d76f4edecd827293a004c436eb8ff145199eaab9b4d","icon.svg":"5fa5b6c037d400d9507d0209a7b28fac466101d1883346b6b3b2fc93053be7fd","index/archives.json":"5dfd2c06fb4a0edea7a6b0d4b36ff941a51709fd8411479eb0c14c0c8cca37ae","index.html":"102a4fa04d5abdeea0d9aff57e8a78eed07900aef1708e1cc3693cbd6b058ccb","manifest.webmanifest":"efc773d0c39c690299480f3f3a9a2b4a7c4b0ba095b4b078c4fd682a935b11a1","reader.mjs":"6fe6d600aa60dc21e1c8cf86323c16ed7e992a866218bfac23f5ab7b77c0d876","styles.css":"ff7f89d9cbe5897042ce16b443084cb0b10b69fbea56103fe5df3bf411b0e822","wm-register.js":"52ea81a075adb7f40547dd20f4ac21ed76aa067c5c3ec0e9f7508ff437bc1640"};
const scope = self.registration.scope;
const prefix = 'wm-pwa:' + encodeURIComponent(scope) + ':';
const name = prefix + '32038024f99c76ff69f11a9064a26c0892b9405645315bdc90d5e80514a2d6ea';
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

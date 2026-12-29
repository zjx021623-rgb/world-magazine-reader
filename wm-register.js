// Delivered as wm-register.js. No storage keys, automatic reloads or UI here.
(()=>{
  const version='1.1.0';
  const sw=window.isSecureContext && navigator.serviceWorker;
  let registration,checking,timer,applying=false;
  function send(worker,message) {
    if(!worker) return Promise.resolve(null);
    return new Promise(resolve=>{
      const {port1,port2}=new MessageChannel();
      const done=value=>{clearTimeout(timeout);port1.close();resolve(value);};
      const timeout=setTimeout(()=>done(null),4000);
      port1.onmessage=e=>done(e.data);
      try { worker.postMessage(message,[port2]); } catch { done(null); }
    });
  }
  async function state() {
    const status={type:'WM_STATUS'};
    const [current,waiting]=await Promise.all([send(sw?.controller,status),send(registration?.waiting,status)]);
    const today=new Date(Date.now()+28800000).toISOString().slice(0,10);
    return {version,today,current,waiting};
  }
  async function announce() {
    const detail=await state();
    window.dispatchEvent(new CustomEvent('wm:update',{detail}));
    return detail;
  }
  function check() {
    if(!checking) checking=(async()=>{
      if(registration) await registration.update().catch(()=>{});
      return announce();
    })().finally(()=>{checking=null;});
    return checking;
  }
  async function apply(releaseId,persist) {
    const target=registration?.waiting;
    if(!target || applying || typeof persist!=='function' || !releaseId) return false;
    applying=true;
    try {
      if((await send(target,{type:'WM_STATUS'}))?.releaseId!==releaseId ||
        await persist()!==true || target!==registration.waiting) return false;
      const result=await send(target,{type:'WM_APPLY',releaseId});
      if(!result?.ok) return false;
      // controllerchange can precede the acknowledgement.
      if(sw.controller!==target) await new Promise(resolve=>{
        const done=()=>{clearTimeout(timeout);sw.removeEventListener('controllerchange',done);resolve();};
        const timeout=setTimeout(done,4000);
        sw.addEventListener('controllerchange',done);
      });
      if(sw.controller!==target) return false;
      location.reload();
      return true;
    } finally { applying=false; }
  }
  window.wmUpdates=Object.freeze({version,state,check,apply});
  function schedule() {
    clearTimeout(timer);
    timer=setTimeout(()=>{schedule();check();},86400000-(Date.now()+28800000)%86400000+100);
  }
  schedule();
  window.addEventListener('pageshow',()=>{schedule();announce();});
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden) {schedule();check();}
  });
  if(!sw) return;
  sw.addEventListener('controllerchange',announce);
  sw.register('./sw.js',{updateViaCache:'none'}).then(reg=>{
    registration=reg;
    function watch() {
      const worker=reg.installing;
      worker?.addEventListener('statechange',()=>{
        if(worker.state==='installed' || worker.state==='redundant') setTimeout(announce,0);
      });
    }
    reg.addEventListener('updatefound',watch);
    watch();
    announce();
  }).catch(error=>console.warn('Offline setup failed',error));
})();

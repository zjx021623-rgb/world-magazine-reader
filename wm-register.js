if('serviceWorker' in navigator && window.isSecureContext){
    navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'})
      .catch(error=>console.warn('Offline setup failed',error));
  }
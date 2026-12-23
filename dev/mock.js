/* Ersatz für die Android-Brücke beim Ausprobieren im Browser (dev/server.py). Wird nicht in die App gepackt. */
'use strict';
(() => {
  const q = new URLSearchParams(location.search), ll = (q.get('gps') || '').split(',').map(Number);
  const M = window.__mock = {gps: ll.length === 2 && isFinite(ll[0]) ? {lat: ll[0], lon: ll[1], ele: 520, speed: +(q.get('spd') || 0), heading: +(q.get('hdg') || 0), acc: 4, age: 300, n: 12, src: 'GPS'} : null,
    rec: [], recording: false, offline: false};
  const key = n => 'offroad-dev-' + n;
  window.OffroadNative = {
    gps: () => M.gps ? JSON.stringify(M.gps) : '',
    sensors: () => JSON.stringify({compass: M.gps ? M.gps.heading : null, decl: 3.1, gx: +(q.get('gx') || 0.6), gy: 9.5, gz: +(q.get('gz') || 2.1), hpa: 951.2}),
    recStart(){ M.recording = true; }, recStop(){ M.recording = false; M.rec = []; }, recActive: () => M.recording,
    recPoints: from => JSON.stringify(M.rec.slice(from)),
    navStart(){}, navUpdate(){}, navStop(){}, speak(t){ console.log('Ansage:', t); }, stopSpeaking(){},
    dataGet: n => localStorage.getItem(key(n)) || '', dataPut(n, t){ localStorage.setItem(key(n), t); return true; }, dataDel(n){ localStorage.removeItem(key(n)); },
    saveFile(n, t){ console.log('Export', n, t.length); }, pickFile(){}, takeImport: () => '', share(t){ console.log('Teilen', t); }, copy(t){ console.log('Kopie', t); },
    cacheInfo(){ setTimeout(() => window.offCacheInfo(184.3 * 1048576, 9412), 50); }, cacheClear(){}, isOffline: () => M.offline, setOffline(v){ M.offline = v; },
    barStyle(){}, insets: () => JSON.stringify({t: +(q.get('top') || 0), l: 0, r: 0, b: 0}), isSecure: () => false, setSecure(){},
    lockAvailable: () => true, lockEnabled: () => false, setLock(){}, wipeAll(){},
    diag: () => JSON.stringify({version: '1.0-dev', sdk: 34, fine: true, gpsOn: true, fixes: 12, provider: 'GPS', tts: 'ok', baro: true, compass: true}), takeIntent: () => ''
  };
})();

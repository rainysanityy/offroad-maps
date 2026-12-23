/* Läuft vor allem anderen: legt fest, was fremder Code (Kartenbibliothek) darf, und entfernt ungenutzte Netzwerkwege. */
(function(){
  'use strict';
  // Die App nutzt nur fetch(); alles andere, womit Daten das Gerät verlassen könnten, wird entfernt.
  for(const k of ['WebSocket', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'EventSource', 'WebTransport', 'XMLHttpRequest']){
    try{ Object.defineProperty(window, k, {value: undefined, configurable: false, writable: false}); }catch(e){}
  }
  try{ Object.defineProperty(Navigator.prototype, 'sendBeacon', {value: () => false}); }catch(e){}
  if(!window.trustedTypes || !trustedTypes.createPolicy) return;
  // HTML-Text wird nirgends ins Dokument geschrieben; die Oberfläche baut ihre Elemente einzeln auf.
  trustedTypes.createPolicy('default', {
    createHTML: s => { if(s === '') return ''; throw new TypeError('HTML-Text abgelehnt'); },
    createScriptURL: u => { if(/^blob:/.test(String(u))) return u; throw new TypeError('Skript-Adresse abgelehnt'); },
    createScript: () => { throw new TypeError('Skript-Text abgelehnt'); }
  });
})();

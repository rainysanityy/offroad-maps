/* Rechnen mit Koordinaten: UTM/MGRS, Entfernung, Peilung, GPX, Sonnenstand. Ohne Netz, ohne Abhängigkeiten. */
'use strict';
const Geo = (() => {
  const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;
  const R = 6371008.8;

  function dist(a, b){   // Meter, a/b = [lon, lat]
    const p1 = rad(a[1]), p2 = rad(b[1]), dp = p2 - p1, dl = rad(b[0] - a[0]);
    const h = Math.sin(dp/2)**2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl/2)**2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function bearing(a, b){
    const p1 = rad(a[1]), p2 = rad(b[1]), dl = rad(b[0] - a[0]);
    return (deg(Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl))) + 360) % 360;
  }
  function dest(a, brg, d){   // Zielpunkt aus Peilung und Entfernung
    const p1 = rad(a[1]), l1 = rad(a[0]), t = rad(brg), dr = d / R;
    const p2 = Math.asin(Math.sin(p1) * Math.cos(dr) + Math.cos(p1) * Math.sin(dr) * Math.cos(t));
    const l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(dr) * Math.cos(p1), Math.cos(dr) - Math.sin(p1) * Math.sin(p2));
    return [((deg(l2) + 540) % 360) - 180, deg(p2)];
  }
  function length(line){ let s = 0; for(let i = 1; i < line.length; i++) s += dist(line[i-1], line[i]); return s; }

  /* ---- UTM (Krüger-Reihen, WGS84) ---- */
  const A = 6378137, F = 1 / 298.257223563, K0 = 0.9996;
  const N = F / (2 - F), AA = A / (1 + N) * (1 + N*N/4 + N**4/64);
  const AL = [N/2 - 2/3*N*N + 5/16*N**3, 13/48*N*N - 3/5*N**3, 61/240*N**3];
  const BE = [N/2 - 2/3*N*N + 37/96*N**3, 1/48*N*N + 1/15*N**3, 17/480*N**3];
  const DE = [2*N - 2/3*N*N - 2*N**3, 7/3*N*N - 8/5*N**3, 56/15*N**3];
  const E2 = 2 * Math.sqrt(N) / (1 + N);

  function zoneOf(lat, lon){
    let z = Math.floor((lon + 180) / 6) + 1;
    if(z > 60) z = 60;
    if(lat >= 56 && lat < 64 && lon >= 3 && lon < 12) z = 32;                      // Norwegen
    if(lat >= 72 && lat < 84){ if(lon >= 0 && lon < 9) z = 31; else if(lon >= 9 && lon < 21) z = 33; else if(lon >= 21 && lon < 33) z = 35; else if(lon >= 33 && lon < 42) z = 37; }
    return z;
  }
  function toUtm(lat, lon, zone){
    zone = zone || zoneOf(lat, lon);
    const p = rad(lat), dl = rad(lon - (zone * 6 - 183));
    const t = Math.sinh(Math.atanh(Math.sin(p)) - E2 * Math.atanh(E2 * Math.sin(p)));
    const xi = Math.atan2(t, Math.cos(dl)), eta = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t*t));
    let e = eta, n = xi;
    for(let j = 1; j <= 3; j++){ e += AL[j-1] * Math.cos(2*j*xi) * Math.sinh(2*j*eta); n += AL[j-1] * Math.sin(2*j*xi) * Math.cosh(2*j*eta); }
    return {zone, south: lat < 0, e: 500000 + K0 * AA * e, n: K0 * AA * n + (lat < 0 ? 1e7 : 0)};
  }
  function fromUtm(zone, e, n, south){
    const xi = (n - (south ? 1e7 : 0)) / (K0 * AA), eta = (e - 500000) / (K0 * AA);
    let x = xi, y = eta;
    for(let j = 1; j <= 3; j++){ x -= BE[j-1] * Math.sin(2*j*xi) * Math.cosh(2*j*eta); y -= BE[j-1] * Math.cos(2*j*xi) * Math.sinh(2*j*eta); }
    const chi = Math.asin(Math.sin(x) / Math.cosh(y));
    let p = chi;
    for(let j = 1; j <= 3; j++) p += DE[j-1] * Math.sin(2*j*chi);
    return {lat: deg(p), lon: zone * 6 - 183 + deg(Math.atan2(Math.sinh(y), Math.cos(x)))};
  }

  /* ---- MGRS / UTMREF ---- */
  const BANDS = 'CDEFGHJKLMNPQRSTUVWX', COLS = ['STUVWXYZ', 'ABCDEFGH', 'JKLMNPQR'], ROWS = 'ABCDEFGHJKLMNPQRSTUV';
  const band = lat => BANDS[Math.min(19, Math.max(0, Math.floor((lat + 80) / 8)))];
  const pad = (v, n) => String(v).padStart(n, '0');

  function toMgrs(lat, lon, digits = 5){
    if(lat < -80 || lat > 84) return null;
    const u = toUtm(lat, lon);
    const col = COLS[u.zone % 3][Math.floor(u.e / 100000) - 1];
    const row = ROWS[(Math.floor(u.n / 100000) + (u.zone % 2 === 0 ? 5 : 0)) % 20];
    const div = 10 ** (5 - digits);
    return {zone: u.zone, band: band(lat), sq: (col || '?') + row,
      e: pad(Math.floor((u.e % 100000) / div), digits), n: pad(Math.floor((u.n % 100000) / div), digits)};
  }
  function mgrsText(lat, lon, digits = 5){
    const m = toMgrs(lat, lon, digits);
    return m ? `${m.zone}${m.band} ${m.sq} ${m.e} ${m.n}` : '–';
  }
  function parseMgrs(text){
    const m = /^(\d{1,2})([C-HJ-NP-X])([A-HJ-NP-Z])([A-HJ-NP-V])(\d{0,10})$/.exec(text.toUpperCase().replace(/\s+/g, ''));
    if(!m || m[5].length % 2) return null;
    const zone = +m[1];
    if(zone < 1 || zone > 60) return null;
    const ci = COLS[zone % 3].indexOf(m[3]);
    if(ci < 0) return null;
    const half = m[5].length / 2, mul = 10 ** (5 - half);
    const off = half ? mul / 2 : 50000;   // immer die Mitte der angegebenen Zelle
    const e = (ci + 1) * 100000 + (half ? +m[5].slice(0, half) * mul : 0) + off;
    const ri = (ROWS.indexOf(m[4]) - (zone % 2 === 0 ? 5 : 0) + 20) % 20;
    const nBase = ri * 100000 + (half ? +m[5].slice(half) * mul : 0) + off;
    const bandMin = BANDS.indexOf(m[2]) * 8 - 80, south = bandMin < 0;
    for(let k = 0; k < 6; k++){
      const n = nBase + k * 2e6;
      const ll = fromUtm(zone, e, n, south);
      const lat = south ? fromUtm(zone, e, n, true).lat : ll.lat;
      if(lat >= bandMin - 0.5 && lat < bandMin + (m[2] === 'X' ? 12.5 : 8.5)) return fromUtm(zone, e, n, south);
    }
    return null;
  }

  /* ---- Anzeige- und Eingabeformate ---- */
  function dms(v, pos, neg){
    const a = Math.abs(v), d = Math.floor(a), mf = (a - d) * 60, m = Math.floor(mf), s = (mf - m) * 60;
    return `${d}°${pad(m, 2)}′${s.toFixed(1).padStart(4, '0')}″${v >= 0 ? pos : neg}`;
  }
  function format(lat, lon, fmt){
    if(fmt === 'mgrs') return mgrsText(lat, lon);
    if(fmt === 'utm'){ const u = toUtm(lat, lon); return `${u.zone}${band(lat)} ${Math.round(u.e)} ${Math.round(u.n)}`; }
    if(fmt === 'dms') return dms(lat, 'N', 'S') + ' ' + dms(lon, 'E', 'W');
    return lat.toFixed(5) + ', ' + lon.toFixed(5);
  }
  /** Liest Koordinaten in jedem der vier Formate; null, wenn der Text keine sind. Nichts davon geht ins Netz. */
  function parse(text){
    const t = text.trim();
    let m = /^(-?\d{1,2}(?:[.,]\d+)?)\s*[,; ]\s*(-?\d{1,3}(?:[.,]\d+)?)$/.exec(t);
    if(m){
      const lat = +m[1].replace(',', '.'), lon = +m[2].replace(',', '.');
      return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? {lat, lon} : null;
    }
    m = /^(\d{1,3})°\s*(\d{1,2})[′']\s*(\d{1,2}(?:[.,]\d+)?)[″"]\s*([NS])[ ,]+(\d{1,3})°\s*(\d{1,2})[′']\s*(\d{1,2}(?:[.,]\d+)?)[″"]\s*([EOW])$/i.exec(t);
    if(m){
      const lat = (+m[1] + m[2]/60 + m[3].replace(',', '.')/3600) * (/s/i.test(m[4]) ? -1 : 1);
      const lon = (+m[5] + m[6]/60 + m[7].replace(',', '.')/3600) * (/w/i.test(m[8]) ? -1 : 1);
      return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? {lat, lon} : null;
    }
    m = /^(\d{1,2})\s*([C-HJ-NP-X])\s+(\d{6,7})\s+(\d{1,8})$/i.exec(t);
    if(m && +m[1] >= 1 && +m[1] <= 60) return fromUtm(+m[1], +m[3], +m[4], m[2].toUpperCase() < 'N');
    return parseMgrs(t);
  }
  const CARD = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const cardinal = b => CARD[Math.round(((b % 360) + 360) % 360 / 22.5) % 16];
  const mils = b => Math.round(b * 6400 / 360) % 6400;   // NATO-Strich
  function fmtDist(m){
    if(!isFinite(m)) return '–';
    if(m < 1000) return Math.round(m) + ' m';
    return (m < 10000 ? (m / 1000).toFixed(2) : m < 100000 ? (m / 1000).toFixed(1) : Math.round(m / 1000)).toString().replace('.', ',') + ' km';
  }
  function fmtDur(s){
    if(!isFinite(s)) return '–';
    s = Math.round(s);
    const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
    return h ? `${h}:${pad(m, 2)} h` : m ? `${m} min` : `${s} s`;
  }

  /* ---- Sonne (NOAA-Näherung) ---- */
  function sun(lat, lon, date){
    const start = Date.UTC(date.getFullYear(), 0, 0), day = Math.floor((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - start) / 864e5);
    const g = 2 * Math.PI / 365 * (day - 1 + 0.5);
    const eq = 229.18 * (0.000075 + 0.001868*Math.cos(g) - 0.032077*Math.sin(g) - 0.014615*Math.cos(2*g) - 0.040849*Math.sin(2*g));
    const dec = 0.006918 - 0.399912*Math.cos(g) + 0.070257*Math.sin(g) - 0.006758*Math.cos(2*g) + 0.000907*Math.sin(2*g) - 0.002697*Math.cos(3*g) + 0.00148*Math.sin(3*g);
    const c = (Math.cos(rad(90.833)) - Math.sin(rad(lat)) * Math.sin(dec)) / (Math.cos(rad(lat)) * Math.cos(dec));
    if(c > 1 || c < -1) return null;
    const ha = deg(Math.acos(c)), noon = 720 - 4 * lon - eq;
    const at = min => new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) + min * 60000);
    return {rise: at(noon - 4 * ha), set: at(noon + 4 * ha)};
  }

  /* ---- GPX ---- */
  const esc = s => String(s == null ? '' : s).replace(/[<>&"']/g, c => ({'<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;'}[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  /** tours: [{name, kind:'track'|'route', pts:[[lon,lat,ele?,timeMs?]]}], wpts: [{name, lat, lon, ele?, sym?}] */
  function gpx(tours, wpts){
    let x = '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Offroad Maps" xmlns="http://www.topografix.com/GPX/1/1">\n';
    for(const w of wpts || []) x += `<wpt lat="${w.lat.toFixed(6)}" lon="${w.lon.toFixed(6)}">${isFinite(w.ele) ? `<ele>${Math.round(w.ele)}</ele>` : ''}<name>${esc(w.name)}</name>${w.sym ? `<sym>${esc(w.sym)}</sym>` : ''}</wpt>\n`;
    for(const t of tours || []){
      const pt = (tag, p) => `<${tag} lat="${p[1].toFixed(6)}" lon="${p[0].toFixed(6)}">${isFinite(p[2]) && p[2] !== null ? `<ele>${(+p[2]).toFixed(1)}</ele>` : ''}${p[3] ? `<time>${new Date(p[3]).toISOString()}</time>` : ''}</${tag}>`;
      if(t.kind === 'route') x += `<rte><name>${esc(t.name)}</name>\n${t.pts.map(p => pt('rtept', p)).join('\n')}\n</rte>\n`;
      else x += `<trk><name>${esc(t.name)}</name><trkseg>\n${t.pts.map(p => pt('trkpt', p)).join('\n')}\n</trkseg></trk>\n`;
    }
    return x + '</gpx>\n';
  }
  /** Liest GPX als fremde Daten: nur Zahlen im gültigen Bereich, Namen gekürzt, Mengen begrenzt. */
  // Einzige Stelle, an der fremder Text an einen Parser geht: als XML, das nie ins Dokument gelangt und nichts ausführt.
  // Die Regel bleibt in dieser Datei eingeschlossen und lässt sich kein zweites Mal anlegen.
  const xmlPolicy = typeof trustedTypes !== 'undefined' && trustedTypes.createPolicy ? trustedTypes.createPolicy('gpx', {createHTML: s => s}) : null;
  function parseGpx(text){
    const doc = new DOMParser().parseFromString(xmlPolicy ? xmlPolicy.createHTML(text) : text, 'application/xml');
    if(doc.querySelector('parsererror')) return null;
    const name = el => { const n = el.querySelector(':scope > name'); return n ? n.textContent.trim().slice(0, 80) : ''; };
    const point = el => {
      const lat = +el.getAttribute('lat'), lon = +el.getAttribute('lon');
      if(!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
      const e = el.querySelector(':scope > ele'), t = el.querySelector(':scope > time');
      const ele = e ? +e.textContent : NaN, time = t ? Date.parse(t.textContent) : NaN;
      return [lon, lat, isFinite(ele) && Math.abs(ele) < 9000 ? ele : null, isFinite(time) ? time : null];
    };
    const tours = [], wpts = [];
    for(const w of [...doc.querySelectorAll('gpx > wpt')].slice(0, 2000)){
      const p = point(w);
      if(p) wpts.push({name: name(w) || 'Wegpunkt', lat: p[1], lon: p[0], ele: p[2]});
    }
    for(const t of [...doc.querySelectorAll('gpx > trk')].slice(0, 50)){
      const pts = [...t.querySelectorAll('trkpt')].slice(0, 200000).map(point).filter(Boolean);
      if(pts.length > 1) tours.push({name: name(t) || 'Track', kind: 'track', pts});
    }
    for(const r of [...doc.querySelectorAll('gpx > rte')].slice(0, 50)){
      const pts = [...r.querySelectorAll('rtept')].slice(0, 200000).map(point).filter(Boolean);
      if(pts.length > 1) tours.push({name: name(r) || 'Route', kind: 'route', pts});
    }
    return {tours, wpts};
  }

  function decode6(str){
    const out = []; let i = 0, lat = 0, lon = 0;
    while(i < str.length){
      for(const k of [0, 1]){
        let r = 0, s = 0, b;
        do{ b = str.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; }while(b >= 32 && i < str.length);
        const d = (r & 1) ? ~(r >> 1) : (r >> 1);
        if(k === 0) lat += d; else lon += d;
      }
      out.push([lon / 1e6, lat / 1e6]);
    }
    return out;
  }
  /** Nächster Punkt auf einer Linie: {i (Segment), t, d (Meter), p} */
  function nearest(line, p, from = 0, to = line.length - 1){
    const kx = Math.cos(rad(p[1])) * 111320, ky = 110540;
    let best = {i: from, t: 0, d: Infinity, p: line[from]};
    for(let i = from; i < to; i++){
      const ax = (line[i][0] - p[0]) * kx, ay = (line[i][1] - p[1]) * ky, bx = (line[i+1][0] - p[0]) * kx, by = (line[i+1][1] - p[1]) * ky;
      const dx = bx - ax, dy = by - ay, l2 = dx*dx + dy*dy;
      const t = l2 ? Math.max(0, Math.min(1, -(ax*dx + ay*dy) / l2)) : 0;
      const d = Math.hypot(ax + t*dx, ay + t*dy);
      if(d < best.d) best = {i, t, d, p: [line[i][0] + (line[i+1][0] - line[i][0]) * t, line[i][1] + (line[i+1][1] - line[i][1]) * t]};
    }
    return best;
  }

  return {rad, deg, dist, bearing, dest, length, zoneOf, toUtm, fromUtm, band, toMgrs, mgrsText, parseMgrs, format, parse,
    cardinal, mils, fmtDist, fmtDur, sun, gpx, parseGpx, decode6, nearest, esc};
})();
if(typeof module !== 'undefined') module.exports = Geo;

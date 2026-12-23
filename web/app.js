/* Offroad Maps: Oberfläche. Alles Gerätenahe (Standort, Sensoren, Dateien, Kartenspeicher) kommt über OffroadNative. */
'use strict';
(() => {
  const N = window.OffroadNative || null;
  const nat = (fn, ...a) => { try{ return N && typeof N[fn] === 'function' ? N[fn](...a) : undefined; }catch(e){ return undefined; } };
  const $ = id => document.getElementById(id);
  const SVG = 'http://www.w3.org/2000/svg';
  const ORIGIN = location.origin;
  const API = {photon: 'https://photon.komoot.io', routing: 'https://valhalla1.openstreetmap.de', overpass: 'https://overpass-api.de/api/interpreter'};
  const {rad, dist, bearing, dest, fmtDist, fmtDur, cardinal, mils} = Geo;

  /* ---------- Bausteine der Oberfläche (ohne HTML-Text) ---------- */
  function el(tag, props, ...kids){
    const e = document.createElement(tag);
    for(const [k, v] of Object.entries(props || {})){
      if(v == null || v === false) continue;
      if(k === 'class') e.className = v;
      else if(k === 'text') e.textContent = v;
      else if(k === 'style') for(const [a, b] of Object.entries(v)) e.style.setProperty(a, b);
      else if(k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for(const c of kids.flat()) if(c != null && c !== false) e.append(c);
    return e;
  }
  function icon(name, cls){
    const s = document.createElementNS(SVG, 'svg'), u = document.createElementNS(SVG, 'use');
    s.setAttribute('class', 'ic' + (cls ? ' ' + cls : ''));
    u.setAttribute('href', '#i-' + name);
    s.append(u);
    return s;
  }
  const btn = (label, onclick, cls, ic) => el('button', {class: 'btn' + (cls ? ' ' + cls : ''), onclick}, ic && icon(ic), label);
  const h3 = t => el('h3', {text: t});
  function toggleRow(title, sub, on, onchange, disabled){
    const sw = el('span', {class: 'sw' + (on ? ' on' : '')});
    return el('button', {class: 'rowi', disabled, onclick: () => { const v = !sw.classList.contains('on'); sw.classList.toggle('on', v); onchange(v); }},
      el('span', {class: 'grow'}, el('div', {class: 't', text: title}), sub && el('div', {class: 's', text: sub})), sw);
  }
  function seg(options, value, onchange){
    const box = el('div', {class: 'seg'});
    for(const [v, label] of options) box.append(el('button', {class: v === value ? 'on' : '', text: label, onclick: e => {
      for(const b of box.children) b.classList.remove('on');
      e.currentTarget.classList.add('on'); onchange(v);
    }}));
    return box;
  }
  let toastTimer;
  function toast(text){
    const t = $('toast');
    t.textContent = String(text).slice(0, 160); t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }
  window.offToast = toast;

  /* ---------- Speicher: Dateien im privaten Bereich der App ---------- */
  function load(name, fallback){
    try{ const t = nat('dataGet', name); return t ? JSON.parse(t) : fallback; }catch(e){ return fallback; }
  }
  const save = (name, v) => nat('dataPut', name, JSON.stringify(v));
  const uid = () => Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  const num = (v, lo, hi) => typeof v === 'number' && isFinite(v) && v >= lo && v <= hi;
  const str = (v, max) => typeof v === 'string' ? v.slice(0, max) : '';

  const DEFAULTS = {theme: 'night', red: false, base: 'vec', contours: true, hillshade: true, grid: false, rings: false, trackglow: true,
    fmt: 'mgrs', voice: true, incl: false, dash: ['speed', 'head', 'ele', 'acc'], incP: 0, incR: 0, lat: 51.1, lon: 10.2, zoom: 5.2, mode: 'offroad'};
  const ENUMS = {theme: ['night', 'day'], base: ['vec', 'otm', 'sat'], fmt: ['mgrs', 'utm', 'dd', 'dms'], mode: ['offroad', 'scenic', 'fast', 'foot', 'line']};
  /** Gespeicherte Einstellungen werden wie fremde Daten geprüft: nur bekannte Schlüssel, passender Typ, bekannte Werte. */
  function readSettings(){
    const raw = load('settings', {}), s = Object.assign({}, DEFAULTS);
    if(!raw || typeof raw !== 'object') return s;
    for(const k of Object.keys(DEFAULTS)){
      const v = raw[k];
      if(k === 'dash'){ if(Array.isArray(v) && v.length === 4 && v.every(x => typeof x === 'string' && METRICS[x])) s.dash = v.slice(); }
      else if(ENUMS[k]){ if(ENUMS[k].includes(v)) s[k] = v; }
      else if(typeof v === typeof DEFAULTS[k] && (typeof v !== 'number' || isFinite(v))) s[k] = v;
    }
    if(!num(s.lat, -85, 85) || !num(s.lon, -180, 180) || !num(s.zoom, 0, 20)){ s.lat = DEFAULTS.lat; s.lon = DEFAULTS.lon; s.zoom = DEFAULTS.zoom; }
    return s;
  }
  let saveTimer;
  function saveSettings(){ clearTimeout(saveTimer); saveTimer = setTimeout(() => save('settings', CFG), 400); }

  /* ---------- Zustand ---------- */
  const S = {mapErrors: 0, mapError: '', maxP: 0, maxR: 0, tiltSaid: 0, pos: null, heading: null, compass: null, ele: null, eleAt: null, pitch: null, roll: null, hpa: null, rawP: 0, rawR: 0,
    follow: 0, measure: null, bearing: null, poi: [], poiCats: new Set(['camp', 'caravan', 'hut']), poiBusy: false,
    route: {pts: [], result: null, busy: false, error: '', loop: 30, variant: 0}, nav: null, rec: null, wpts: [], tours: [], tourPts: new Map(), dl: null};

  /* ---------- Datenfelder (frei belegbar, Antippen wechselt) ---------- */
  const f1 = v => v.toFixed(1).replace('.', ',');
  const METRICS = {
    speed: {l: 'Tempo', u: 'km/h', v: () => S.pos && S.pos.speed != null ? Math.round(S.pos.speed * 3.6) : '–'},
    head: {l: 'Kurs', u: () => S.heading == null ? '' : cardinal(S.heading), v: () => S.heading == null ? '–' : Math.round(S.heading) + '°'},
    mils: {l: 'Kurs Strich', u: '‰', v: () => S.heading == null ? '–' : mils(S.heading)},
    ele: {l: 'Höhe', u: 'm', v: () => S.ele == null ? '–' : Math.round(S.ele)},
    acc: {l: 'GPS', u: 'm', v: () => S.pos ? '±' + Math.round(S.pos.acc) : '–'},
    pitch: {l: 'Neigung', u: '°', v: () => S.pitch == null ? '–' : Math.round(S.pitch)},
    roll: {l: 'Schräglage', u: '°', v: () => S.roll == null ? '–' : Math.round(S.roll)},
    trip: {l: 'Strecke', u: 'km', v: () => S.rec ? f1(S.rec.dist / 1000) : '–'},
    time: {l: 'Fahrzeit', u: '', v: () => S.rec && S.rec.pts.length ? fmtDur((Date.now() - S.rec.pts[0][3]) / 1000) : '–'},
    climb: {l: 'Aufstieg', u: 'm', v: () => S.rec ? Math.round(S.rec.asc) : '–'},
    rest: {l: 'Rest', u: '', v: () => S.nav ? fmtDist(S.nav.rest) : S.bearing && S.pos ? fmtDist(dist([S.pos.lon, S.pos.lat], [S.bearing.lon, S.bearing.lat])) : '–'},
    sun: {l: 'Sonne ↓', u: 'Uhr', v: () => { const c = S.pos || mapCenter(); const s = c && Geo.sun(c.lat, c.lon, new Date()); return s ? s.set.toLocaleTimeString('de-DE', {hour: '2-digit', minute: '2-digit'}) : '–'; }},
    hpa: {l: 'Luftdruck', u: 'hPa', v: () => S.hpa == null ? '–' : Math.round(S.hpa)}
  };
  const CFG = readSettings();

  /* ---------- Netz: ein einziger Zugang, ohne Cookies und Referrer, mit Zeit- und Größengrenze ---------- */
  async function api(url, {method = 'GET', body, headers, timeout = 15000, max = 4e6} = {}){
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeout);
    try{
      const r = await fetch(url, {method, body, headers, signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error'});
      const text = await r.text();
      if(text.length > max) throw new Error('zu groß');
      let json = null;
      try{ json = JSON.parse(text); }catch(e){}
      return {ok: r.ok, status: r.status, json};
    }finally{ clearTimeout(timer); }
  }
  const offline = () => nat('isOffline') === true;

  /* ---------- Karte ---------- */
  const dem = new mlcontour.DemSource({url: ORIGIN + '/c/dem/{z}/{x}/{y}.png', encoding: 'terrarium', maxzoom: 12, worker: true, cacheSize: 150, timeoutMs: 20000});
  dem.setupMaplibre(maplibregl);
  let planet = ORIGIN + '/c/ofm/planet/x/{z}/{x}/{y}.pbf';   // ohne Netz: abgelegte Kacheln tragen keine Versionsnummer
  let map;
  const mapCenter = () => map ? {lat: map.getCenter().lat, lon: map.getCenter().lng} : null;

  async function initMap(){
    try{
      const r = await api(ORIGIN + '/c/ofm/planet', {timeout: 9000, max: 2e5});
      const t = r.json && Array.isArray(r.json.tiles) && r.json.tiles[0];
      const m = typeof t === 'string' && /^https:\/\/tiles\.openfreemap\.org\/(planet\/[0-9a-z_]{1,40}\/\{z\}\/\{x\}\/\{y\}\.pbf)$/.exec(t);
      if(m) planet = ORIGIN + '/c/ofm/' + m[1];
    }catch(e){}
    map = new maplibregl.Map({container: 'map', style: MapStyle.build(CFG.theme, dem, planet, ORIGIN), center: [CFG.lon, CFG.lat], zoom: CFG.zoom,
      attributionControl: false, maxPitch: 60, fadeDuration: 0, maxZoom: 19});
    map.touchPitch.disable();
    map.on('styleimagemissing', e => { const img = makeImage(e.id); if(img && !map.hasImage(e.id)) map.addImage(e.id, img); });
    map.on('style.load', () => { applyLayers(); pushAll(); });
    map.on('error', e => { S.mapErrors++; S.mapError = str(e && e.error && e.error.message, 120); });
    map.on('movestart', e => { if(e.originalEvent && S.follow){ S.follow = 0; showFollow(); } });
    map.on('move', scheduleCoords);
    map.on('rotate', () => $('northIcon').style.setProperty('transform', `rotate(${-map.getBearing()}deg)`));
    map.on('moveend', () => { CFG.lat = map.getCenter().lat; CFG.lon = map.getCenter().lng; CFG.zoom = map.getZoom(); saveSettings(); updateGrid(); updateRings(); });
    map.on('click', onMapClick);
    map.on('contextmenu', e => longPress(e.lngLat));
    // Langes Drücken auf dem Touchscreen
    let pressTimer = null, pressAt = null;
    map.on('touchstart', e => { clearTimeout(pressTimer); if(e.points.length !== 1) return; pressAt = e.point;
      pressTimer = setTimeout(() => longPress(e.lngLat), 600); });
    const cancel = e => { if(e.type !== 'touchmove' || !pressAt || Math.hypot(e.point.x - pressAt.x, e.point.y - pressAt.y) > 10) clearTimeout(pressTimer); };
    for(const ev of ['touchend', 'touchcancel', 'touchmove', 'dragstart', 'zoomstart']) map.on(ev, cancel);
    window.offMap = map;
  }

  function applyLayers(){
    if(!map || !map.getStyle()) return;
    const vec = CFG.base === 'vec', sat = CFG.base === 'sat';
    const show = {base: vec, roads: vec || sat, labels: vec || sat, 'raster-otm': CFG.base === 'otm', 'raster-sat': sat,
      hill: vec && CFG.hillshade, contour: CFG.base !== 'otm' && CFG.contours, trackglow: (vec || sat) && CFG.trackglow, user: true};
    $('attrib').firstElementChild.textContent = sat ? '© Esri, Maxar · OpenStreetMap' : '© OpenStreetMap';
    for(const l of map.getStyle().layers){
      const g = l.metadata && l.metadata.group;
      if(g) map.setLayoutProperty(l.id, 'visibility', show[g] ? 'visible' : 'none');
    }
  }
  function setTheme(){
    document.documentElement.dataset.theme = CFG.theme;
    $('redlight').hidden = !CFG.red;
    nat('barStyle', CFG.theme !== 'day');
    if(map) map.setStyle(MapStyle.build(CFG.theme, dem, planet, ORIGIN), {diff: false});
  }
  const FC = features => ({type: 'FeatureCollection', features});
  const line = (coords, properties = {}) => ({type: 'Feature', properties, geometry: {type: 'LineString', coordinates: coords}});
  const point = (c, properties = {}) => ({type: 'Feature', properties, geometry: {type: 'Point', coordinates: c}});
  function setData(id, features){ const s = map && map.getSource(id); if(s) s.setData(FC(features)); }
  function pushAll(){ updateMe(); updateGrid(); updateRings(); drawTours(); drawRoute(); drawRec(); drawBearing(); drawMeasure(); drawPoi(); drawWpts(); }

  /* ---------- Kartensymbole: zur Laufzeit gezeichnet, nichts wird nachgeladen ---------- */
  const CATS = {
    camp: {name: 'Camping', color: '#2e7d32', path: 'M3 19L12 5l9 14zM12 12l-3 7M12 12l3 7'},
    caravan: {name: 'Stellplatz', color: '#00796b', path: 'M3 8h12a5 5 0 015 5v3H3zM6 11h5v3H6zM20 16h2M7 18.5a1.5 1.5 0 103 0'},
    hut: {name: 'Hütte & Unterstand', color: '#6d4c41', path: 'M4 11l8-6 8 6M6 10v9h12v-9M10 19v-5h4v5'},
    water: {name: 'Wasser', color: '#1976d2', path: 'M12 4c3 4 5.5 6.5 5.5 9.5a5.5 5.5 0 01-11 0C6.5 10.5 9 8 12 4z'},
    view: {name: 'Aussicht', color: '#7b1fa2', path: 'M2 19l7-11 4 6 3-4 6 9zM18 5.5a1.2 1.2 0 10.01 0'},
    fire: {name: 'Feuer & Picknick', color: '#e65100', path: 'M12 3c1 4 5 5 5 10a5 5 0 01-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z'},
    supply: {name: 'Versorgung', color: '#455a64', path: 'M5 20V6a2 2 0 012-2h5a2 2 0 012 2v14M4 20h11M7 8h5v4H7zM14 11h2a2 2 0 012 2v4a1.5 1.5 0 003 0V9l-3-3'},
    offroad: {name: 'Offroad & Furten', color: '#c62828', path: 'M2 17l3-7h10l5 4v3M6 10l1-3h6l2 3M6 19a2 2 0 104-.01M15 19a2 2 0 104-.01'}
  };
  const SYMS = {flag: ['Markierung', '#ff7a1a'], camp: ['Lager', '#2e7d32'], water: ['Wasser', '#1976d2'], danger: ['Gefahr', '#c62828'], view: ['Aussicht', '#7b1fa2'], car: ['Fahrzeug', '#455a64']};
  function makeImage(id){
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'); g.lineJoin = g.lineCap = 'round';
    if(id === 'peak'){
      g.beginPath(); g.moveTo(32, 16); g.lineTo(50, 46); g.lineTo(14, 46); g.closePath(); g.fillStyle = '#5a3d1e'; g.fill(); g.lineWidth = 3; g.strokeStyle = '#fff'; g.stroke();
    }else if(id.startsWith('poi-') && CATS[id.slice(4)]){
      const cat = CATS[id.slice(4)];
      g.beginPath(); g.roundRect(6, 6, 52, 52, 12); g.fillStyle = cat.color; g.fill(); g.lineWidth = 3; g.strokeStyle = '#fff'; g.stroke();
      g.translate(11, 11); g.scale(1.75, 1.75); g.lineWidth = 1.9; g.stroke(new Path2D(cat.path));
    }else if(id.startsWith('wpt-')){
      g.beginPath(); g.moveTo(32, 61); g.bezierCurveTo(22, 46, 11, 37, 11, 24); g.arc(32, 24, 21, Math.PI, 0); g.bezierCurveTo(53, 37, 42, 46, 32, 61); g.closePath();
      g.fillStyle = (SYMS[id.slice(4)] || SYMS.flag)[1]; g.fill(); g.lineWidth = 3.5; g.strokeStyle = '#fff'; g.stroke();
      g.beginPath(); g.arc(32, 24, 8, 0, 7); g.fillStyle = '#fff'; g.fill();
    }else if(id.startsWith('rp-')){
      g.beginPath(); g.arc(32, 32, 19, 0, 7); g.fillStyle = id === 'rp-start' ? '#2e7d32' : id === 'rp-end' ? '#c62828' : '#0b2a4a'; g.fill(); g.lineWidth = 5; g.strokeStyle = '#fff'; g.stroke();
    }else if(id === 'me-arrow'){
      g.beginPath(); g.moveTo(32, 5); g.lineTo(54, 57); g.lineTo(32, 45); g.lineTo(10, 57); g.closePath(); g.fillStyle = '#2f9bff'; g.fill(); g.lineWidth = 5; g.strokeStyle = '#fff'; g.stroke();
    }else if(id === 'me-dot'){
      g.beginPath(); g.arc(32, 32, 17, 0, 7); g.fillStyle = '#2f9bff'; g.fill(); g.lineWidth = 6; g.strokeStyle = '#fff'; g.stroke();
    }else return null;
    return g.getImageData(0, 0, 64, 64);
  }

  /* ---------- Höhen aus den Höhenkacheln (dieselben, aus denen Schummerung und Höhenlinien entstehen) ---------- */
  const demTiles = new Map();
  function demTile(z, x, y){
    const key = z + '/' + x + '/' + y;
    if(demTiles.has(key)) return demTiles.get(key);
    const p = fetch(`${ORIGIN}/c/dem/${key}.png`, {credentials: 'omit'}).then(r => r.ok ? r.blob() : null).then(b => b && createImageBitmap(b)).then(bmp => {
      if(!bmp) return null;
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const g = c.getContext('2d', {willReadFrequently: true}); g.drawImage(bmp, 0, 0, 256, 256);
      return g.getImageData(0, 0, 256, 256).data;
    }).catch(() => null);
    demTiles.set(key, p);
    if(demTiles.size > 40) demTiles.delete(demTiles.keys().next().value);
    p.then(d => { if(!d) demTiles.delete(key); });
    return p;
  }
  async function elevation(lat, lon){
    const z = 12, n = 2 ** z, xf = (lon + 180) / 360 * n, yf = (1 - Math.asinh(Math.tan(rad(lat))) / Math.PI) / 2 * n;
    const x = Math.floor(xf), y = Math.floor(yf), d = await demTile(z, x, y);
    if(!d) return null;
    const px = Math.min(254, Math.max(0, (xf - x) * 256 - 0.5)), py = Math.min(254, Math.max(0, (yf - y) * 256 - 0.5));
    const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
    const at = (i, j) => { const k = (j * 256 + i) * 4; return d[k] * 256 + d[k+1] + d[k+2] / 256 - 32768; };
    const e = at(x0, y0) * (1-fx) * (1-fy) + at(x0+1, y0) * fx * (1-fy) + at(x0, y0+1) * (1-fx) * fy + at(x0+1, y0+1) * fx * fy;
    return e > -500 && e < 9000 ? e : null;
  }
  /** Höhenprofil einer Linie: {pts:[[Meter, Höhe]], asc, desc, min, max} oder null ohne Höhendaten. */
  async function profile(coords){
    const cum = [0];
    for(let i = 1; i < coords.length; i++) cum.push(cum[i-1] + dist(coords[i-1], coords[i]));
    const total = cum[cum.length - 1], n = Math.min(180, Math.max(2, Math.ceil(total / 40)));
    const pts = [];
    let j = 0;
    for(let k = 0; k <= n; k++){
      const d = total * k / n;
      while(j < cum.length - 2 && cum[j+1] < d) j++;
      const t = cum[j+1] > cum[j] ? (d - cum[j]) / (cum[j+1] - cum[j]) : 0;
      const e = await elevation(coords[j][1] + (coords[j+1][1] - coords[j][1]) * t, coords[j][0] + (coords[j+1][0] - coords[j][0]) * t);
      if(e != null) pts.push([d, e]);
    }
    if(pts.length < 2) return null;
    let asc = 0, desc = 0, ref = pts[0][1], min = Infinity, max = -Infinity;
    for(const [, e] of pts){
      if(e - ref > 4){ asc += e - ref; ref = e; }else if(ref - e > 4){ desc += ref - e; ref = e; }
      min = Math.min(min, e); max = Math.max(max, e);
    }
    return {pts, asc, desc, min, max, total};
  }
  function drawProfile(canvas, prof){
    const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
    if(!w) return;
    canvas.width = w * dpr; canvas.height = h * dpr;
    const g = canvas.getContext('2d'), css = getComputedStyle(document.documentElement);
    g.scale(dpr, dpr);
    const lo = Math.floor(prof.min / 10) * 10 - 5, hi = Math.ceil(prof.max / 10) * 10 + 5, padL = 34, padB = 16;
    const X = d => padL + d / prof.total * (w - padL - 6), Y = e => 6 + (hi - e) / (hi - lo) * (h - padB - 6);
    g.font = '600 10px "Barlow SC", sans-serif'; g.fillStyle = css.getPropertyValue('--dim'); g.strokeStyle = css.getPropertyValue('--line'); g.lineWidth = 1;
    for(const e of [prof.min, prof.max]){ g.fillText(Math.round(e) + ' m', 2, Y(e) + 3); g.beginPath(); g.moveTo(padL, Y(e)); g.lineTo(w - 6, Y(e)); g.stroke(); }
    g.fillText('0', padL, h - 3); const end = fmtDist(prof.total); g.fillText(end, w - 6 - g.measureText(end).width, h - 3);
    g.beginPath(); g.moveTo(X(0), Y(lo));
    for(const [d, e] of prof.pts) g.lineTo(X(d), Y(e));
    g.lineTo(X(prof.total), Y(lo)); g.closePath();
    const acc = css.getPropertyValue('--acc').trim();
    g.fillStyle = acc + '44'; g.fill();
    g.beginPath(); prof.pts.forEach(([d, e], i) => i ? g.lineTo(X(d), Y(e)) : g.moveTo(X(d), Y(e)));
    g.strokeStyle = acc; g.lineWidth = 2; g.stroke();
  }
  function profileBlock(coords){
    const cv = el('canvas', {class: 'profile'}), stats = el('div', {class: 'note', text: 'Höhenprofil wird berechnet …'});
    profile(coords).then(p => {
      if(!p){ stats.textContent = 'Keine Höhendaten für diesen Bereich im Speicher.'; cv.hidden = true; return; }
      stats.textContent = `Aufstieg ${Math.round(p.asc)} m · Abstieg ${Math.round(p.desc)} m · ${Math.round(p.min)}–${Math.round(p.max)} m`;
      requestAnimationFrame(() => drawProfile(cv, p));
    });
    return [cv, stats];
  }

  /* ---------- Standort, Kompass, Neigung ---------- */
  function tickGps(){
    const t = nat('gps');
    let p = null;
    if(t){ try{ p = JSON.parse(t); }catch(e){} }
    if(p && num(p.lat, -90, 90) && num(p.lon, -180, 180)){
      S.pos = {lat: p.lat, lon: p.lon, ele: num(p.ele, -500, 9000) ? p.ele : null, speed: num(p.speed, 0, 200) ? p.speed : null,
        heading: num(p.heading, 0, 360) ? p.heading : null, acc: num(p.acc, 0, 1e5) ? p.acc : 10};
    }else S.pos = null;
    updateHeading();
    if(S.pos){
      if(!S.eleAt || dist(S.eleAt, [S.pos.lon, S.pos.lat]) > 25){
        S.eleAt = [S.pos.lon, S.pos.lat];
        elevation(S.pos.lat, S.pos.lon).then(e => { S.ele = e != null ? e : S.pos && S.pos.ele; });
      }
      if(S.follow && map && !map.isMoving()){
        const o = {center: [S.pos.lon, S.pos.lat], duration: 450, easing: x => x};
        if(S.follow === 2 && S.heading != null) o.bearing = S.heading;
        map.easeTo(o);
      }
    }
    updateMe(); updateCoords(); updateDash(); drawBearing(); updateRings(); if(S.nav) guide();
  }
  function tickSensors(){
    const t = nat('sensors');
    let s = null;
    if(t){ try{ s = JSON.parse(t); }catch(e){} }
    if(!s) return;
    S.compass = num(s.compass, 0, 360) ? s.compass : null;
    S.hpa = num(s.hpa, 300, 1100) ? s.hpa : null;
    if(num(s.gx, -20, 20) && num(s.gy, -20, 20) && num(s.gz, -20, 20)){
      const upright = Math.abs(s.gy) > Math.abs(s.gz);   // in der Halterung stehend oder flach liegend
      S.rawR = Geo.deg(Math.atan2(s.gx, Math.hypot(s.gy, s.gz)));
      S.rawP = Geo.deg(upright ? Math.atan2(s.gz, s.gy) : Math.atan2(s.gy, s.gz));
      // geglättet, damit Stöße und Vibration die Anzeige nicht springen lassen
      const k = S.roll == null ? 1 : 0.3, r = S.rawR - CFG.incR, p = S.rawP - CFG.incP;
      S.roll = S.roll == null ? r : S.roll + (r - S.roll) * k; S.pitch = S.pitch == null ? p : S.pitch + (p - S.pitch) * k;
      S.maxR = Math.max(S.maxR, Math.abs(S.roll)); S.maxP = Math.max(S.maxP, Math.abs(S.pitch));
    }
    if(CFG.incl) drawIncl();
    const before = S.heading;
    updateHeading();
    if(before == null || S.heading == null || Math.abs(((S.heading - before + 540) % 360) - 180) > 2){ updateMe(); updateBearingChip(); }
    updateDash();
  }
  /* ---------- Neigungsanzeige für die Fahrt: Schräglage (von hinten) und Steigung (von der Seite) ---------- */
  const TILT_WARN = 20, TILT_DANGER = 30;
  function drawIncl(){
    const cv = $('inclCv'), dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if(!w) return;
    if(cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)){ cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext('2d'), css = getComputedStyle(document.documentElement), v = n => css.getPropertyValue(n).trim();
    const col = a => Math.abs(a) >= TILT_DANGER ? v('--bad') : Math.abs(a) >= TILT_WARN ? v('--acc') : v('--ok');
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); g.lineCap = g.lineJoin = 'round';
    const half = w / 2, R = Math.min(h * 0.37, half * 0.3), cy = R + 9;
    const gauge = (cx, angle, max, label, side) => {
      const a = angle == null ? 0 : Math.max(-60, Math.min(60, angle)), c = angle == null ? v('--dim') : col(a);
      // Skala: Teilstriche alle 10°, Warnbereiche farbig
      for(const [from, to, color] of [[-60, 60, v('--line')], [TILT_WARN, TILT_DANGER, v('--acc')], [-TILT_DANGER, -TILT_WARN, v('--acc')], [TILT_DANGER, 60, v('--bad')], [-60, -TILT_DANGER, v('--bad')]]){
        g.beginPath(); g.arc(cx, cy, R, rad(from - 90), rad(to - 90)); g.strokeStyle = color; g.lineWidth = 4; g.stroke();
      }
      g.strokeStyle = v('--dim'); g.lineWidth = 1.5;
      for(let t = -60; t <= 60; t += 10){ const s = Math.sin(rad(t)), k = -Math.cos(rad(t)), l = t % 30 === 0 ? 9 : 5; g.beginPath(); g.moveTo(cx + s * (R - 3), cy + k * (R - 3)); g.lineTo(cx + s * (R - 3 - l), cy + k * (R - 3 - l)); g.stroke(); }
      // Zeiger am Rand
      g.beginPath(); g.arc(cx + Math.sin(rad(a)) * R, cy - Math.cos(rad(a)) * R, 5.5, 0, 7); g.fillStyle = c; g.fill(); g.strokeStyle = v('--solid'); g.lineWidth = 2; g.stroke();
      // Fahrzeug, um den Winkel gedreht, auf seiner Fahrbahn
      g.save(); g.translate(cx, cy); g.rotate(rad(a));
      const u = R / 44;
      g.strokeStyle = v('--dim'); g.lineWidth = 2; g.beginPath(); g.moveTo(-R * 0.72, 13 * u); g.lineTo(R * 0.72, 13 * u); g.stroke();
      // Kompakter Geländewagen (eigene, schlichte Form): hohe Bodenfreiheit, kantiger Aufbau, Dachreling
      const bg = v('--solid'), box = (x, y, bw, bh, rr, color) => { g.fillStyle = color; g.beginPath(); g.roundRect(x * u, y * u, bw * u, bh * u, rr * u); g.fill(); };
      if(side){
        g.fillStyle = c; g.beginPath(); g.moveTo(-28 * u, 3 * u); g.lineTo(-28 * u, -9 * u); g.lineTo(-25 * u, -20 * u); g.lineTo(8 * u, -21 * u); g.lineTo(17 * u, -10 * u); g.lineTo(27 * u, -8 * u); g.lineTo(29 * u, -2 * u); g.lineTo(29 * u, 3 * u); g.closePath(); g.fill();
        g.fillStyle = bg; g.beginPath(); g.moveTo(-22 * u, -17 * u); g.lineTo(6 * u, -18 * u); g.lineTo(13 * u, -10 * u); g.lineTo(-22 * u, -10 * u); g.closePath(); g.fill();
        box(-8.5, -18, 2, 9, 0, c); box(-22, -24, 28, 1.8, 0.9, c);
        for(const x of [-17, 18]){ g.fillStyle = bg; g.beginPath(); g.arc(x * u, 5.5 * u, 9.5 * u, 0, 7); g.fill(); g.fillStyle = v('--text'); g.beginPath(); g.arc(x * u, 5.5 * u, 7.5 * u, 0, 7); g.fill(); g.fillStyle = bg; g.beginPath(); g.arc(x * u, 5.5 * u, 3 * u, 0, 7); g.fill(); }
      }else{
        box(-24, -1, 9, 14, 2, v('--text')); box(15, -1, 9, 14, 2, v('--text'));
        box(-20, -11, 40, 17, 3, c); box(-17, -24, 34, 15, 4, c); box(-13, -21, 26, 9, 2, bg);
        box(-16.5, -26.5, 5, 2.5, 1, c); box(11.5, -26.5, 5, 2.5, 1, c);
        box(-19, -7, 6, 3, 1, v('--text')); box(13, -7, 6, 3, 1, v('--text')); box(-6, 1, 12, 3, 1, bg);
      }
      g.restore();
      // Zahl und Höchstwert
      g.textAlign = 'left'; g.fillStyle = c; g.font = `700 ${Math.round(R * 0.8)}px "Barlow SC", sans-serif`;
      g.fillText(angle == null ? '–' : Math.round(Math.abs(angle)) + '°', cx + R + 10, cy + R * 0.2);
      g.fillStyle = v('--dim'); g.font = '600 11px "Barlow SC", sans-serif';
      g.fillText(`MAX ${Math.round(max)}°`, cx + R + 11, cy + R * 0.2 + 16);
      g.textAlign = 'center'; g.fillText(label, cx, h - 4);
    };
    gauge(half * 0.36, S.roll, S.maxR, 'SCHRÄGLAGE', false);
    gauge(half * 1.36, S.pitch, S.maxP, 'STEIGUNG', true);
    // Warnung per Ansage, höchstens alle 20 Sekunden
    const worst = Math.max(Math.abs(S.roll || 0), Math.abs(S.pitch || 0));
    if(worst >= TILT_DANGER && Date.now() - S.tiltSaid > 20000){ S.tiltSaid = Date.now(); say(`Achtung, ${Math.abs(S.roll || 0) >= TILT_DANGER ? 'Schräglage' : 'Steigung'} ${Math.round(worst)} Grad`); }
  }
  function showIncl(){
    $('incl').hidden = !CFG.incl; $('bIncl').classList.toggle('on', CFG.incl);
    if(CFG.incl) requestAnimationFrame(drawIncl);
  }
  function zeroIncl(){ CFG.incP = S.rawP; CFG.incR = S.rawR; S.roll = S.pitch = null; S.maxP = S.maxR = 0; saveSettings(); toast('Neigungsanzeige genullt'); }
  function updateHeading(){
    const p = S.pos;
    S.heading = p && p.speed != null && p.speed > 1.4 && p.heading != null ? p.heading : S.compass != null ? S.compass : p && p.heading != null ? p.heading : null;
  }
  function updateMe(){
    if(!map) return;
    if(!S.pos){ setData('me', []); setData('meacc', []); return; }
    const c = [S.pos.lon, S.pos.lat];
    setData('me', [point(c, {icon: S.heading == null ? 'me-dot' : 'me-arrow', rot: S.heading || 0})]);
    const ring = [];
    if(S.pos.acc > 12) for(let a = 0; a <= 360; a += 15) ring.push(dest(c, a, S.pos.acc));
    setData('meacc', ring.length ? [{type: 'Feature', properties: {}, geometry: {type: 'Polygon', coordinates: [ring]}}] : []);
  }
  let coordsQueued = false;
  function scheduleCoords(){ if(!coordsQueued){ coordsQueued = true; requestAnimationFrame(() => { coordsQueued = false; updateCoords(); }); } }
  function updateScale(){   // eigener Maßstabsbalken: runde Strecke, höchstens 110 px breit
    const mpp = 78271.517 * Math.cos(rad(map.getCenter().lat)) / 2 ** map.getZoom();
    const nice = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1e6, 2e6].filter(m => m / mpp <= 110).pop() || 5;
    $('scale').style.setProperty('width', (nice / mpp).toFixed(1) + 'px');
    $('scale').textContent = nice >= 1000 ? nice / 1000 + ' km' : nice + ' m';
  }
  function updateCoords(){
    if(!map) return;
    updateScale();
    const p = S.pos, c = map.getCenter();
    $('cPos').textContent = p ? Geo.format(p.lat, p.lon, CFG.fmt) : 'kein GPS';
    $('cAcc').textContent = p ? '±' + Math.round(p.acc) + ' m' : '';
    const away = !p || dist([p.lon, p.lat], [c.lng, c.lat]) > Math.max(15, p.acc);
    $('cCenterRow').hidden = !away;
    if(away){
      $('cCenter').textContent = Geo.format(c.lat, c.lng, CFG.fmt);
      $('cRel').textContent = p ? `${fmtDist(dist([p.lon, p.lat], [c.lng, c.lat]))} · ${Math.round(bearing([p.lon, p.lat], [c.lng, c.lat]))}°` : '';
    }
  }
  function updateDash(){
    const box = $('dash');
    if(!box.children.length){
      CFG.dash.forEach((_, i) => box.append(el('button', {class: 'field', onclick: () => cycleField(i)}, el('div', {class: 'lbl'}), el('div', {}, el('span', {class: 'val'}), el('span', {class: 'unit'})))));
    }
    CFG.dash.forEach((k, i) => {
      const m = METRICS[k], f = box.children[i];
      f.children[0].textContent = m.l;
      f.children[1].children[0].textContent = m.v();
      f.children[1].children[1].textContent = typeof m.u === 'function' ? m.u() : m.u;
    });
  }
  function cycleField(i){
    const keys = Object.keys(METRICS);
    let k = keys.indexOf(CFG.dash[i]);
    do{ k = (k + 1) % keys.length; }while(CFG.dash.includes(keys[k]));
    CFG.dash[i] = keys[k]; saveSettings(); updateDash();
  }
  function showFollow(){
    $('bLocate').classList.toggle('on', S.follow > 0);
    $('cross').hidden = S.follow > 0;   // beim Mitführen sitzt der eigene Pfeil in der Mitte
    $('locUse').setAttribute('href', S.follow === 2 ? '#i-arrow' : '#i-locate');
  }
  function flyTo(lat, lon, zoom){
    S.follow = 0; showFollow();
    map.easeTo({center: [lon, lat], zoom: Math.max(map.getZoom(), zoom || 14), duration: 700});
  }

  /* ---------- UTM-Gitter und Entfernungsringe ---------- */
  function updateGrid(){
    if(!map) return;
    if(!CFG.grid){ setData('grid', []); return; }
    const z = map.getZoom(), b = map.getBounds(), c = map.getCenter();
    const mpp = 78271.517 * Math.cos(rad(c.lat)) / 2 ** z;
    const step = [100, 1000, 10000, 100000].find(s => s / mpp >= 45);
    const W = b.getWest(), E = b.getEast(), So = Math.max(-80, b.getSouth()), No = Math.min(84, b.getNorth());
    const z1 = Math.floor((W + 180) / 6) + 1, z2 = Math.floor((E + 180) / 6) + 1, feats = [];
    if(!step || z2 - z1 > 2 || So >= No){ setData('grid', []); return; }
    const south = c.lat < 0, lab = v => step >= 10000 ? String(Math.round(v / 1000)) : step === 1000 ? String(Math.floor(v / 1000) % 100).padStart(2, '0') : String(Math.floor(v / 100) % 1000).padStart(3, '0');
    for(let zone = z1; zone <= z2; zone++){
      const lo = Math.max(W, zone * 6 - 186), hi = Math.min(E, zone * 6 - 180);
      if(lo >= hi) continue;
      let e0 = Infinity, e1 = -Infinity, n0 = Infinity, n1 = -Infinity;
      for(let i = 0; i <= 4; i++) for(let j = 0; j <= 4; j++){
        const u = Geo.toUtm(So + (No - So) * i / 4, lo + (hi - lo) * j / 4, zone), n = south && u.n < 5e6 ? u.n + 1e7 : u.n;
        e0 = Math.min(e0, u.e); e1 = Math.max(e1, u.e); n0 = Math.min(n0, n); n1 = Math.max(n1, n);
      }
      if((e1 - e0) / step > 70 || (n1 - n0) / step > 70) continue;
      const inside = ll => ll.lon >= lo - 1e-9 && ll.lon <= hi + 1e-9;
      for(let e = Math.ceil(e0 / step) * step; e <= e1; e += step){
        const pts = [];
        for(let k = 0; k <= 16; k++){ const ll = Geo.fromUtm(zone, e, n0 + (n1 - n0) * k / 16, south); if(inside(ll)) pts.push([ll.lon, ll.lat]); }
        if(pts.length > 1) feats.push(line(pts, {major: e % (step * 10) === 0 ? 1 : 0}));
        const ll = Geo.fromUtm(zone, e, n0 + (n1 - n0) * 0.7, south);
        if(inside(ll)) feats.push(point([ll.lon, ll.lat], {t: lab(e)}));
      }
      for(let n = Math.ceil(n0 / step) * step; n <= n1; n += step){
        const pts = [];
        for(let k = 0; k <= 16; k++){ const ll = Geo.fromUtm(zone, e0 + (e1 - e0) * k / 16, n, south); if(inside(ll)) pts.push([ll.lon, ll.lat]); }
        if(pts.length > 1) feats.push(line(pts, {major: n % (step * 10) === 0 ? 1 : 0}));
        const ll = Geo.fromUtm(zone, e0 + (e1 - e0) * 0.07, n, south);
        if(inside(ll)) feats.push(point([ll.lon, ll.lat], {t: lab(n)}));
      }
    }
    setData('grid', feats);
  }
  function updateRings(){
    if(!map) return;
    if(!CFG.rings || !S.pos){ setData('rings', []); return; }
    const mpp = 78271.517 * Math.cos(rad(S.pos.lat)) / 2 ** map.getZoom();
    const r = [25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000].find(x => x / mpp >= 70) || 100000;
    const c = [S.pos.lon, S.pos.lat], feats = [];
    for(const k of [1, 2, 3]){
      const ring = [];
      for(let a = 0; a <= 360; a += 6) ring.push(dest(c, a, r * k));
      feats.push(line(ring), point(dest(c, 0, r * k), {t: fmtDist(r * k)}));
    }
    setData('rings', feats);
  }

  /* ---------- Blatt (Bereiche und Details) ---------- */
  let stack = [];
  function openSheet(title, build, {root = false, tab} = {}){
    if(root) stack = [];
    stack.push({title, build, tab: tab || (stack[0] && stack[0].tab) || 'map'});
    renderSheet();
  }
  function renderSheet(){
    const top = stack[stack.length - 1], sheet = $('sheet');
    if(!top){ sheet.hidden = true; setTab('map'); return; }
    sheet.hidden = false;
    $('sheetTitle').textContent = top.title;
    $('sheetBack').hidden = stack.length < 2;
    const body = $('sheetBody'), scroll = body.scrollTop;
    body.replaceChildren();
    top.build(body);
    body.scrollTop = top.keepScroll ? scroll : 0; top.keepScroll = true;
    setTab(top.tab);
  }
  const refresh = () => { if(stack.length) renderSheet(); };
  function closeSheet(){ stack = []; renderSheet(); }
  function popSheet(){ stack.pop(); if(stack.length) stack[stack.length - 1].keepScroll = false; renderSheet(); }
  function setTab(name){ for(const b of $('tabs').children) b.classList.toggle('on', b.dataset.tab === name); }
  const TABS = {discover: () => openSheet('Entdecken', discoverSheet, {root: true, tab: 'discover'}), route: () => openSheet('Route', routeSheet, {root: true, tab: 'route'}),
    tours: () => openSheet('Touren & Wegpunkte', toursSheet, {root: true, tab: 'tours'}), more: () => openSheet('Mehr', moreSheet, {root: true, tab: 'more'}), map: closeSheet};
  window.offBack = () => {
    if(!$('results').hidden){ $('results').hidden = true; return true; }
    if(stack.length){ popSheet(); return true; }
    if(S.measure){ endMeasure(); return true; }
    return false;
  };

  /* ---------- Karten und Ebenen ---------- */
  function layersSheet(body){
    const thumbs = el('div', {class: 'thumbs'});
    for(const [id, name, cls] of [['vec', 'Topo', 't-vec'], ['otm', 'OpenTopoMap', 't-otm'], ['sat', 'Satellit', 't-sat']]){
      thumbs.append(el('button', {class: 'thumb' + (CFG.base === id ? ' on' : ''), onclick: () => { CFG.base = id; saveSettings(); applyLayers(); refresh(); }}, el('i', {class: cls}), name));
    }
    const set = k => v => { CFG[k] = v; saveSettings(); applyLayers(); updateGrid(); updateRings(); };
    body.append(h3('Karte'), thumbs,
      h3('Ebenen'), el('div', {class: 'rows'},
        toggleRow('Höhenlinien', 'aus Höhendaten berechnet, 10–100 m', CFG.contours, set('contours')),
        toggleRow('Schummerung', 'Geländerelief mit Schattierung', CFG.hillshade, set('hillshade')),
        toggleRow('Fahrwege hervorheben', 'Feld- und Waldwege orange hinterlegt', CFG.trackglow, set('trackglow')),
        toggleRow('UTM-Gitter', 'Meldegitter 100 m bis 100 km, je nach Zoom', CFG.grid, set('grid')),
        toggleRow('Entfernungsringe', 'drei Ringe um den eigenen Standort', CFG.rings, set('rings'))),
      h3('Darstellung'), seg([['night', 'Nacht'], ['day', 'Tag']], CFG.theme, v => { CFG.theme = v; saveSettings(); setTheme(); }),
      el('div', {class: 'rows'}, toggleRow('Rotlicht', 'alles in Rot, schont die Nachtsicht', CFG.red, v => { CFG.red = v; saveSettings(); $('redlight').hidden = !v; })),
      el('p', {class: 'note', text: 'Angesehene Kartenausschnitte bleiben auf dem Gerät gespeichert und stehen auch ohne Netz zur Verfügung.'}));
  }

  /* ---------- Suche: Koordinaten werden auf dem Gerät gelesen, nur Ortsnamen gehen an die Suche ---------- */
  async function search(){
    const q = $('q').value.trim(), list = $('results');
    if(!q) return;
    const ll = Geo.parse(q);
    if(ll){ list.hidden = true; $('q').blur(); flyTo(ll.lat, ll.lon, 14); pointSheet({lat: ll.lat, lon: ll.lon, name: q.toUpperCase()}); return; }
    list.replaceChildren(el('li', {class: 'dim', text: offline() ? 'Offline-Modus: nur Koordinaten möglich.' : 'Suche …'})); list.hidden = false;
    if(offline()) return;
    try{
      const c = map.getCenter();
      const r = await api(`${API.photon}/api/?q=${encodeURIComponent(q.slice(0, 120))}&limit=7&lang=de&lat=${c.lat.toFixed(1)}&lon=${c.lng.toFixed(1)}`, {max: 1e6});
      const feats = r.json && Array.isArray(r.json.features) ? r.json.features.slice(0, 7) : [];
      list.replaceChildren();
      for(const f of feats){
        const g = f && f.geometry && f.geometry.coordinates, p = (f && f.properties) || {};
        if(!Array.isArray(g) || !num(g[1], -90, 90) || !num(g[0], -180, 180)) continue;
        const name = str(p.name, 80) || str(p.street, 80) || 'Ort', sub = [p.city, p.county, p.state, p.country].map(x => str(x, 40)).filter(x => x && x !== name).slice(0, 3).join(', ');
        list.append(el('li', {onclick: () => { list.hidden = true; $('q').blur(); flyTo(g[1], g[0], 14); pointSheet({lat: g[1], lon: g[0], name}); }}, name, el('small', {text: sub})));
      }
      if(!list.children.length) list.append(el('li', {class: 'dim', text: 'Nichts gefunden.'}));
    }catch(e){ list.replaceChildren(el('li', {class: 'dim', text: 'Suche nicht erreichbar.'})); }
  }

  /* ---------- Punkt auf der Karte: Koordinaten in allen Formaten, Aktionen ---------- */
  function pointSheet(p, opts = {}){
    openSheet(p.name || 'Punkt', body => {
      const here = [p.lon, p.lat], kv = el('dl', {class: 'kv'});
      const row = (k, v) => kv.append(el('dt', {text: k}), el('dd', {text: v}));
      row('MGRS', Geo.format(p.lat, p.lon, 'mgrs')); row('UTM', Geo.format(p.lat, p.lon, 'utm')); row('Dezimal', Geo.format(p.lat, p.lon, 'dd')); row('GMS', Geo.format(p.lat, p.lon, 'dms'));
      const eleDd = el('dd', {text: '…'}); kv.append(el('dt', {text: 'Höhe'}), eleDd);
      elevation(p.lat, p.lon).then(e => { eleDd.textContent = e == null ? (num(p.ele, -500, 9000) ? Math.round(p.ele) + ' m' : '–') : Math.round(e) + ' m'; });
      if(S.pos){ const me = [S.pos.lon, S.pos.lat], b = bearing(me, here); row('Von mir', `${fmtDist(dist(me, here))} · ${Math.round(b)}° ${cardinal(b)} · ${mils(b)}‰`); }
      const sun = Geo.sun(p.lat, p.lon, new Date()), hm = d => d.toLocaleTimeString('de-DE', {hour: '2-digit', minute: '2-digit'});
      if(sun) row('Sonne', `auf ${hm(sun.rise)} · unter ${hm(sun.set)}`);
      if(p.tags && p.tags.length) for(const [k, v] of p.tags) row(k, v);
      body.append(kv, el('div', {class: 'btns'},
        btn('Route hierher', () => { routeTo(p); }, 'pri', 'route'),
        btn('Peilung', () => { S.bearing = {lat: p.lat, lon: p.lon, name: p.name || 'Ziel'}; drawBearing(); closeSheet(); }, '', 'target'),
        opts.wpt ? btn('Löschen', () => { S.wpts = S.wpts.filter(w => w.id !== opts.wpt); save('wpts', S.wpts); drawWpts(); popSheet(); }, 'danger', 'trash')
          : btn('Wegpunkt', () => wptSheet(p), '', 'pin')),
        el('div', {class: 'btns'},
          btn('Zwischenziel', () => { addRoutePoint(p, true); }, '', 'plus'),
          btn('Kopieren', () => { nat('copy', Geo.format(p.lat, p.lon, CFG.fmt)); toast('Koordinaten kopiert'); }),
          btn('Teilen', () => nat('share', `${p.name ? p.name + ': ' : ''}${Geo.format(p.lat, p.lon, 'mgrs')} · geo:${p.lat.toFixed(5)},${p.lon.toFixed(5)}`), '', 'share')));
    }, {root: !opts.push});
  }
  let lastPress = 0;
  function longPress(ll){
    if(Date.now() - lastPress < 900 || S.measure) return;
    lastPress = Date.now();
    pointSheet({lat: ll.lat, lon: ll.lng, name: 'Kartenpunkt'});
  }
  function onMapClick(e){
    if(S.measure){ S.measure.push([e.lngLat.lng, e.lngLat.lat]); drawMeasure(); return; }
    const box = [[e.point.x - 16, e.point.y - 16], [e.point.x + 16, e.point.y + 16]];
    const hit = map.queryRenderedFeatures(box, {layers: ['wpt', 'poi'].filter(id => map.getLayer(id))})[0];
    if(!hit) return;
    if(hit.layer.id === 'wpt'){ const w = S.wpts.find(x => x.id === hit.properties.id); if(w) pointSheet(w, {wpt: w.id}); }
    else{ const p = S.poi.find(x => x.id === hit.properties.id); if(p) pointSheet(p); }
  }

  /* ---------- Wegpunkte ---------- */
  function readWpts(){
    const raw = load('wpts', []);
    return (Array.isArray(raw) ? raw : []).filter(w => w && num(w.lat, -90, 90) && num(w.lon, -180, 180)).slice(0, 5000)
      .map(w => ({id: str(w.id, 24) || uid(), name: str(w.name, 80) || 'Wegpunkt', lat: w.lat, lon: w.lon, ele: num(w.ele, -500, 9000) ? w.ele : null, sym: SYMS[w.sym] ? w.sym : 'flag', t: num(w.t, 0, 1e14) ? w.t : 0}));
  }
  function drawWpts(){ setData('wpt', S.wpts.map(w => point([w.lon, w.lat], {id: w.id, name: w.name, sym: w.sym}))); }
  function wptSheet(p){
    let sym = 'flag';
    openSheet('Wegpunkt speichern', body => {
      const name = el('input', {class: 'in', type: 'text', maxlength: 60, value: p.name && p.name !== 'Kartenpunkt' ? p.name : 'WP ' + String(S.wpts.length + 1).padStart(3, '0'), 'aria-label': 'Name'});
      const chips = el('div', {class: 'chips'});
      for(const [k, [label, color]] of Object.entries(SYMS)) chips.append(el('button', {class: 'chip' + (k === sym ? ' on' : ''), onclick: e => { sym = k; for(const c of chips.children) c.classList.remove('on'); e.currentTarget.classList.add('on'); }},
        el('span', {class: 'dot', style: {background: color}}), label));
      body.append(el('p', {class: 'mono', text: Geo.format(p.lat, p.lon, CFG.fmt)}), name, chips,
        btn('Speichern', () => { S.wpts.push({id: uid(), name: name.value.trim().slice(0, 60) || 'Wegpunkt', lat: p.lat, lon: p.lon, ele: null, sym, t: Date.now()}); save('wpts', S.wpts); drawWpts(); toast('Wegpunkt gespeichert'); closeSheet(); }, 'pri'));
    });
  }

  /* ---------- Messen: Strecke und Peilung ---------- */
  function startMeasure(){ S.measure = []; $('measureBar').hidden = false; $('bMeasure').classList.add('on'); closeSheet(); drawMeasure(); toast('Punkte auf der Karte antippen'); }
  function endMeasure(){ S.measure = null; $('measureBar').hidden = true; $('bMeasure').classList.remove('on'); drawMeasure(); }
  function drawMeasure(){
    const m = S.measure || [];
    setData('measure', (m.length > 1 ? [line(m)] : []).concat(m.map(c => point(c))));
    $('mDist').textContent = fmtDist(Geo.length(m));
    if(m.length > 1){ const b = bearing(m[m.length - 2], m[m.length - 1]); $('mBrg').textContent = `${Math.round(b)}° ${mils(b)}‰`; }else $('mBrg').textContent = '–';
  }

  /* ---------- Peilung zu einem Ziel (Luftlinie mit Richtungspfeil) ---------- */
  function drawBearing(){
    const b = S.bearing;
    setData('bearing', b && S.pos ? [line([[S.pos.lon, S.pos.lat], [b.lon, b.lat]])] : []);
    updateBearingChip();
  }
  function updateBearingChip(){
    const b = S.bearing;
    $('bearingChip').hidden = !b;
    if(!b) return;
    if(!S.pos){ $('bText').textContent = b.name + ' · kein GPS'; return; }
    const me = [S.pos.lon, S.pos.lat], brg = bearing(me, [b.lon, b.lat]);
    $('bText').textContent = `${fmtDist(dist(me, [b.lon, b.lat]))} · ${Math.round(brg)}° · ${mils(brg)}‰`;
    $('bArrow').style.setProperty('transform', `rotate(${brg - (S.heading || 0)}deg)`);
  }

  /* ---------- Entdecken: Camping, Wasser, Aussicht … aus OpenStreetMap (Overpass) ---------- */
  const TAG_LABELS = {fee: 'Gebühr', access: 'Zugang', drinking_water: 'Trinkwasser', toilets: 'Toiletten', shower: 'Dusche', power_supply: 'Strom', tents: 'Zelte', caravans: 'Wohnmobile',
    backcountry: 'Naturlagerplatz', openfire: 'Offenes Feuer', fireplace: 'Feuerstelle', capacity: 'Plätze', opening_hours: 'Geöffnet', reservation: 'Reservierung', dog: 'Hunde', ele: 'Höhe (OSM)',
    shelter_type: 'Art', surface: 'Belag', tracktype: 'Wegezustand', website: 'Website', description: 'Beschreibung', operator: 'Betreiber'};
  const YESNO = {yes: 'ja', no: 'nein', private: 'privat', permissive: 'geduldet', customers: 'nur Gäste', required: 'nötig', recommended: 'empfohlen'};
  function catOf(t){
    if(t.tourism === 'camp_site' || t.tourism === 'camp_pitch') return 'camp';
    if(t.tourism === 'caravan_site') return 'caravan';
    if(t.tourism === 'wilderness_hut' || t.tourism === 'alpine_hut' || t.amenity === 'shelter') return 'hut';
    if(t.amenity === 'drinking_water' || t.natural === 'spring' || t.amenity === 'water_point') return 'water';
    if(t.tourism === 'viewpoint') return 'view';
    if(t.leisure === 'firepit' || t.tourism === 'picnic_site' || t.amenity === 'bbq') return 'fire';
    if(t.amenity === 'fuel' || t.amenity === 'sanitary_dump_station' || t.amenity === 'shower') return 'supply';
    if(t.ford || t['4wd_only'] || t.sport) return 'offroad';
    return null;
  }
  const QUERIES = {
    camp: 'nwr[tourism~"^(camp_site|camp_pitch)$"]', caravan: 'nwr[tourism=caravan_site]',
    hut: 'nwr[tourism~"^(wilderness_hut|alpine_hut)$"];nwr[amenity=shelter][shelter_type!=public_transport]',
    water: 'node[amenity~"^(drinking_water|water_point)$"];node[natural=spring]', view: 'node[tourism=viewpoint]',
    fire: 'nwr[leisure=firepit];nwr[tourism=picnic_site];node[amenity=bbq]', supply: 'nwr[amenity~"^(fuel|sanitary_dump_station|shower)$"]',
    offroad: 'node[ford~"^(yes|stepping_stones)$"];way[highway=track]["4wd_only"=yes];nwr[sport~"motocross|4wd|off_road"]'
  };
  const KIND = {camp_site: 'Campingplatz', camp_pitch: 'Zeltplatz', caravan_site: 'Wohnmobilstellplatz', wilderness_hut: 'Schutzhütte', alpine_hut: 'Berghütte', shelter: 'Unterstand',
    drinking_water: 'Trinkwasser', water_point: 'Wasserzapfstelle', spring: 'Quelle', viewpoint: 'Aussichtspunkt', firepit: 'Feuerstelle', picnic_site: 'Picknickplatz', bbq: 'Grillplatz',
    fuel: 'Tankstelle', sanitary_dump_station: 'Entsorgungsstation', shower: 'Dusche'};
  async function findPoi(){
    if(S.poiBusy || !S.poiCats.size) return;
    const b = map.getBounds();
    if(dist([b.getWest(), b.getSouth()], [b.getEast(), b.getNorth()]) > 150000){ toast('Bitte näher heranzoomen (höchstens etwa 100 km)'); return; }
    const box = `(${b.getSouth().toFixed(3)},${b.getWest().toFixed(3)},${b.getNorth().toFixed(3)},${b.getEast().toFixed(3)})`;
    const parts = [...S.poiCats].flatMap(c => QUERIES[c].split(';')).map(q => q + box + ';').join('');
    S.poiBusy = true; refresh();
    try{
      const r = await api(API.overpass, {method: 'POST', timeout: 28000, max: 6e6, headers: {'Content-Type': 'application/x-www-form-urlencoded'},
        body: 'data=' + encodeURIComponent(`[out:json][timeout:25];(${parts});out center tags 500;`)});
      if(!r.json || !Array.isArray(r.json.elements)) throw new Error('Antwort');
      const out = [];
      for(const e of r.json.elements.slice(0, 500)){
        const t = e && e.tags && typeof e.tags === 'object' ? e.tags : null, c = e && (e.center || e);
        if(!t || !c || !num(c.lat, -90, 90) || !num(c.lon, -180, 180)) continue;
        const cat = catOf(t);
        if(!cat || !S.poiCats.has(cat)) continue;
        const kind = KIND[t.tourism] || KIND[t.amenity] || KIND[t.natural] || KIND[t.leisure] || (t.ford ? 'Furt' : cat === 'offroad' ? 'Offroad-Strecke' : CATS[cat].name);
        const tags = [['Art', kind]];
        for(const k of Object.keys(TAG_LABELS)) if(typeof t[k] === 'string' && t[k]) tags.push([TAG_LABELS[k], YESNO[t[k]] || t[k].slice(0, k === 'description' ? 300 : 120)]);
        out.push({id: String(e.type).slice(0, 1) + String(e.id).slice(0, 14), cat, lat: c.lat, lon: c.lon, name: str(t.name, 80) || kind, label: str(t.name, 80), kind, tags});
      }
      S.poi = out; drawPoi();
      toast(out.length ? out.length + ' Orte gefunden' : 'Hier nichts gefunden');
    }catch(e){ toast(offline() ? 'Offline-Modus: keine Abfrage möglich' : 'Abfrage fehlgeschlagen. Später erneut versuchen.'); }
    S.poiBusy = false; refresh();
  }
  function drawPoi(){   // bei Gedränge gewinnt die wichtigere Art: Lagerplätze vor Wasserstellen
    const rank = Object.keys(CATS);
    setData('poi', S.poi.map(p => point([p.lon, p.lat], {id: p.id, cat: p.cat, label: p.label || '', rank: rank.indexOf(p.cat) + (p.label ? 0 : 0.5)})));
  }
  function discoverSheet(body){
    const chips = el('div', {class: 'chips'});
    for(const [k, c] of Object.entries(CATS)) chips.append(el('button', {class: 'chip' + (S.poiCats.has(k) ? ' on' : ''), onclick: e => {
      if(S.poiCats.has(k)) S.poiCats.delete(k); else S.poiCats.add(k);
      e.currentTarget.classList.toggle('on', S.poiCats.has(k));
    }}, el('span', {class: 'dot', style: {background: c.color}}), c.name));
    body.append(chips, el('div', {class: 'btns'}, btn(S.poiBusy ? 'Suche läuft …' : 'Im Kartenausschnitt suchen', findPoi, 'pri', 'search'),
      S.poi.length ? btn('Leeren', () => { S.poi = []; drawPoi(); refresh(); }) : null));
    if(S.poi.length){
      const ref = S.pos ? [S.pos.lon, S.pos.lat] : [map.getCenter().lng, map.getCenter().lat];
      const rows = el('div', {class: 'rows'});
      for(const p of S.poi.map(p => [dist(ref, [p.lon, p.lat]), p]).sort((a, b) => a[0] - b[0]).slice(0, 60)){
        rows.append(el('button', {class: 'rowi', onclick: () => { flyTo(p[1].lat, p[1].lon, 14); pointSheet(p[1], {push: true}); }},
          el('span', {class: 'badge', style: {background: CATS[p[1].cat].color}}, icon('pin')),
          el('span', {class: 'grow'}, el('div', {class: 't', text: p[1].name}), el('div', {class: 's', text: p[1].kind})), el('span', {class: 'mono', text: fmtDist(p[0])})));
      }
      body.append(h3(S.pos ? 'Nächste zu mir' : 'Nächste zur Kartenmitte'), rows);
    }
    body.append(el('p', {class: 'warn', text: 'Freies Campen und das Befahren von Wald- und Feldwegen sind in Deutschland und vielen Nachbarländern nur mit Erlaubnis zulässig. Beschilderung, Schranken und Schutzgebiete (grün gestrichelt) beachten.'}),
      el('p', {class: 'note', text: 'Die Abfrage schickt nur den sichtbaren Kartenausschnitt an overpass-api.de, nie deinen Standort.'}));
  }

  /* ---------- Route ---------- */
  const MODES = {
    offroad: {name: '4×4 Offroad', costing: 'auto', opts: {use_tracks: 1, use_highways: 0, use_tolls: 0, use_living_streets: 0.3}, foot: false},
    scenic: {name: 'Landstraße', costing: 'auto', opts: {use_highways: 0, use_tolls: 0, use_tracks: 0.2}, foot: false},
    fast: {name: 'Schnell', costing: 'auto', opts: {}, foot: false},
    foot: {name: 'Zu Fuß', costing: 'pedestrian', opts: {max_hiking_difficulty: 4, use_tracks: 0.8}, foot: true},
    line: {name: 'Luftlinie', costing: null, foot: false}
  };
  const pointName = p => p.me ? 'Mein Standort' : p.name || Geo.format(p.lat, p.lon, CFG.fmt);
  function resolved(){   // „Mein Standort“ durch die aktuelle Position ersetzen
    return S.route.pts.map(p => p.me ? (S.pos ? {lat: S.pos.lat, lon: S.pos.lon} : null) : p);
  }
  function routeTo(p){
    S.route.pts = [{me: true}, {lat: p.lat, lon: p.lon, name: p.name}];
    S.route.result = null;
    TABS.route(); computeRoute();
  }
  function addRoutePoint(p, via){
    const r = S.route, q = {lat: p.lat, lon: p.lon, name: p.name};
    if(!r.pts.length) r.pts.push({me: true});
    if(via && r.pts.length > 1) r.pts.splice(r.pts.length - 1, 0, q); else r.pts.push(q);
    r.result = null;
    TABS.route(); computeRoute();
  }
  async function computeRoute(){
    const r = S.route, pts = resolved();
    r.error = ''; r.result = null; drawRoute();
    if(pts.length < 2){ refresh(); return; }
    if(pts.includes(null)){ r.error = 'Noch kein GPS-Standort. Startpunkt auf der Karte wählen oder auf GPS warten.'; refresh(); return; }
    const mode = MODES[CFG.mode];
    if(!mode.costing){
      const coords = pts.map(p => [p.lon, p.lat]);
      r.result = {coords, man: null, dist: Geo.length(coords), time: null, mode: CFG.mode};
      drawRoute(); fitRoute(); refresh(); return;
    }
    if(offline()){ r.error = 'Offline-Modus: nur Luftlinie möglich.'; refresh(); return; }
    r.busy = true; refresh();
    try{
      const body = {locations: pts.map((p, i) => ({lat: p.lat, lon: p.lon, type: i === 0 || i === pts.length - 1 ? 'break' : 'through'})),
        costing: mode.costing, costing_options: {[mode.costing]: mode.opts}, units: 'kilometers', language: 'de-DE'};
      const res = await api(API.routing + '/route?json=' + encodeURIComponent(JSON.stringify(body)), {max: 3e7, timeout: 25000});
      r.result = buildRoute(res.json);
      if(!r.result) r.error = res.json && typeof res.json.error === 'string' ? 'Keine Route gefunden. Punkte näher an befahrbare Wege setzen.' : 'Routing nicht erreichbar.';
    }catch(e){ r.error = 'Routing nicht erreichbar.'; }
    r.busy = false;
    drawRoute(); if(r.result) fitRoute(); refresh();
  }
  /** Antwort des Routing-Dienstes als fremde Daten prüfen: Typen, Wertebereiche, Mengen. */
  function buildRoute(j){
    const legs = j && j.trip && Array.isArray(j.trip.legs) ? j.trip.legs.slice(0, 50) : null;
    if(!legs || !legs.length) return null;
    const coords = [], man = [];
    for(const leg of legs){
      if(typeof leg.shape !== 'string' || leg.shape.length > 4e6) return null;
      const off = coords.length, shape = Geo.decode6(leg.shape);
      for(const c of shape){ if(!num(c[0], -180, 180) || !num(c[1], -90, 90)) return null; coords.push(c); }
      for(const m of (Array.isArray(leg.maneuvers) ? leg.maneuvers : []).slice(0, 2000)){
        if(!num(m.begin_shape_index, 0, shape.length - 1)) continue;
        man.push({i: off + m.begin_shape_index, text: str(m.instruction, 200), say: str(m.verbal_pre_transition_instruction, 240) || str(m.instruction, 200), type: num(m.type, 0, 50) ? m.type : 0});
      }
    }
    if(coords.length < 2 || coords.length > 400000) return null;
    const sum = j.trip.summary || {};
    return {coords, man, dist: num(sum.length, 0, 1e5) ? sum.length * 1000 : Geo.length(coords), time: num(sum.time, 0, 1e7) ? sum.time : null, mode: CFG.mode};
  }
  function drawRoute(){
    const r = S.nav || S.route.result;
    setData('route', r ? [line(r.coords)] : []);
    const pts = S.nav ? [] : resolved().filter(Boolean);
    setData('routept', pts.map((p, i) => point([p.lon, p.lat], {kind: i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'via', t: i === 0 ? 'S' : i === pts.length - 1 ? 'Z' : String(i)})));
  }
  function fitTo(coords){
    const b = new maplibregl.LngLatBounds();
    for(const c of coords) b.extend(c);
    S.follow = 0; showFollow();
    const landscape = innerWidth > innerHeight && innerWidth >= 640;
    const sheet = $('sheet').hidden ? 0 : $('sheet').offsetHeight;
    map.fitBounds(b, {padding: landscape ? {top: 60, bottom: 60, left: sheet ? 430 : 40, right: 70} : {top: 140, bottom: sheet + 100, left: 40, right: 70}, maxZoom: 16, duration: 600});
  }
  const fitRoute = () => S.route.result && fitTo(S.route.result.coords);
  function makeLoop(){
    const r = S.route, first = r.pts[0] && !r.pts[0].me ? r.pts[0] : S.pos ? {lat: S.pos.lat, lon: S.pos.lon} : mapCenter();
    const start = [first.lon, first.lat], rr = r.loop * 1000 / 6.75, theta = (r.variant++ * 77 + 20) % 360;
    const c = dest(start, theta, rr), a = dest(c, theta + 60, rr), b = dest(c, theta - 60, rr);
    const home = r.pts[0] && r.pts[0].me && S.pos ? {me: true} : {lat: first.lat, lon: first.lon, name: 'Start'};
    r.pts = [home, {lat: a[1], lon: a[0], name: 'Rundtour 1'}, {lat: b[1], lon: b[0], name: 'Rundtour 2'}, home.me ? {lat: S.pos.lat, lon: S.pos.lon, name: 'Zurück zum Start'} : Object.assign({}, home)];
    if(CFG.mode === 'line'){ CFG.mode = 'offroad'; saveSettings(); }
    computeRoute();
  }
  function routeSheet(body){
    const r = S.route;
    const chips = el('div', {class: 'chips'});
    for(const [k, m] of Object.entries(MODES)) chips.append(el('button', {class: 'chip' + (CFG.mode === k ? ' on' : ''), text: m.name, onclick: () => { CFG.mode = k; saveSettings(); computeRoute(); refresh(); }}));
    body.append(chips);
    if(r.busy) body.append(el('p', {class: 'note', text: 'Route wird berechnet …'}));
    if(r.error) body.append(el('p', {class: 'warn', text: r.error}));
    const res = r.result;
    if(res){
      body.append(el('div', {class: 'stats'},
        el('div', {}, el('div', {class: 'lbl', text: 'Strecke'}), el('div', {class: 'val', text: fmtDist(res.dist)})),
        el('div', {}, el('div', {class: 'lbl', text: 'Dauer'}), el('div', {class: 'val', text: res.time ? fmtDur(res.time) : '–'})),
        el('div', {}, el('div', {class: 'lbl', text: 'Art'}), el('div', {class: 'val', text: MODES[res.mode].name.split(' ')[0]})),
        el('div', {}, el('div', {class: 'lbl', text: 'Abbiegen'}), el('div', {class: 'val', text: res.man ? String(res.man.length) : '–'}))),
        el('div', {class: 'btns'}, btn('Starten', () => startNav(res, 'Route'), 'pri', 'arrow'),
          btn('Speichern', () => { saveTour({name: 'Route ' + new Date().toLocaleDateString('de-DE'), kind: 'route', pts: res.coords.map(c => [c[0], c[1], null, null])}); toast('Als Tour gespeichert'); }),
          btn('GPX', () => nat('saveFile', 'route.gpx', Geo.gpx([{name: 'Route', kind: 'route', pts: res.coords}], [])), '', 'share')),
        ...profileBlock(res.coords));
      if(res.mode === 'offroad') body.append(el('p', {class: 'note', text: 'Offroad bevorzugt unbefestigte Wege, die laut OpenStreetMap für Kfz frei sind. Sperrungen vor Ort gehen immer vor.'}));
    }
    body.append(h3('Wegpunkte der Route'));
    if(r.pts.length){
      const rows = el('div', {class: 'rows'});
      r.pts.forEach((p, i) => rows.append(el('div', {class: 'rowi'},
        el('span', {class: 'badge', style: {background: i === 0 ? '#2e7d32' : i === r.pts.length - 1 ? '#c62828' : '#0b2a4a'}, text: i === 0 ? 'S' : i === r.pts.length - 1 ? 'Z' : String(i)}),
        el('span', {class: 'grow'}, el('div', {class: 't', text: pointName(p)})),
        el('button', {class: 'ib', 'aria-label': 'Punkt entfernen', onclick: () => { r.pts.splice(i, 1); computeRoute(); }}, icon('x')))));
      body.append(rows);
    }else body.append(el('p', {class: 'note', text: 'Ziel wählen: Karte lang drücken, einen Ort suchen oder die Kartenmitte hinzufügen. Start ist dein Standort.'}));
    body.append(el('div', {class: 'btns'}, btn('Kartenmitte hinzufügen', () => { const c = mapCenter(); addRoutePoint({lat: c.lat, lon: c.lon}); }, '', 'plus'),
      r.pts.length > 2 ? btn('Umkehren', () => { r.pts.reverse(); computeRoute(); }) : null, r.pts.length ? btn('Leeren', () => { r.pts = []; r.result = null; r.error = ''; drawRoute(); refresh(); }) : null));
    const km = el('input', {class: 'in', type: 'number', min: 2, max: 300, value: r.loop, inputmode: 'numeric', 'aria-label': 'Länge der Rundtour in Kilometern', onchange: e => { r.loop = Math.min(300, Math.max(2, +e.target.value || 30)); }});
    body.append(h3('Rundtour ab Start'), el('div', {class: 'btns'}, km, btn(r.variant ? 'Andere Variante' : 'Rundtour vorschlagen', makeLoop, '', 'round')),
      el('p', {class: 'note', text: 'Länge in km. Schlägt eine Schleife in wechselnder Richtung vor, passend zur gewählten Art.'}));
  }

  /* ---------- Zielführung ---------- */
  const TURN = {9: 45, 10: 90, 11: 135, 12: 180, 13: 180, 14: -135, 15: -90, 16: -45, 18: 45, 19: -45, 20: 45, 21: -45, 23: 20, 24: -20};
  function say(text){ if(CFG.voice && text) nat('speak', text); }
  function startNav(route, title){
    const cum = [0];
    for(let i = 1; i < route.coords.length; i++) cum.push(cum[i-1] + dist(route.coords[i-1], route.coords[i]));
    S.nav = {coords: route.coords, man: route.man, cum, total: cum[cum.length - 1], time: route.time, mode: route.mode, seg: 0, rest: cum[cum.length - 1], off: 0, said: {}, title, rerouting: false,
      dest: S.route.pts.length ? S.route.pts[S.route.pts.length - 1] : null};
    S.bearing = null; drawBearing();
    closeSheet(); drawRoute();
    S.follow = 2; showFollow();
    if(S.pos) map.easeTo({center: [S.pos.lon, S.pos.lat], zoom: Math.max(map.getZoom(), 15), bearing: S.heading || 0, duration: 600});
    nat('navStart', 'Zielführung', title);
    say(route.man && route.man[0] ? route.man[0].say : 'Zielführung gestartet');
    guide();
  }
  function stopNav(silent){
    if(!S.nav) return;
    S.nav = null; $('guide').hidden = true;
    nat('navStop'); nat('stopSpeaking');
    drawRoute(); if(!silent) toast('Zielführung beendet');
  }
  function guide(){
    const n = S.nav, g = $('guide');
    g.hidden = false;
    if(!S.pos){ $('gDist').textContent = '–'; $('gText').textContent = 'Warte auf GPS …'; return; }
    const me = [S.pos.lon, S.pos.lat];
    let hit = Geo.nearest(n.coords, me, Math.max(0, n.seg - 3), Math.min(n.coords.length - 1, n.seg + 60));
    if(hit.d > 60) hit = Geo.nearest(n.coords, me);
    n.seg = hit.i;
    const along = n.cum[hit.i] + (n.cum[hit.i + 1] - n.cum[hit.i]) * hit.t;
    n.rest = n.total - along;
    const limit = MODES[n.mode] && MODES[n.mode].foot ? 35 : 60;
    n.off = hit.d > Math.max(limit, S.pos.acc * 1.5) ? n.off + 1 : 0;
    const eta = n.time ? n.time * n.rest / n.total : S.pos.speed > 0.8 ? n.rest / S.pos.speed : null;
    $('gRest').textContent = `Noch ${fmtDist(n.rest)}${eta ? ' · ' + fmtDur(eta) + ' · Ankunft ' + new Date(Date.now() + eta * 1000).toLocaleTimeString('de-DE', {hour: '2-digit', minute: '2-digit'}) : ''}`;
    nat('navUpdate', 'Zielführung', `Noch ${fmtDist(n.rest)}`);
    if(n.rest < 25 && hit.d < 40){ say('Ziel erreicht'); toast('Ziel erreicht'); stopNav(true); return; }
    const icon = $('gUse'), ic = $('gIcon').firstElementChild;
    if(n.off >= 6){
      // Abseits der Route: bei berechneten Routen neu rechnen, sonst zurück zur Linie peilen
      if(n.man && n.dest && !n.rerouting && !offline()){
        n.rerouting = true; say('Route wird neu berechnet');
        S.route.pts = [{me: true}, n.dest];
        computeRoute().then(() => { if(S.nav !== n) return; if(S.route.result) startNav(S.route.result, n.title); else{ n.rerouting = false; n.off = 0; } });
      }
      const b = bearing(me, hit.p);
      icon.setAttribute('href', '#i-up'); ic.style.setProperty('transform', `rotate(${b - (S.heading || 0)}deg)`);
      $('gDist').textContent = fmtDist(hit.d); $('gText').textContent = `Abseits der Route · zurück ${Math.round(b)}° ${cardinal(b)}`;
      return;
    }
    const next = n.man && n.man.find(m => n.cum[m.i] > along + 8);
    if(next){
      const d = n.cum[next.i] - along, round = next.type === 26 || next.type === 27, done = next.type >= 4 && next.type <= 6;
      icon.setAttribute('href', round ? '#i-round' : done ? '#i-flag' : '#i-up');
      ic.style.setProperty('transform', `rotate(${round || done ? 0 : TURN[next.type] || 0}deg)`);
      $('gDist').textContent = fmtDist(d); $('gText').textContent = next.text;
      const foot = MODES[n.mode] && MODES[n.mode].foot, far = foot ? 120 : 600, near = foot ? 25 : 90;
      const stage = d < near ? 'n' : d < far ? 'f' : null, key = next.i + stage;
      if(stage && !n.said[key]){ n.said[key] = 1; say(stage === 'f' ? `In ${Math.round(d / 10) * 10} Metern: ${next.say}` : next.say); }
    }else{
      // Ohne Abbiegehinweise (Luftlinie, aufgezeichnete Tour): Richtung zum nächsten Punkt der Linie
      let k = Math.min(n.coords.length - 1, hit.i + 1);
      while(k < n.coords.length - 1 && n.cum[k] - along < 40) k++;
      const b = bearing(me, n.coords[k]);
      icon.setAttribute('href', '#i-up'); ic.style.setProperty('transform', `rotate(${b - (S.heading || 0)}deg)`);
      $('gDist').textContent = fmtDist(n.rest); $('gText').textContent = `${n.title} · Kurs ${Math.round(b)}° ${cardinal(b)} · ${mils(b)}‰`;
    }
  }
  window.offStopAll = () => { stopNav(); if(S.rec) finishRec(); };

  /* ---------- Aufzeichnung (läuft in der App weiter, auch bei ausgeschaltetem Display) ---------- */
  function startRec(){
    if(S.rec) return;
    nat('recStart');
    S.rec = {pts: [], dist: 0, asc: 0, ref: null};
    showRec(); toast('Aufzeichnung gestartet');
  }
  function syncRec(){
    if(!S.rec) return;
    let add = [];
    try{ add = JSON.parse(nat('recPoints', S.rec.pts.length) || '[]'); }catch(e){}
    for(const p of Array.isArray(add) ? add : []){
      if(!Array.isArray(p) || !num(p[0], -90, 90) || !num(p[1], -180, 180)) continue;
      const q = [p[1], p[0], num(p[2], -500, 9000) ? p[2] : null, num(p[3], 0, 1e14) ? p[3] : Date.now()], r = S.rec;
      if(r.pts.length) r.dist += dist(r.pts[r.pts.length - 1], q);
      if(q[2] != null){ if(r.ref == null) r.ref = q[2]; else if(q[2] - r.ref > 5){ r.asc += q[2] - r.ref; r.ref = q[2]; }else if(r.ref - q[2] > 5) r.ref = q[2]; }
      r.pts.push(q);
    }
    if(add.length) drawRec();
  }
  function drawRec(){ setData('rec', S.rec && S.rec.pts.length > 1 ? [line(S.rec.pts.map(p => [p[0], p[1]]))] : []); }
  function showRec(){
    $('bRec').classList.toggle('on', !!S.rec);
    $('recUse').setAttribute('href', S.rec ? '#i-stop' : '#i-rec');
  }
  function finishRec(){
    syncRec();
    const r = S.rec;
    if(!r) return;
    openSheet('Aufzeichnung beenden', body => {
      const name = el('input', {class: 'in', type: 'text', maxlength: 60, value: 'Tour ' + new Date().toLocaleDateString('de-DE'), 'aria-label': 'Name der Tour'});
      const end = keep => { if(keep && r.pts.length > 1) saveTour({name: name.value.trim().slice(0, 60) || 'Tour', kind: 'track', pts: r.pts}); nat('recStop'); S.rec = null; showRec(); drawRec(); closeSheet(); toast(keep ? 'Tour gespeichert' : 'Aufzeichnung verworfen'); };
      body.append(el('div', {class: 'stats'},
        el('div', {}, el('div', {class: 'lbl', text: 'Strecke'}), el('div', {class: 'val', text: fmtDist(r.dist)})),
        el('div', {}, el('div', {class: 'lbl', text: 'Zeit'}), el('div', {class: 'val', text: r.pts.length ? fmtDur((Date.now() - r.pts[0][3]) / 1000) : '–'})),
        el('div', {}, el('div', {class: 'lbl', text: 'Aufstieg'}), el('div', {class: 'val', text: Math.round(r.asc) + ' m'})),
        el('div', {}, el('div', {class: 'lbl', text: 'Punkte'}), el('div', {class: 'val', text: String(r.pts.length)}))),
        name, el('div', {class: 'btns'}, btn('Speichern', () => end(true), 'pri'), btn('Verwerfen', () => end(false), 'danger'), btn('Weiter aufzeichnen', closeSheet)));
    }, {root: true});
  }

  /* ---------- Touren ---------- */
  const COLORS = ['#7b3fe4', '#e0262b', '#00897b', '#d81b60', '#3949ab', '#f4511e'];
  function readTours(){
    const raw = load('tours', []);
    return (Array.isArray(raw) ? raw : []).filter(t => t && typeof t.id === 'string' && /^[a-z0-9]{4,24}$/.test(t.id)).slice(0, 500)
      .map(t => ({id: t.id, name: str(t.name, 80) || 'Tour', kind: t.kind === 'route' ? 'route' : 'track', dist: num(t.dist, 0, 1e8) ? t.dist : 0, dur: num(t.dur, 0, 1e9) ? t.dur : 0,
        t: num(t.t, 0, 1e14) ? t.t : 0, color: COLORS.includes(t.color) ? t.color : COLORS[0], show: t.show === true}));
  }
  function tourPts(id){
    if(S.tourPts.has(id)) return S.tourPts.get(id);
    const raw = load('tour-' + id, []);
    const pts = (Array.isArray(raw) ? raw : []).filter(p => Array.isArray(p) && num(p[0], -180, 180) && num(p[1], -90, 90)).slice(0, 400000)
      .map(p => [p[0], p[1], num(p[2], -500, 9000) ? p[2] : null, num(p[3], 0, 1e14) ? p[3] : null]);
    S.tourPts.set(id, pts);
    return pts;
  }
  function saveTour({name, kind, pts}){
    const id = uid(), first = pts[0][3], last = pts[pts.length - 1][3];
    const clean = pts.map(p => [+p[0].toFixed(6), +p[1].toFixed(6), p[2] == null ? null : Math.round(p[2] * 10) / 10, p[3] || null]);
    save('tour-' + id, clean);
    S.tourPts.set(id, clean);
    S.tours.unshift({id, name, kind, dist: Geo.length(clean), dur: first && last ? (last - first) / 1000 : 0, t: Date.now(), color: COLORS[S.tours.length % COLORS.length], show: true});
    save('tours', S.tours); drawTours();
    return id;
  }
  function drawTours(){
    setData('tours', S.tours.filter(t => t.show).map(t => {
      const pts = tourPts(t.id), stride = Math.ceil(pts.length / 4000);
      return line(pts.filter((_, i) => i % stride === 0 || i === pts.length - 1).map(p => [p[0], p[1]]), {color: t.color});
    }).filter(f => f.geometry.coordinates.length > 1));
  }
  function tourSheet(t){
    openSheet(t.name, body => {
      const pts = tourPts(t.id), coords = pts.map(p => [p[0], p[1]]);
      if(coords.length < 2){ body.append(el('p', {class: 'note', text: 'Diese Tour enthält keine Punkte.'})); return; }
      const asRoute = rev => ({coords: rev ? coords.slice().reverse() : coords, man: null, time: null, mode: 'line'});
      body.append(el('div', {class: 'stats'},
        el('div', {}, el('div', {class: 'lbl', text: 'Strecke'}), el('div', {class: 'val', text: fmtDist(t.dist)})),
        el('div', {}, el('div', {class: 'lbl', text: 'Dauer'}), el('div', {class: 'val', text: t.dur ? fmtDur(t.dur) : '–'})),
        el('div', {}, el('div', {class: 'lbl', text: 'Ø Tempo'}), el('div', {class: 'val', text: t.dur ? f1(t.dist / t.dur * 3.6) : '–'})),
        el('div', {}, el('div', {class: 'lbl', text: 'Datum'}), el('div', {class: 'val', text: t.t ? new Date(t.t).toLocaleDateString('de-DE', {day: '2-digit', month: '2-digit'}) : '–'}))),
        ...profileBlock(coords),
        el('div', {class: 'btns'}, btn('Folgen', () => { S.route.pts = []; startNav(asRoute(false), t.name); }, 'pri', 'arrow'), btn('Rückweg', () => { S.route.pts = []; startNav(asRoute(true), t.name + ' (zurück)'); }, '', 'undo'),
          btn('Zeigen', () => { t.show = true; save('tours', S.tours); drawTours(); closeSheet(); fitTo(coords); }, '', 'eye')),
        el('div', {class: 'btns'}, btn('GPX exportieren', () => nat('saveFile', t.name + '.gpx', Geo.gpx([{name: t.name, kind: t.kind, pts}], [])), '', 'share'),
          btn('Löschen', () => { S.tours = S.tours.filter(x => x.id !== t.id); S.tourPts.delete(t.id); nat('dataDel', 'tour-' + t.id); save('tours', S.tours); drawTours(); popSheet(); }, 'danger', 'trash')));
    });
  }
  function toursSheet(body){
    body.append(el('div', {class: 'btns'}, btn(S.rec ? 'Aufzeichnung beenden' : 'Aufzeichnung starten', () => S.rec ? finishRec() : (startRec(), refresh()), S.rec ? 'danger' : 'pri', S.rec ? 'stop' : 'rec'),
      btn('GPX importieren', () => nat('pickFile'), '', 'down')));
    body.append(h3('Touren'));
    if(S.tours.length){
      const rows = el('div', {class: 'rows'});
      for(const t of S.tours.slice(0, 200)) rows.append(el('div', {class: 'rowi'},
        el('button', {class: 'badge', style: {background: t.show ? t.color : 'var(--line)'}, 'aria-label': 'Auf der Karte ein- oder ausblenden', onclick: () => { t.show = !t.show; save('tours', S.tours); drawTours(); refresh(); }}, icon('eye')),
        el('button', {class: 'grow', style: {'text-align': 'left'}, onclick: () => tourSheet(t)}, el('div', {class: 't', text: t.name}),
          el('div', {class: 's', text: `${t.kind === 'route' ? 'Route' : 'Track'} · ${fmtDist(t.dist)}${t.dur ? ' · ' + fmtDur(t.dur) : ''}`}))));
      body.append(rows);
    }else body.append(el('p', {class: 'note', text: 'Noch keine Touren. Starte eine Aufzeichnung, speichere eine Route oder importiere eine GPX-Datei.'}));
    body.append(h3('Wegpunkte'));
    if(S.wpts.length){
      const rows = el('div', {class: 'rows'});
      for(const w of S.wpts.slice().reverse().slice(0, 200)) rows.append(el('button', {class: 'rowi', onclick: () => { flyTo(w.lat, w.lon, 14); pointSheet(w, {wpt: w.id, push: true}); }},
        el('span', {class: 'badge', style: {background: SYMS[w.sym][1]}}, icon('pin')),
        el('span', {class: 'grow'}, el('div', {class: 't', text: w.name}), el('div', {class: 's', text: Geo.format(w.lat, w.lon, CFG.fmt)}))));
      body.append(rows, btn('Alle Wegpunkte als GPX', () => nat('saveFile', 'wegpunkte.gpx', Geo.gpx([], S.wpts)), '', 'share'));
    }else body.append(el('p', {class: 'note', text: 'Wegpunkt setzen: Karte lang drücken oder die Nadel rechts antippen.'}));
  }
  window.offImportReady = () => {
    let f = null;
    try{ f = JSON.parse(nat('takeImport') || 'null'); }catch(e){}
    const g = f && typeof f.text === 'string' ? Geo.parseGpx(f.text) : null;
    if(!g || (!g.tours.length && !g.wpts.length)){ toast('Keine GPX-Daten in der Datei gefunden'); return; }
    let all = [];
    for(const t of g.tours){ saveTour(t); all = all.concat(t.pts); }
    for(const w of g.wpts){ S.wpts.push({id: uid(), name: w.name, lat: w.lat, lon: w.lon, ele: w.ele, sym: 'flag', t: Date.now()}); all.push([w.lon, w.lat]); }
    save('wpts', S.wpts); drawWpts(); refresh();
    if(all.length > 1) fitTo(all); else if(all.length) flyTo(all[0][1], all[0][0], 14);
    toast(`${g.tours.length} Touren, ${g.wpts.length} Wegpunkte importiert`);
  };

  /* ---------- Offline-Karten: Ausschnitt vorab in den Speicher der App laden ---------- */
  function tilesFor(b, z){
    const n = 2 ** z, X = lon => Math.min(n - 1, Math.max(0, Math.floor((lon + 180) / 360 * n))), Y = lat => Math.min(n - 1, Math.max(0, Math.floor((1 - Math.asinh(Math.tan(rad(lat))) / Math.PI) / 2 * n)));
    return [X(b.getWest()), X(b.getEast()), Y(b.getNorth()), Y(b.getSouth())];
  }
  function planDownload(){
    const b = map.getBounds(), urls = [], vec = planet.replace('{z}/{x}/{y}.pbf', '');
    const add = (prefix, ext, zmin, zmax, yx) => { for(let z = zmin; z <= zmax; z++){ const [x0, x1, y0, y1] = tilesFor(b, z); for(let x = x0; x <= x1; x++) for(let y = y0; y <= y1; y++) urls.push(`${prefix}${z}/${yx ? y + '/' + x : x + '/' + y}${ext}`); } };
    add(vec, '.pbf', 0, 14);
    add(ORIGIN + '/c/dem/', '.png', 0, 12);
    if(CFG.base === 'otm') add(ORIGIN + '/c/topo/', '.png', 5, 15);
    for(const f of ['Noto Sans Regular', 'Noto Sans Bold', 'Noto Sans Italic']) for(const r of ['0-255', '256-511', '8192-8447']) urls.push(`${ORIGIN}/c/ofm/fonts/${encodeURIComponent(f)}/${r}.pbf`);
    return urls;
  }
  async function runDownload(urls){
    const d = S.dl = {total: urls.length, done: 0, failed: 0, stop: false};
    let i = 0;
    const worker = async () => {
      while(i < urls.length && !d.stop){
        const u = urls[i++];
        try{ const r = await fetch(u, {credentials: 'omit', cache: 'no-store'}); if(!r.ok && r.status !== 404) d.failed++; await r.arrayBuffer(); }catch(e){ d.failed++; }
        d.done++;
        if(d.done % 10 === 0 || d.done === d.total){ const bar = $('dlBar'), txt = $('dlText'); if(bar) bar.style.setProperty('width', (d.done / d.total * 100).toFixed(1) + '%'); if(txt) txt.textContent = `${d.done} von ${d.total} Kacheln`; }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    S.dl = null;
    toast(d.stop ? 'Download abgebrochen' : d.failed ? `Fertig, ${d.failed} Kacheln fehlen` : 'Ausschnitt ist offline verfügbar');
    nat('cacheInfo'); refresh();
  }
  window.offCacheInfo = (bytes, files) => { const e = $('cacheInfo'); if(e) e.textContent = `${(bytes / 1048576).toFixed(1).replace('.', ',')} MB in ${files} Dateien`; };
  window.offLockChanged = refresh;

  /* ---------- Mehr: Einstellungen, Offline, Datenschutz ---------- */
  function moreSheet(body){
    const urls = S.dl ? null : planDownload(), tooMany = urls && urls.length > 6000;
    body.append(h3('Koordinaten'), seg([['mgrs', 'MGRS'], ['utm', 'UTM'], ['dd', 'Dezimal'], ['dms', 'GMS']], CFG.fmt, v => { CFG.fmt = v; saveSettings(); updateCoords(); }),
      h3('Fahrt'), el('div', {class: 'rows'},
        toggleRow('Sprachansagen', 'über die Sprachausgabe des Geräts, ohne Netz', CFG.voice, v => { CFG.voice = v; saveSettings(); }),
        toggleRow('Neigungsanzeige', 'Schräglage und Steigung groß über den Datenfeldern', CFG.incl, v => { CFG.incl = v; saveSettings(); showIncl(); }),
        el('button', {class: 'rowi', onclick: zeroIncl},
          el('span', {class: 'grow'}, el('div', {class: 't', text: 'Neigungsmesser nullen'}), el('div', {class: 's', text: 'Fahrzeug steht eben, Gerät sitzt in der Halterung'})))),
      h3('Offline-Karten'));
    if(S.dl) body.append(el('div', {class: 'bar'}, el('i', {id: 'dlBar', style: {width: (S.dl.done / S.dl.total * 100) + '%'}})), el('p', {class: 'note', id: 'dlText', text: `${S.dl.done} von ${S.dl.total} Kacheln`}), btn('Abbrechen', () => { S.dl.stop = true; }));
    else body.append(el('p', {class: 'note', text: tooMany ? `Der Ausschnitt wäre ${urls.length} Kacheln groß. Bitte näher heranzoomen (höchstens 6000).` : `Sichtbarer Ausschnitt: ${urls.length} Kacheln bis zur höchsten Detailstufe, mit Höhendaten${CFG.base === 'otm' ? ' und OpenTopoMap' : ''}.${CFG.base === 'sat' ? ' Luftbilder werden nicht vorab geladen; angesehene bleiben gespeichert.' : ''}`}),
      btn('Ausschnitt offline speichern', () => { runDownload(urls); refresh(); }, 'pri', 'down'));
    if(tooMany) body.lastChild.disabled = true;
    body.append(el('div', {class: 'rows'},
      el('div', {class: 'rowi'}, el('span', {class: 'grow'}, el('div', {class: 't', text: 'Kartenspeicher'}), el('div', {class: 's', id: 'cacheInfo', text: 'wird gezählt …'})),
        el('button', {class: 'ib', 'aria-label': 'Kartenspeicher leeren', onclick: () => { nat('cacheClear'); toast('Kartenspeicher geleert'); }}, icon('trash'))),
      toggleRow('Offline-Modus', 'die App baut keine einzige Verbindung auf', offline(), v => nat('setOffline', v))));
    nat('cacheInfo');
    const lockOk = nat('lockAvailable') === true;
    body.append(h3('Datenschutz & Sicherheit'), el('div', {class: 'rows'},
      toggleRow('App-Sperre', lockOk ? 'Fingerabdruck, PIN oder Muster des Geräts' : 'Gerät hat keine Displaysperre', nat('lockEnabled') === true, v => nat('setLock', v), !lockOk),
      toggleRow('Screenshots sperren', 'auch die Vorschau in der App-Übersicht', nat('isSecure') === true, v => nat('setSecure', v)),
      el('button', {class: 'rowi', onclick: () => nat('wipeAll')}, el('span', {class: 'grow'}, el('div', {class: 't', style: {color: 'var(--bad)'}, text: 'Alle Daten löschen'}), el('div', {class: 's', text: 'Touren, Wegpunkte, Karten, Einstellungen'})))),
      el('p', {class: 'note', text: 'Kein Konto, keine Werbung, keine Analyse, keine Google-Dienste. Standort, Touren und Wegpunkte bleiben auf dem Gerät. Nach außen gehen nur: Kartenkacheln des betrachteten Gebiets (OpenFreeMap, OpenTopoMap, Luftbilder von Esri, Höhendaten bei AWS), Suchbegriffe (photon.komoot.io), Start und Ziel einer Route (valhalla1.openstreetmap.de) und der Kartenausschnitt bei „Entdecken“ (overpass-api.de). Jeweils ohne Cookies und ohne Gerätekennung.'}));
    let d = {};
    try{ d = JSON.parse(nat('diag') || '{}'); }catch(e){}
    body.append(h3('Info'), el('dl', {class: 'kv'}, el('dt', {text: 'Version'}), el('dd', {text: str(d.version, 20) || '–'}), el('dt', {text: 'GPS'}), el('dd', {text: d.fine ? (d.gpsOn ? `aktiv, ${d.fixes || 0} Fixe` : 'im System ausgeschaltet') : 'keine Berechtigung'}),
      el('dt', {text: 'Karte'}), el('dd', {text: `${d.tilesOk || 0} Kacheln geladen, ${d.tilesFailed || 0} fehlgeschlagen${d.tileError ? ' (' + str(d.tileError, 60) + ')' : ''}${S.mapErrors ? ' · Anzeige: ' + S.mapError : ''}`}),
      el('dt', {text: 'Sensoren'}), el('dd', {text: `Kompass ${d.compass ? 'ja' : 'nein'} · Barometer ${d.baro ? 'ja' : 'nein'}`}), el('dt', {text: 'Ansagen'}), el('dd', {text: d.tts === 'ok' ? 'bereit' : d.tts === 'nolang' ? 'deutsche Stimme fehlt' : 'keine Sprachausgabe installiert'})),
      el('p', {class: 'note', text: 'Karten: © OpenStreetMap-Mitwirkende (ODbL), OpenFreeMap/OpenMapTiles · OpenTopoMap (CC-BY-SA) · Luftbilder: Esri World Imagery (Esri, Maxar, Earthstar Geographics) · Höhen: Mapzen Terrain Tiles (AWS Open Data) · Routing: Valhalla (FOSSGIS) · Suche: Photon (komoot).'}));
  }

  /* ---------- Start ---------- */
  function applyInsets(text){
    let i = {};
    try{ i = JSON.parse(text || '{}'); }catch(e){}
    const r = document.documentElement.style;
    r.setProperty('--st', (num(i.t, 0, 200) ? i.t : 0) + 'px'); r.setProperty('--sl', (num(i.l, 0, 200) ? i.l : 0) + 'px'); r.setProperty('--sr', (num(i.r, 0, 200) ? i.r : 0) + 'px');
  }
  window.offInsets = applyInsets;
  window.offOpenUri = uri => {
    const m = /^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:[;?].*?[?&]?q=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?))?/.exec(String(uri).slice(0, 500));
    if(!m) return;
    let lat = +m[1], lon = +m[2];
    if(lat === 0 && lon === 0 && m[3]){ lat = +m[3]; lon = +m[4]; }
    if(!num(lat, -90, 90) || !num(lon, -180, 180) || (lat === 0 && lon === 0)) return;
    flyTo(lat, lon, 14); pointSheet({lat, lon, name: 'Geteilter Ort'});
  };

  function bind(){
    for(const b of $('tabs').children) b.addEventListener('click', () => TABS[b.dataset.tab]());
    $('sheetClose').addEventListener('click', closeSheet);
    $('sheetBack').addEventListener('click', popSheet);
    $('bLayers').addEventListener('click', () => openSheet('Karten & Ebenen', layersSheet, {root: true}));
    $('bNorth').addEventListener('click', () => { if(S.follow === 2){ S.follow = 1; showFollow(); } map.easeTo({bearing: 0, pitch: 0, duration: 300}); });
    $('bLocate').addEventListener('click', () => {
      if(!S.pos){ toast('Noch kein GPS-Standort'); return; }
      S.follow = S.follow === 0 ? 1 : S.follow === 1 ? 2 : 1; showFollow();
      map.easeTo({center: [S.pos.lon, S.pos.lat], zoom: Math.max(map.getZoom(), 14), bearing: S.follow === 2 && S.heading != null ? S.heading : 0, duration: 500});
    });
    $('bMeasure').addEventListener('click', () => S.measure ? endMeasure() : startMeasure());
    $('bIncl').addEventListener('click', () => { CFG.incl = !CFG.incl; saveSettings(); showIncl(); });
    $('inclZero').addEventListener('click', zeroIncl);
    $('inclReset').addEventListener('click', () => { S.maxP = S.maxR = 0; });
    $('mUndo').addEventListener('click', () => { if(S.measure){ S.measure.pop(); drawMeasure(); } });
    $('mDone').addEventListener('click', endMeasure);
    $('bWpt').addEventListener('click', () => { const c = mapCenter(); wptSheet({lat: c.lat, lon: c.lon}); });
    $('bRec').addEventListener('click', () => S.rec ? finishRec() : startRec());
    $('gStop').addEventListener('click', () => stopNav());
    $('bStop').addEventListener('click', () => { S.bearing = null; drawBearing(); });
    $('coords').addEventListener('click', () => {
      const order = ENUMS.fmt; CFG.fmt = order[(order.indexOf(CFG.fmt) + 1) % order.length]; saveSettings(); updateCoords();
      toast({mgrs: 'MGRS / UTMREF', utm: 'UTM', dd: 'Dezimalgrad', dms: 'Grad, Minuten, Sekunden'}[CFG.fmt]);
    });
    const q = $('q');
    q.addEventListener('keydown', e => { if(e.key === 'Enter') search(); });
    q.addEventListener('input', () => { $('qClear').hidden = !q.value; if(!q.value) $('results').hidden = true; });
    $('qClear').addEventListener('click', () => { q.value = ''; $('qClear').hidden = true; $('results').hidden = true; });
    const measureBottom = () => document.documentElement.style.setProperty('--bottom-h', $('bottom').offsetHeight + 'px');
    new ResizeObserver(measureBottom).observe($('bottom')); measureBottom();
  }

  async function start(){
    applyInsets(nat('insets'));
    document.documentElement.dataset.theme = CFG.theme;
    $('redlight').hidden = !CFG.red;
    nat('barStyle', CFG.theme !== 'day');
    S.wpts = readWpts(); S.tours = readTours();
    bind(); updateDash(); showIncl();
    try{ await initMap(); }catch(e){ toast('Karte konnte nicht starten: ' + str(e && e.message, 100)); }
    if(nat('recActive') === true){ S.rec = {pts: [], dist: 0, asc: 0, ref: null}; showRec(); syncRec(); }
    setInterval(tickGps, 500); setInterval(tickSensors, 200); setInterval(syncRec, 2000);
    tickGps();
    const uri = nat('takeIntent');
    if(uri) map.once('load', () => window.offOpenUri(uri));
    if(!N) toast('Diese Oberfläche läuft nur in der App.');
  }
  start();
})();

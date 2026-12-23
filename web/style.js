/* Kartenstil „Topo“: eigene topografische Darstellung im Stil militärischer Karten auf OpenStreetMap-Vektordaten,
   dazu Schummerung und Höhenlinien aus Höhenkacheln. Alle Kacheln kommen über den Speicher der App (/c/…). */
'use strict';
const MapStyle = (() => {
  const PAL = {
    day: {
      bg: '#f3efe2', wood: '#c9dcae', grass: '#dfe8c4', farm: '#f1ecd6', wet: '#cfe3d6', sand: '#efe3b8', rock: '#dcd6c8', ice: '#eef6f8',
      res: '#e6dccb', ind: '#e2d9d6', mil: '#e9c9c2', water: '#a9cfe6', waterLine: '#5b9bc7', waterText: '#2f6f9e',
      park: '#3f8a3a', contour: '#b5793a', contourText: '#8a5520', build: '#bfb5a4', rail: '#3a3a3a',
      mwy: '#e0503a', mwyCase: '#8f2a1c', pri: '#f2b84b', sec: '#f6de7a', minor: '#ffffff', roadCase: '#7d7466',
      track: '#5a3d1e', trackGlow: '#ff7a1a', path: '#b3261e', text: '#1d1d1b', halo: '#f7f4ea', peak: '#5a3d1e',
      border: '#8d4fa0', grid: '#1d1d1b', gridText: '#1d1d1b', shade: '#3a3324', light: '#ffffff', shadeOp: 0.42
    },
    night: {
      bg: '#20241a', wood: '#2a3a20', grass: '#283320', farm: '#25291d', wet: '#1f302b', sand: '#353122', rock: '#30302a', ice: '#34403f',
      res: '#2e2d25', ind: '#2f2b28', mil: '#402822', water: '#132c3c', waterLine: '#2c6a8f', waterText: '#7db4d6',
      park: '#6fae5c', contour: '#9a7444', contourText: '#b98f5a', build: '#44443a', rail: '#9a9a90',
      mwy: '#d4603f', mwyCase: '#3a1711', pri: '#c2933a', sec: '#9a8d4c', minor: '#7d7b6b', roadCase: '#12140e',
      track: '#e0b878', trackGlow: '#ff7a1a', path: '#e07f6c', text: '#e4e1d0', halo: '#161a11', peak: '#e0b878',
      border: '#b384c4', grid: '#f0ecd8', gridText: '#f0ecd8', shade: '#000000', light: '#8b9170', shadeOp: 0.6
    }
  };
  const FONT = ['Noto Sans Regular'], BOLD = ['Noto Sans Bold'], ITALIC = ['Noto Sans Italic'];
  const zw = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
  // Zoomabhängige Breite mit Umrechnung je Stützstelle ("zoom" darf nur ganz außen stehen)
  const zf = (stops, f) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops.map((v, i) => i % 2 ? f(v) : v)];
  const cls = (...c) => ['match', ['get', 'class'], c, true, false];
  const not = f => ['!', f];
  const tunnel = ['==', ['get', 'brunnel'], 'tunnel'];
  const unpaved = ['==', ['get', 'surface'], 'unpaved'];

  function sources(dem, planetTiles, origin){
    return {
      ofm: {type: 'vector', tiles: [planetTiles], maxzoom: 14, attribution: '© OpenStreetMap · OpenFreeMap'},
      otm: {type: 'raster', tiles: [origin + '/c/topo/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 16, attribution: '© OpenStreetMap · SRTM · OpenTopoMap (CC-BY-SA)'},
      sat: {type: 'raster', tiles: [origin + '/c/img/{z}/{y}/{x}.jpg'], tileSize: 256, maxzoom: 18, attribution: 'Esri World Imagery: Esri, Maxar, Earthstar Geographics'},
      dem: {type: 'raster-dem', tiles: [dem.sharedDemProtocolUrl], encoding: 'terrarium', tileSize: 256, maxzoom: 12},
      contours: {type: 'vector', maxzoom: 15, tiles: [dem.contourProtocolUrl({
        thresholds: {10: [100, 500], 11: [50, 200], 12: [20, 100], 13: [20, 100], 14: [10, 50]},
        elevationKey: 'ele', levelKey: 'level', contourLayer: 'contours', overzoom: 1})]}
    };
  }

  function layers(p){
    const L = [];
    const add = (group, l) => { l.metadata = {group}; L.push(l); };
    const T = (id, filter, paint, extra = {}) => add('roads', Object.assign({id, type: 'line', source: 'ofm', 'source-layer': 'transportation', filter,
      layout: {'line-join': 'round', 'line-cap': extra.cap || 'round'}, paint}, extra.minzoom ? {minzoom: extra.minzoom} : {}));

    L.push({id: 'bg', type: 'background', paint: {'background-color': p.bg}});
    add('raster-otm', {id: 'otm', type: 'raster', source: 'otm', layout: {visibility: 'none'}});
    add('raster-sat', {id: 'sat', type: 'raster', source: 'sat', layout: {visibility: 'none'}});

    const fill = (id, layer, filter, color, op = 1) => add('base', {id, type: 'fill', source: 'ofm', 'source-layer': layer, filter, paint: {'fill-color': color, 'fill-opacity': op}});
    fill('lu-res', 'landuse', cls('residential', 'suburb', 'neighbourhood', 'commercial', 'retail', 'school', 'hospital'), p.res);
    fill('lu-ind', 'landuse', cls('industrial', 'railway', 'quarry'), p.ind);
    fill('lc-farm', 'landcover', cls('farmland'), p.farm);
    fill('lc-grass', 'landcover', cls('grass'), p.grass);
    fill('lc-wood', 'landcover', cls('wood'), p.wood);
    fill('lc-wet', 'landcover', cls('wetland'), p.wet);
    fill('lc-sand', 'landcover', cls('sand'), p.sand);
    fill('lc-rock', 'landcover', cls('rock'), p.rock);
    fill('lc-ice', 'landcover', cls('ice'), p.ice);
    fill('lu-mil', 'landuse', cls('military'), p.mil, 0.6);
    add('hill', {id: 'hillshade', type: 'hillshade', source: 'dem', paint: {'hillshade-shadow-color': p.shade, 'hillshade-highlight-color': p.light,
      'hillshade-accent-color': p.shade, 'hillshade-exaggeration': p.shadeOp, 'hillshade-illumination-direction': 315}});
    add('base', {id: 'park-fill', type: 'fill', source: 'ofm', 'source-layer': 'park', paint: {'fill-color': p.park, 'fill-opacity': 0.07}});
    add('base', {id: 'park-line', type: 'line', source: 'ofm', 'source-layer': 'park', minzoom: 8, paint: {'line-color': p.park, 'line-width': zw(8, 1, 14, 2.5), 'line-dasharray': [4, 2], 'line-opacity': 0.8}});
    fill('water', 'water', ['!=', ['get', 'brunnel'], 'tunnel'], p.water);
    add('base', {id: 'waterway', type: 'line', source: 'ofm', 'source-layer': 'waterway', filter: not(tunnel),
      paint: {'line-color': p.waterLine, 'line-width': zf([8, 0.5, 14, 1.6, 18, 5], v => ['*', ['match', ['get', 'class'], 'river', 2.2, 'canal', 1.8, 1], v])}});

    add('contour', {id: 'contour', type: 'line', source: 'contours', 'source-layer': 'contours',
      paint: {'line-color': p.contour, 'line-opacity': ['match', ['get', 'level'], 1, 0.85, 0.5], 'line-width': ['match', ['get', 'level'], 1, 1.3, 0.6]}});
    add('contour', {id: 'contour-text', type: 'symbol', source: 'contours', 'source-layer': 'contours', filter: ['==', ['get', 'level'], 1],
      layout: {'symbol-placement': 'line', 'text-field': ['to-string', ['get', 'ele']], 'text-font': ITALIC, 'text-size': 10.5, 'symbol-spacing': 320, 'text-max-angle': 30},
      paint: {'text-color': p.contourText, 'text-halo-color': p.halo, 'text-halo-width': 1.4}});

    add('base', {id: 'aeroway', type: 'line', source: 'ofm', 'source-layer': 'aeroway', minzoom: 11, paint: {'line-color': p.build, 'line-width': zw(11, 1, 16, 12)}});
    add('base', {id: 'building', type: 'fill', source: 'ofm', 'source-layer': 'building', minzoom: 13, paint: {'fill-color': p.build, 'fill-opacity': zw(13, 0.4, 15, 0.9)}});

    // Straßen: erst Ränder, dann Füllung, von klein nach groß
    const sMinor = [12, 0.8, 14, 2.4, 18, 14], sSec = [8, 0.8, 12, 2.2, 14, 4, 18, 18], sMwy = [5, 0.8, 10, 2.4, 14, 5.5, 18, 22];
    const wMinor = zw(...sMinor), wSec = zw(...sSec), wMwy = zw(...sMwy);
    const ground = not(tunnel);
    T('tunnel', ['all', tunnel, cls('motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor')], {'line-color': p.roadCase, 'line-width': wSec, 'line-dasharray': [1.5, 1.5], 'line-opacity': 0.5}, {cap: 'butt'});
    T('minor-case', ['all', ground, cls('minor', 'service')], {'line-color': p.roadCase, 'line-width': zf(sMinor, v => v + 1.6), 'line-opacity': 0.9}, {minzoom: 12});
    T('sec-case', ['all', ground, cls('secondary', 'tertiary')], {'line-color': p.roadCase, 'line-width': zf(sSec, v => v + 1.8)}, {minzoom: 8});
    T('pri-case', ['all', ground, cls('primary', 'trunk')], {'line-color': p.roadCase, 'line-width': zf(sSec, v => v + 2.4)}, {minzoom: 6});
    T('mwy-case', ['all', ground, cls('motorway')], {'line-color': p.mwyCase, 'line-width': zf(sMwy, v => v + 2.2)}, {minzoom: 5});
    // Fahrwege (Feld- und Waldwege): das Wichtigste dieser Karte, deshalb mit eigener Hervorhebung
    add('trackglow', {id: 'track-glow', type: 'line', source: 'ofm', 'source-layer': 'transportation', filter: cls('track'), minzoom: 11,
      layout: {'line-join': 'round', 'line-cap': 'round'}, paint: {'line-color': p.trackGlow, 'line-width': zw(11, 2, 14, 5, 18, 14), 'line-opacity': 0.28, 'line-blur': 2.5}});
    T('track', cls('track'), {'line-color': p.track, 'line-width': zw(11, 0.7, 14, 1.8, 18, 6), 'line-dasharray': [5, 1.6]}, {cap: 'butt', minzoom: 11});
    T('path', cls('path'), {'line-color': p.path, 'line-width': zw(13, 0.7, 15, 1.3, 18, 3.5), 'line-dasharray': [1.2, 1.6]}, {cap: 'butt', minzoom: 13});
    T('minor', ['all', ground, cls('minor', 'service')], {'line-color': p.minor, 'line-width': wMinor}, {minzoom: 12});
    T('minor-unpaved', ['all', ground, cls('minor', 'service'), unpaved], {'line-color': p.track, 'line-width': zf(sMinor, v => v * 0.5), 'line-dasharray': [3, 3]}, {cap: 'butt', minzoom: 12});
    T('sec', ['all', ground, cls('secondary', 'tertiary')], {'line-color': p.sec, 'line-width': wSec}, {minzoom: 8});
    T('pri', ['all', ground, cls('primary', 'trunk')], {'line-color': p.pri, 'line-width': wSec}, {minzoom: 6});
    T('mwy', ['all', ground, cls('motorway')], {'line-color': p.mwy, 'line-width': wMwy}, {minzoom: 5});
    T('rail', cls('rail', 'transit'), {'line-color': p.rail, 'line-width': zw(8, 0.6, 14, 1.6, 18, 4)}, {cap: 'butt', minzoom: 8});
    T('rail-dash', ['all', cls('rail'), ground], {'line-color': p.bg, 'line-width': zw(8, 0.3, 14, 0.9, 18, 2.4), 'line-dasharray': [4, 4]}, {cap: 'butt', minzoom: 12});
    T('ferry', cls('ferry'), {'line-color': p.waterText, 'line-width': 1.2, 'line-dasharray': [4, 3]}, {cap: 'butt'});
    add('roads', {id: 'ford', type: 'circle', source: 'ofm', 'source-layer': 'transportation', filter: ['==', ['get', 'brunnel'], 'ford'], minzoom: 13,
      paint: {'circle-radius': 4, 'circle-color': p.water, 'circle-stroke-color': p.waterText, 'circle-stroke-width': 1.5}});

    add('base', {id: 'border', type: 'line', source: 'ofm', 'source-layer': 'boundary', filter: ['all', ['<=', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
      paint: {'line-color': p.border, 'line-width': ['match', ['get', 'admin_level'], 2, 2, 1], 'line-dasharray': [6, 2, 1, 2], 'line-opacity': 0.8}});

    const text = (id, layer, filter, layout, paint, minzoom) => add('labels', Object.assign({id, type: 'symbol', source: 'ofm', 'source-layer': layer,
      layout: Object.assign({'text-font': FONT, 'text-field': ['coalesce', ['get', 'name:de'], ['get', 'name']]}, layout),
      paint: Object.assign({'text-color': p.text, 'text-halo-color': p.halo, 'text-halo-width': 1.6}, paint)}, filter ? {filter} : {}, minzoom ? {minzoom} : {}));
    text('water-name', 'water_name', null, {'text-font': ITALIC, 'text-size': 12, 'text-max-width': 6}, {'text-color': p.waterText});
    text('waterway-name', 'waterway', null, {'text-font': ITALIC, 'text-size': 11, 'symbol-placement': 'line', 'symbol-spacing': 400}, {'text-color': p.waterText}, 13);
    text('road-name', 'transportation_name', null, {'text-size': zw(13, 10, 17, 13), 'symbol-placement': 'line', 'symbol-spacing': 350}, {}, 13);
    text('park-name', 'park', ['has', 'name'], {'text-font': ITALIC, 'text-size': 11, 'text-max-width': 7}, {'text-color': p.park}, 9);
    text('peak', 'mountain_peak', null, {'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, 0.5], 'icon-image': 'peak', 'icon-size': 0.5,
      'text-field': ['case', ['has', 'ele'], ['concat', ['coalesce', ['get', 'name:de'], ['get', 'name'], ''], '\n', ['to-string', ['get', 'ele']], ' m'], ['coalesce', ['get', 'name:de'], ['get', 'name'], '']]}, {'text-color': p.peak}, 10);
    text('place-small', 'place', cls('village', 'hamlet', 'suburb', 'neighbourhood', 'isolated_dwelling', 'quarter'), {'text-size': zw(10, 10, 15, 14), 'text-max-width': 7}, {}, 10);
    text('place-town', 'place', cls('town'), {'text-font': BOLD, 'text-size': zw(7, 11, 14, 17), 'text-max-width': 7}, {}, 7);
    text('place-city', 'place', cls('city'), {'text-font': BOLD, 'text-size': zw(4, 11, 12, 20), 'text-max-width': 7, 'text-transform': 'uppercase', 'text-letter-spacing': 0.06}, {}, 3);
    text('place-country', 'place', cls('country'), {'text-font': BOLD, 'text-size': 13, 'text-transform': 'uppercase', 'text-letter-spacing': 0.15}, {}, 1);

    // Eigene Ebenen: Gitter, Ringe, Touren, Route, Messung, Orte
    const gj = (id, type, source, paint, layout, filter) => add('user', Object.assign({id, type, source, paint, layout: layout || {}}, filter ? {filter} : {}));
    gj('grid-line', 'line', 'grid', {'line-color': p.grid, 'line-opacity': ['match', ['get', 'major'], 1, 0.85, 0.5], 'line-width': ['match', ['get', 'major'], 1, 1.5, 0.8]}, null, ['==', ['geometry-type'], 'LineString']);
    gj('grid-text', 'symbol', 'grid', {'text-color': p.gridText, 'text-halo-color': p.halo, 'text-halo-width': 1.6},
      {'text-field': ['get', 't'], 'text-font': BOLD, 'text-size': 11, 'text-allow-overlap': true, 'text-ignore-placement': true}, ['==', ['geometry-type'], 'Point']);
    gj('rings-line', 'line', 'rings', {'line-color': '#ff7a1a', 'line-width': 1.3, 'line-dasharray': [3, 2]}, null, ['==', ['geometry-type'], 'LineString']);
    gj('rings-text', 'symbol', 'rings', {'text-color': '#ff7a1a', 'text-halo-color': p.halo, 'text-halo-width': 1.6}, {'text-field': ['get', 't'], 'text-font': BOLD, 'text-size': 11, 'text-allow-overlap': true}, ['==', ['geometry-type'], 'Point']);
    gj('tours-case', 'line', 'tours', {'line-color': p.halo, 'line-width': 5.5, 'line-opacity': 0.9}, {'line-join': 'round', 'line-cap': 'round'});
    gj('tours-line', 'line', 'tours', {'line-color': ['coalesce', ['get', 'color'], '#7b3fe4'], 'line-width': 3}, {'line-join': 'round', 'line-cap': 'round'});
    gj('route-case', 'line', 'route', {'line-color': '#0b2a4a', 'line-width': 9}, {'line-join': 'round', 'line-cap': 'round'});
    gj('route-line', 'line', 'route', {'line-color': '#2f9bff', 'line-width': 5.5}, {'line-join': 'round', 'line-cap': 'round'});
    gj('rec-case', 'line', 'rec', {'line-color': '#ffffff', 'line-width': 6}, {'line-join': 'round', 'line-cap': 'round'});
    gj('rec-line', 'line', 'rec', {'line-color': '#e0262b', 'line-width': 3.5}, {'line-join': 'round', 'line-cap': 'round'});
    gj('bearing-line', 'line', 'bearing', {'line-color': '#ff7a1a', 'line-width': 2.5, 'line-dasharray': [2, 1.5]});
    gj('measure-line', 'line', 'measure', {'line-color': '#111', 'line-width': 3.4}, null, ['==', ['geometry-type'], 'LineString']);
    gj('measure-line2', 'line', 'measure', {'line-color': '#ffd400', 'line-width': 2, 'line-dasharray': [2, 2]}, null, ['==', ['geometry-type'], 'LineString']);
    gj('measure-pt', 'circle', 'measure', {'circle-radius': 5, 'circle-color': '#ffd400', 'circle-stroke-color': '#111', 'circle-stroke-width': 2}, null, ['==', ['geometry-type'], 'Point']);
    gj('poi', 'symbol', 'poi', {'text-color': p.text, 'text-halo-color': p.halo, 'text-halo-width': 1.6},
      {'icon-image': ['concat', 'poi-', ['get', 'cat']], 'icon-size': 0.5, 'icon-padding': 0, 'symbol-sort-key': ['get', 'rank'], 'text-field': ['step', ['zoom'], '', 12, ['get', 'label']],
        'text-font': FONT, 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, 1.1], 'text-optional': true, 'text-max-width': 8});
    gj('wpt', 'symbol', 'wpt', {'text-color': p.text, 'text-halo-color': p.halo, 'text-halo-width': 1.8},
      {'icon-image': ['concat', 'wpt-', ['get', 'sym']], 'icon-size': 0.5, 'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'text-field': ['get', 'name'],
        'text-font': BOLD, 'text-size': 11.5, 'text-anchor': 'top', 'text-offset': [0, 0.2], 'text-optional': true, 'text-max-width': 8});
    gj('routept', 'symbol', 'routept', {'text-color': '#fff'}, {'icon-image': ['concat', 'rp-', ['get', 'kind']], 'icon-size': 0.5, 'icon-allow-overlap': true,
      'text-field': ['get', 't'], 'text-font': BOLD, 'text-size': 11, 'text-allow-overlap': true});
    gj('me-acc', 'fill', 'meacc', {'fill-color': '#2f9bff', 'fill-opacity': 0.12});
    gj('me', 'symbol', 'me', {}, {'icon-image': ['get', 'icon'], 'icon-size': 0.5, 'icon-rotate': ['get', 'rot'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true});
    return L;
  }

  const USER_SOURCES = ['grid', 'rings', 'tours', 'route', 'rec', 'bearing', 'measure', 'poi', 'wpt', 'routept', 'meacc', 'me'];

  function build(theme, dem, planetTiles, origin){
    const p = PAL[theme === 'day' ? 'day' : 'night'];
    const src = sources(dem, planetTiles, origin);
    for(const id of USER_SOURCES) src[id] = {type: 'geojson', data: {type: 'FeatureCollection', features: []}};
    return {version: 8, glyphs: origin + '/c/ofm/fonts/{fontstack}/{range}.pbf', sources: src, layers: layers(p)};
  }
  return {build, PAL, USER_SOURCES};
})();

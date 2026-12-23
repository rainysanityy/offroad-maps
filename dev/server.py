#!/usr/bin/env python3
"""Entwicklungsserver: liefert web/ wie die App aus und ersetzt deren Kachelspeicher durch lokale Beispieldaten.
Nur zum Ausprobieren der Oberfläche im Browser; wird nicht in die App gepackt.

  python3 dev/server.py <vektor.mbtiles> <schriften.zip> [port]
"""
import gzip, io, math, os, re, sqlite3, sys, threading, zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import numpy as np
from PIL import Image

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'web')
DEV = os.path.dirname(os.path.abspath(__file__))
MB = sys.argv[1]; FONTS = zipfile.ZipFile(sys.argv[2]); PORT = int(sys.argv[3]) if len(sys.argv) > 3 else 8377
LOCK = threading.Lock()
MIME = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png'}

LAKE = [(47.366, 8.541), (47.33, 8.56), (47.29, 8.60), (47.25, 8.66), (47.22, 8.72), (47.215, 8.80)]
RIDGES = [([(47.395, 8.47), (47.35, 8.491), (47.31, 8.505), (47.27, 8.52), (47.23, 8.54)], 440, 1100),
          ([(47.40, 8.56), (47.375, 8.585), (47.34, 8.63), (47.30, 8.68), (47.27, 8.72)], 250, 1500),
          ([(47.42, 8.38), (47.33, 8.42), (47.26, 8.45)], 210, 1900), ([(47.415, 8.49), (47.41, 8.52)], 120, 1100),
          ([(47.47, 8.45), (47.46, 8.60), (47.44, 8.72)], 160, 2200)]

def seg_dist(X, Y, line):
    d = np.full(X.shape, 1e9)
    for (la1, lo1), (la2, lo2) in zip(line, line[1:]):
        ax, ay, bx, by = lo1 * 75500, la1 * 111200, lo2 * 75500, la2 * 111200
        dx, dy = bx - ax, by - ay
        t = np.clip(((X - ax) * dx + (Y - ay) * dy) / (dx * dx + dy * dy), 0, 1)
        d = np.minimum(d, np.hypot(X - ax - t * dx, Y - ay - t * dy))
    return d

def height(lat, lon):
    """Beispielgelände rund um Zürich: grob dem echten Relief nachempfunden, keine Messdaten."""
    X, Y = lon * 75500, lat * 111200
    h = np.full(lat.shape, 430.0)
    for line, amp, width in RIDGES:
        h += amp * np.exp(-(seg_dist(X, Y, line) / width) ** 2)
    tex = (np.sin(X / 610 + np.sin(Y / 900) * 2) * np.cos(Y / 520 + np.cos(X / 700)) * 22 + np.sin(X / 230 + Y / 310) * 7 + np.sin(X / 2100) * np.cos(Y / 1700) * 35)
    h += tex * np.clip((h - 410) / 120, 0.25, 1.4)
    lake = np.clip((seg_dist(X, Y, LAKE) - 1100) / 1500, 0, 1)
    return 406 + (h - 406) * lake * lake * (3 - 2 * lake)

def dem_tile(z, x, y):
    n = 2 ** z
    px = (np.arange(256) + 0.5) / 256
    lon = (x + px) / n * 360 - 180
    lat = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * (y + px) / n))))
    LON, LAT = np.meshgrid(lon, lat)
    v = height(LAT, LON) + 32768
    rgb = np.stack([np.floor(v / 256), np.floor(v) % 256, np.floor((v - np.floor(v)) * 256)], -1).astype(np.uint8)
    out = io.BytesIO(); Image.fromarray(rgb, 'RGB').save(out, 'PNG')
    return out.getvalue()

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, body=b'', mime='text/plain'):
        self.send_response(code); self.send_header('Content-Type', mime); self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store'); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        from urllib.parse import unquote
        path = unquote(self.path.split('?')[0])
        if path == '/c/ofm/planet':
            return self.send(200, b'{"tiles":["https://tiles.openfreemap.org/planet/20260101_000000_pt/{z}/{x}/{y}.pbf"]}', 'application/json')
        m = re.match(r'^/c/ofm/planet/[^/]+/(\d+)/(\d+)/(\d+)\.pbf$', path)
        if m:
            z, x, y = map(int, m.groups())
            with LOCK:
                db = sqlite3.connect(MB)
                row = db.execute('select tile_data from tiles where zoom_level=? and tile_column=? and tile_row=?', (z, x, 2 ** z - 1 - y)).fetchone()
                db.close()
            if not row: return self.send(204)
            data = row[0]
            return self.send(200, gzip.decompress(data) if data[:2] == b'\x1f\x8b' else data, 'application/x-protobuf')
        m = re.match(r'^/c/ofm/fonts/([^/]+)/(\d+-\d+)\.pbf$', path)
        if m:
            try: return self.send(200, FONTS.read(f'{m.group(1).split(",")[0]}/{m.group(2)}.pbf'), 'application/x-protobuf')
            except KeyError: return self.send(404)
        m = re.match(r'^/c/dem/(\d+)/(\d+)/(\d+)\.png$', path)
        if m: return self.send(200, dem_tile(*map(int, m.groups())), 'image/png')
        if path.startswith('/c/'): return self.send(404)
        if path == '/': path = '/index.html'
        root = DEV if path.startswith('/dev/') else WEB
        f = os.path.normpath(os.path.join(root, path[5:] if path.startswith('/dev/') else path[1:]))
        if not f.startswith(os.path.normpath(root)) or not os.path.isfile(f): return self.send(404)
        body = open(f, 'rb').read()
        if path == '/index.html':   # Ersatz für die Android-Brücke einhängen
            body = body.replace(b'<script src="app.js">', b'<script src="/dev/mock.js"></script>\n<script src="app.js">')
        self.send(200, body, MIME.get(os.path.splitext(f)[1], 'application/octet-stream'))

ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever()

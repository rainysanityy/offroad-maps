# Offroad Maps

Android-App für die Navigation abseits der Straße, mit dem Auto und zu Fuß. Vorbilder sind Garmin-Offroad-Geräte
(Datenfelder, Tracks, Neigungsmesser, Rundtouren) und militärische Karten (MGRS/UTM, Meldegitter, Peilung, Rotlicht).
Ohne Konto, ohne Werbung, ohne Google-Dienste; geeignet für GrapheneOS.

## Funktionen

**Karten**
- Eigene Topo-Karte im Stil militärischer Karten: Höhenlinien, Schummerung, Wald, Gewässer, Schutzgebiete;
  Feld- und Waldwege sind hervorgehoben, unbefestigte Straßen gekennzeichnet. Tag- und Nachtfarben, dazu Rotlicht.
- OpenTopoMap und hochauflösende Luftbilder (Esri World Imagery) als weitere Karten.
- UTM-Gitter (100 m bis 100 km), Entfernungsringe, Maßstab.
- Alles Angesehene bleibt gespeichert. Ein Kartenausschnitt lässt sich vorab komplett offline laden (Luftbilder ausgenommen).

**Position und Gelände**
- Koordinaten in MGRS/UTMREF, UTM, Dezimalgrad oder Grad/Minuten/Sekunden; Suche nimmt alle vier Formate an.
- Fadenkreuz mit Koordinaten der Kartenmitte, Entfernung und Richtung vom Standort.
- Messen von Strecke und Peilung (Grad und NATO-Strich), Peilung zu einem Ziel mit Richtungspfeil.
- Neigungsanzeige für die Fahrt: Schräglage und Steigung als Instrument mit Höchstwerten, Warnfarben ab 20° und 30°
  und Ansage ab 30°. Vor der Fahrt auf ebenem Grund nullen; Gerät fest in der Halterung.
- Datenfelder frei belegbar: Tempo, Kurs, Höhe, GPS-Genauigkeit, Neigung, Schräglage, Strecke, Fahrzeit, Aufstieg,
  Reststrecke, Sonnenuntergang, Luftdruck.

**Routen und Touren**
- Routen für 4×4 (bevorzugt freigegebene unbefestigte Wege), Landstraße, schnell, zu Fuß oder als Luftlinie,
  mit Zwischenzielen, Höhenprofil und Sprachansagen.
- Rundtour-Vorschlag ab Start mit wählbarer Länge.
- Aufzeichnung im Hintergrund, Touren folgen, Rückweg entlang der eigenen Spur, GPX-Import und -Export.
- Wegpunkte mit Symbolen.

**Entdecken** (OpenStreetMap über Overpass)
- Camping- und Stellplätze, Hütten und Unterstände, Wasserstellen, Aussichtspunkte, Feuerstellen und Picknickplätze,
  Tankstellen und Entsorgung, Furten und Offroad-Gelände.

> Freies Campen und das Befahren von Wald- und Feldwegen sind in Deutschland und vielen Nachbarländern nur mit
> Erlaubnis zulässig. Die App zeigt, was in OpenStreetMap steht; Beschilderung und Sperrungen vor Ort gehen vor.

## Zweite App: Neigung

`neigung.apk` ist die Neigungsanzeige als eigene, kleine App: Schräglage und Steigung bildschirmfüllend, mit
Höchstwerten, Warnfarben ab 20° und 30°, Warnton ab 30°, „Nullen“ und der Option, das Display dauerhaft anzulassen.
Sie hat **keine einzige Berechtigung** (kein Internet, kein Standort) und liest nur den Lagesensor. Quelltext in `incline/`.

## Ohne Netz

Karten (soweit gespeichert), Standort, Kompass, Gitter, Messen, Peilung, Aufzeichnung, Touren folgen und Luftlinien-
Routen funktionieren ohne Verbindung. Suche nach Ortsnamen, berechnete Routen und „Entdecken“ brauchen Netz.
Der Offline-Modus in den Einstellungen sperrt jede Verbindung.

## Datenschutz

Standort, Touren und Wegpunkte verlassen das Gerät nicht. Nach außen gehen nur:

| Wofür | Server | Was |
|---|---|---|
| Karte | tiles.openfreemap.org, a.tile.opentopomap.org, server.arcgisonline.com (Luftbilder), s3.amazonaws.com (Höhen) | Kachelnummern des betrachteten Gebiets |
| Suche | photon.komoot.io | Suchtext und die grob gerundete Kartenmitte |
| Route | valhalla1.openstreetmap.de | Start, Ziel, Zwischenziele |
| Entdecken | overpass-api.de | sichtbarer Kartenausschnitt |

Jeweils ohne Cookies, ohne Referrer und mit einer Kennung ohne Gerätemodell. Details in [SECURITY.md](SECURITY.md).

## APK

Jeder Push auf `main` baut über GitHub Actions eine APK und legt sie als Release ab (Actions → „APK bauen“).
Ohne eigenen Schlüssel ist jede APK anders signiert; ein Update lässt sich dann nur nach Deinstallation einspielen.
Für gleichbleibende Signatur zwei Secrets im Repo anlegen:

```
keytool -genkeypair -storetype PKCS12 -keystore offroad.p12 -alias offroadmaps -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 offroad.p12     # → Secret OFFROAD_KEYSTORE_B64
                           # Passwort → Secret OFFROAD_KEYSTORE_PASSWORD
```

## Aufbau

- `web/` – die Oberfläche (HTML, CSS, JavaScript, MapLibre GL JS). Wird unverändert in die App gepackt.
- `app/` – Android-Hülle in Java ohne weitere Bibliotheken: Standort, Sensoren, Kachelspeicher, Aufzeichnung, Dateien.
- `incline/` – die eigenständige App „Neigung“ (reines Java, eine gezeichnete Ansicht, keine Berechtigungen).
- `dev/` – Entwicklungsserver und Ersatz für die Android-Brücke, um die Oberfläche im Browser auszuprobieren:
  `python3 dev/server.py <vektorkacheln.mbtiles> <schriften.zip>` (OpenMapTiles-Schema; das Gelände dort ist erfunden).

## Quellen

Karten © OpenStreetMap-Mitwirkende (ODbL), OpenFreeMap/OpenMapTiles · OpenTopoMap (CC-BY-SA) ·
Luftbilder: Esri World Imagery (Esri, Maxar, Earthstar Geographics; Nutzungsbedingungen von Esri) · Höhen: Mapzen Terrain Tiles · Routing: Valhalla (FOSSGIS) ·
Suche: Photon (komoot) · MapLibre GL JS, maplibre-contour (BSD-3-Clause) · Schrift Barlow (OFL).

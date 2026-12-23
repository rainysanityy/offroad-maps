# Sicherheit

Wovor die App schützt, wie, und was offen ist.

## Wovor

1. **Manipulierte Antworten der Dienste** (Karte, Suche, Routing, Overpass) und **manipulierte GPX-Dateien**:
   Sie sollen weder Code einschleusen noch die App in einen falschen Zustand bringen.
2. **Abfluss von Daten**, vor allem von Standort und Touren.
3. **Andere Apps**, die die App fernsteuern, überlagern oder ihre Daten lesen.
4. **Angriffe auf die Lieferkette**: veränderte Bibliotheken oder Build-Bausteine.

## Wie

### Oberfläche (`web/`)

- **Content-Security-Policy**: nur eigene Skripte und Stile, keine Inline-Skripte, keine Frames. Verbindungen nur zur
  App selbst und zu drei namentlich genannten Servern (Suche, Routing, Overpass).
- **Trusted Types** sind erzwungen. Die Oberfläche schreibt nirgends HTML-Text; sie baut Elemente einzeln auf und setzt
  fremde Texte als reinen Text. Fremder Code darf nur Karten-Worker starten (`tt.js`). Die einzige Ausnahme ist das
  Lesen von GPX als XML (`geo.js`): Das Dokument wird nie eingehängt und führt nichts aus.
- **Stillgelegte Netzwerkwege**: WebSocket, WebRTC, EventSource, WebTransport, XMLHttpRequest und `sendBeacon` sind
  entfernt; die App nutzt nur `fetch()` ohne Cookies und Referrer, mit Zeit- und Größengrenze.
- **Prüfung fremder Daten**: Routen, Suchtreffer, Orte aus Overpass, GPX-Dateien und die eigenen gespeicherten Daten
  werden beim Lesen auf Typ, Wertebereich und Menge geprüft, Texte gekürzt.
- **Mitgelieferte Bibliotheken** werden per Prüfsumme (SRI) geladen und bei jedem Build mit dem npm-Original verglichen.
  Der Workflow „Bibliotheken prüfen“ gleicht ihre Versionen wöchentlich mit Sicherheitsmeldungen ab.

### Android-App (`app/`)

- **Kacheln holt nur die App**, nicht die Oberfläche: feste Zieladressen, feste Pfadmuster, keine Weiterleitungen,
  keine Cookies, Kennung ohne Gerätemodell, Größengrenze je Datei. Die Oberfläche sieht nur `https://offroad.local/c/…`.
- **Server-Freigabeliste**, an zwei Stellen durchgesetzt: `shouldInterceptRequest` verwirft alles außer den drei
  Diensten, und die ausgelieferte Seite trägt dieselbe Liste als Content-Security-Policy.
- **Offline-Modus**: Die Liste ist dann leer und der Kachelspeicher lädt nichts nach.
- **Webansicht ohne Rechte**: kein Dateizugriff, kein Standort über die Webansicht, keine Kamera, kein Mikrofon,
  keine Pop-ups, keine Cookies, kein Safe Browsing, keine Nutzungsstatistik, kein Debugging.
- **Standort** kommt vom LocationManager des Systems, ohne Google-Dienste. Im Hintergrund nur während Aufzeichnung
  oder Zielführung, sichtbar durch eine Benachrichtigung. Sensoren laufen nur bei sichtbarer App.
- **Dateien**: Export und Import ausschließlich über den Dateidialog des Systems; die App hat keine Speicherberechtigung.
- **Daten der App** liegen im privaten Speicher, sind von Backups und Gerätewechsel ausgenommen und lassen sich in den
  Einstellungen vollständig löschen.
- **Optional**: App-Sperre mit der Displaysperre des Geräts, Sperre von Screenshots und App-Übersicht.
  Fremde Overlays werden ausgeblendet, Eingaben unter Overlays verworfen.
- **Links von außen**: Die App nimmt nur `geo:`-Links an und liest daraus nur zwei Zahlen. Nach außen öffnet sie nur
  feste Quellenangaben.
- Nur verschlüsselte Verbindungen, nur Zertifikatsstellen des Systems.

### Build

- GitHub Actions sind auf Commits gepinnt, Dependabot schlägt Aktualisierungen vor.
- Gradle und alle Build-Abhängigkeiten sind per SHA-256 festgeschrieben (`gradle/verification-metadata.xml`).
- Die App selbst hat keine Laufzeit-Abhängigkeiten außer dem Android-System.
- Schreibrechte im Repo hat nur der Release-Job, in dem kein fremder Code läuft.

## Offen

- Die Betreiber der Karten-, Such- und Routing-Server sehen die IP-Adresse und das angefragte Gebiet. Wer das nicht
  will, lädt das Gebiet vorab und schaltet den Offline-Modus ein oder nutzt ein VPN.
- Ohne eigenen Signaturschlüssel (siehe README) lässt sich die Herkunft einer APK nur über die Prüfsumme im Release
  nachvollziehen.
- Gespeicherte Touren sind nicht zusätzlich verschlüsselt; sie liegen im von Android verschlüsselten App-Speicher.

Sicherheitslücken bitte als privaten Hinweis über „Security → Report a vulnerability“ im Repo melden.

# Fahrrad-App – Projektbeschreibung

## Ziel

Eine Web-App (PWA), die beim Fahrradfahren auf dem Smartphone am Lenker läuft und live anzeigt:

- aktuelle Geschwindigkeit (km/h)
- gefahrene Distanz (km)
- Fahrzeit und Durchschnittsgeschwindigkeit
- die gefahrene Strecke als Track auf einer Karte (von wo nach wo)

Der Nutzer entwickelt die App selbst mit Claude Code in diesem Ordner. Stufe 1 (MVP) ist umgesetzt und live unter https://fahrrad.michael-becker-berlin.de. Vorstellungsseite: `public/ueber/` → https://fahrrad.michael-becker-berlin.de/ueber/. Bedienung, Hosting und Technik stehen in der `README.md`. Gerät des Nutzers: iPhone 16.

## Stand und getroffene Entscheidungen

- **Code:** Alles Ausgelieferte liegt in `public/` (Vanilla JS, kein Build, Leaflet in `public/vendor/`). Die Icons erzeugt `scripts/make-icon.mjs`.
- **Hosting** wie beim Wäsche-Tool (`../waesche-tool`): all-inkl Shared Hosting, Inhalt von `public/` nach `/apps/fahrrad-app/` (gleicher FTP-Zugang wie das Wäsche-Tool, er landet in `/apps/`; bis zum Umzug mit 0.5.2 lag die App in `/fahrrad.michael-becker-berlin.de/`). Das DNS liegt nicht bei all-inkl, sondern bei Servivum (CNAME `fahrrad` → `w019f654.kasserver.com`). HTTPS kommt über Let's Encrypt im KAS. Upload automatisch bei Push auf `main` per GitHub Actions (`.github/workflows/deploy.yml`), danach prüft Claude per `curl`, ob die Dateien auf dem Server identisch sind. Der Workflow löscht nichts und lässt die `.htaccess` nach der ersten Installation unberührt.
- **Release:** Versionsnummer in `public/app.js` (`APP_VERSION`) **und** `public/sw.js` (`VERSION`) gleich hochzählen. Commit-Stil: „Version X.Y.Z: …“.
- **Start per Overlay:** Beim Öffnen erscheint „Bereit zur Fahrt?“, ein Tipp startet die Fahrt und den Wake Lock. iOS erlaubt den Wake Lock nur nach einer Berührung. Eine automatische Erkennung des Losfahrens per Tempo will der Nutzer ausdrücklich **nicht**.
- **Wake Lock im Stromsparmodus:** funktioniert auf dem iPhone 16, das Display bleibt trotz der festen 30-Sekunden-Sperre von iOS an (vom Nutzer im Dezember 2026 bestätigt).
- **Keine Auto-Pause:** Stehzeit an der Ampel zählt bewusst zu Fahrzeit und Ø-Tempo. Höchstens später als abschaltbare Einstellung, Standard „aus“.
- **Fahrtenbuch (0.3.0):** Reiter Fahrten / Statistik (Tag, Woche, Monat) / Touren. Höhenmeter aus GPS-Höhe, geglättet. Touren = gleicher Start und gleiches Ziel je ≤ 100 m (50 m verworfen, weil das GPS beim Start oft 20–30 m danebenliegt). Anderer Weg zwischen A und B ist ausdrücklich gewollt (Vergleich, welcher Weg schneller war). Touren lassen sich benennen.
- **Taschen-Modus (0.4.0):** Wunsch der Tochter (älteres iPhone, vermutlich 12): Handy in der Tasche. Display sperren geht nicht (iOS stoppt das GPS), deshalb bleibt das Display an und zeigt Schwarz, Karte pausiert. Entsperren durch 3 s Halten aufs Schloss (ausdrücklich 3 s gewünscht).
- **Lücken ohne GPS (0.4.0):** Ab 15 s ohne brauchbaren Fix und 50 m Abstand bekommt der Trackpunkt eine `1` als fünftes Element. Die Strecke dorthin zählt als Luftlinie, wird gestrichelt gezeichnet und in der Fahrt mit Dauer und km genannt. Nachrechnen per Routing-Dienst wäre möglich, ist aber nicht beauftragt.
- **Sicherung (0.5.0):** Daten hängen am Origin, ein Domainwechsel der App würde sie „verlieren“. Deshalb JSON-Sicherung/Wiederherstellung im Fahrtenbuch, Wiederherstellen ergänzt nur (nichts überschreiben, nichts löschen). Die App soll unter ihrer Adresse bleiben. Die Landing-Page liegt seit 0.5.2 in `public/ueber/` und wird mit der App hochgeladen (nicht auf der Hauptdomain: deren Nera-Deploy löscht fremde Ordner). Eigene Domain für später im Gespräch (Ideen z. B. radtacho.de, lenkertacho.de), noch nicht entschieden.
- **Rechtliches (0.5.0):** Impressum = Link auf `michael-becker-berlin.de/de/impressum.html`. Eigene `public/datenschutz.html` für die App (Hosting, Standort nur lokal, OSM-Kacheln), verweist für Betroffenenrechte auf die allgemeine Erklärung. Leaflet selbst gehostet, damit außer OSM kein Drittanbieter bleibt. Links aus der App mit `target="_blank"`, damit eine laufende Fahrt nicht weg-navigiert wird.
- **Offene App wird bei Updates nicht neu geladen**, das würde eine laufende Fahrt unterbrechen. Darin unterscheidet sie sich vom Wäsche-Tool.

## Technische Entscheidungen (bereits geklärt)

### Web-App statt native App

Eine Web-App reicht für den Anwendungsfall aus. Die Browser-APIs liefern alles Nötige:

- **Geolocation API** (`navigator.geolocation.watchPosition`) liefert laufend Position, Genauigkeit (`accuracy`), und meist direkt `speed` (m/s) und `heading` vom GPS. Voraussetzung: HTTPS und Standortfreigabe durch den Nutzer.
- **Distanz** wird aus aufeinanderfolgenden Koordinaten per Haversine-Formel aufsummiert. Punkte mit schlechter Genauigkeit (z. B. `accuracy > 30 m`) sollten verworfen werden, sonst „springt“ die Distanz im Stand.
- **Geschwindigkeit**: Wenn `speed` vom GPS `null` ist, aus Distanz/Zeit der letzten Punkte berechnen. Leicht glätten (gleitender Durchschnitt), damit die Anzeige nicht flackert.
- **Screen Wake Lock API** (`navigator.wakeLock.request('screen')`), damit das Display während der Fahrt nicht ausgeht. Wake Lock geht beim Tab-Wechsel verloren und muss bei `visibilitychange` neu angefordert werden.
- **Karte**: Leaflet + OpenStreetMap-Tiles. Eigene Position als Marker, gefahrener Track als Polyline, Karte folgt der Position („follow mode“, abschaltbar).
- **Speichern**: Tracks lokal in IndexedDB (oder localStorage für den Anfang). Export als GPX-Datei, damit Fahrten in anderen Tools (Komoot, Strava, …) nutzbar sind.
- **PWA**: `manifest.json` + Service Worker, damit die App auf den Homescreen gelegt werden kann, im Vollbild startet und die App-Shell offline verfügbar ist. Kartenkacheln benötigen weiterhin Internet (optional: Tile-Caching im Service Worker).

### Bekannte Einschränkungen des Web-Ansatzes

- Tracking läuft nur, solange der Tab im Vordergrund und der Bildschirm an ist. Bei Display aus oder App-Wechsel stoppt es (besonders strikt bei iOS Safari). Echtes Hintergrund-Tracking kann nur eine native App. Für „Handy am Lenker, Display an“ ist das kein Problem – deshalb der Wake Lock.
- GPS-Daten im Browser sind etwas gröber/verzögerter als nativ.
- Bluetooth-Sensoren (Puls, Trittfrequenz) wären nur per Web Bluetooth möglich (Chrome/Android, nicht iOS Safari) – vorerst nicht geplant.
- Akkuverbrauch ist weniger fein steuerbar als nativ.

## Ausbaustufen

### Stufe 1 – Tacho & Track (MVP)

- Einzelne `index.html` (oder kleines Vanilla-JS-Projekt ohne Build-Schritt), damit es schnell auf dem Handy testbar ist
- Großer, gut lesbarer Tacho (Geschwindigkeit, Distanz, Zeit, Ø-Geschwindigkeit) – hoher Kontrast, große Schrift, Dark Mode für draußen
- Start / Pause / Stopp
- Leaflet-Karte mit Position und Track
- Wake Lock
- Track lokal speichern, Liste vergangener Fahrten, GPX-Export
- PWA-Manifest + Service Worker

### Ideen für später (noch nicht beauftragt)

- **Einstellungen:** Auto-Pause (Standard aus), ggf. weitere Schwellenwerte.
- **Nur-Tacho-Ansicht:** Karte ausblenden, große Zahlen auf Schwarz. Das ist der wirksamste Hebel gegen Akku- und Datenverbrauch (siehe README → Akku und Stromsparmodus).
- **Kartenkacheln zwischenspeichern** im Service Worker, dabei die OSM-Tile-Usage-Policy beachten.

### Stufe 2 – Navigation (später)

Position und Track auf der Karte zeigen ist trivial. Echte Navigation braucht zusätzlich einen **Routing-Dienst**, der aus Start und Ziel eine Route berechnet, z. B.:

- OpenRouteService (API-Key, kostenloses Kontingent, Fahrrad-Profile)
- GraphHopper (API-Key, kostenloses Kontingent, Fahrrad-Profile)
- OSRM (öffentlicher Demo-Server oder selbst gehostet)

Die berechnete Route als Polyline auf der Leaflet-Karte zu zeichnen ist wieder einfach. Aufwändig sind erst: Abbiegehinweise in Echtzeit, Neuberechnung bei Abweichung von der Route, Sprachansagen. Für die Zieleingabe braucht man zusätzlich Geocoding (z. B. Nominatim).

## Hinweise für die Entwicklung

- Lokal testen auf dem Handy: Geolocation erfordert HTTPS (localhost ist ausgenommen). Für Tests im selben WLAN z. B. einen Dev-Server mit `--https` nutzen oder per `ngrok`/`cloudflared` tunneln, alternativ auf GitHub Pages/Netlify deployen.
- Im Desktop-Browser lässt sich Geolocation in den DevTools (Sensors) simulieren; für echte Tests aber auf dem Handy fahren.
- Bitte keine Frameworks mit schwerem Build-Setup für den MVP; Vanilla JS, HTML, CSS reichen. Leaflet per CDN einbinden.
- Alle Texte in der App auf Deutsch.

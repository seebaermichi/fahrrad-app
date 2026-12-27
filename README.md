# Fahrrad

Tacho und Track fürs Fahrrad, als Web-App für das iPhone am Lenker. Sie zeigt live Geschwindigkeit,
Distanz, Fahrzeit und Ø-Tempo, dazu die gefahrene Strecke auf einer Karte. Fahrten werden auf
dem Gerät gespeichert und lassen sich als GPX-Datei exportieren (Komoot, Strava, …).

**[App öffnen](https://fahrrad.michael-becker-berlin.de)** ·
[Vorstellung](https://fahrrad.michael-becker-berlin.de/ueber/) ·
[Änderungen](CHANGELOG.md) · [Mitmachen](CONTRIBUTING.md)

## Bedienung

1. Seite in Safari öffnen → Teilen → **Zum Home-Bildschirm** → App von dort starten.
2. Standort erlauben, am besten mit **„Genauer Standort“**. Oben links zeigt die GPS-Anzeige die
   Genauigkeit an: grün ab ±15 m, orange bis ±30 m, schlechtere Punkte landen nicht im Track.
3. Beim Öffnen erscheint **„Bereit zur Fahrt?“**. Ein Tipp darauf startet die Aufzeichnung
   und hält das Display an („Display an“ oben). Wer nur alte Fahrten ansehen will, tippt
   „Nicht jetzt“ und startet später über **Start**. Der Tipp ist nötig, weil iOS das
   Display-Anlassen nur nach einer Berührung erlaubt. Nach mehr als 5 Minuten im Hintergrund
   erscheint das Overlay wieder. Kommt man mit laufender Fahrt in die App zurück und iOS hat
   das Display-Anlassen beendet, holt ein Tipp aufs Overlay es zurück.
4. **Pause** hält Fahrzeit und Distanz an, z. B. im Café. Nach **Weiter** beginnt ein neues
   Teilstück, damit das Schieben während der Pause nicht als Strecke zählt.
5. **Tasche** (nur während der Aufzeichnung) schaltet in den **Taschen-Modus**: Der Bildschirm
   wird schwarz, nur Distanz und Fahrzeit stehen gedämpft in der Mitte. Die Aufzeichnung läuft
   weiter, die Karte wird erst danach wieder nachgezeichnet. Berührungen durch den Stoff
   bewirken nichts. Zum Entsperren **3 Sekunden auf das Schloss drücken**, der Ring füllt sich
   dabei. Das Display bleibt an, denn bei gesperrtem Display stoppt iOS das GPS (siehe unten).
   Damit ein Wischen in der Tasche die App nicht verlässt, hilft **Geführter Zugriff**
   (Einstellungen → Bedienungshilfen → Geführter Zugriff, dann in der App dreimal die
   Seitentaste drücken; in den Optionen „Automatische Sperre“ auf „Nie“).
6. **Stopp** fragt nach: *Speichern*, *Verwerfen* oder *Weiterfahren*. Die Aufzeichnung läuft
   während der Rückfrage weiter.
7. Über das **Listen-Symbol** oben rechts geht es ins **Fahrtenbuch** mit drei Reitern:
   - **Fahrten:** alle Fahrten. Ein Tipp zeigt Karte, Werte (auch Höhenmeter), **GPX
     exportieren** (öffnet das iOS-Teilen-Menü, z. B. „In Dateien sichern“) und Löschen.
   - **Statistik:** Kilometer dieser Woche, dieses Monats, dieses Jahres und gesamt, darunter
     je Tag, Woche (ab Montag) oder Monat mit Balken, Anzahl Fahrten, Fahrzeit und Höhenmetern.
     Eine Fahrt über Mitternacht zählt zum Starttag.
   - **Touren:** Fahrten mit gleichem Start und gleichem Ziel (je bis 100 m Abstand) sind eine
     Tour, auch wenn der Weg dazwischen anders war. Hin- und Rückweg sind zwei Touren. Bei
     Rundfahrten (Start = Ziel) muss zusätzlich die Länge auf 15 % passen. Eine Tour zeigt alle
     Wege auf einer Karte und vergleicht die Fahrten (Bestzeit, Abstand dazu, schnellste und
     kürzeste). **Benennen** gibt ihr einen Namen wie „Arbeit“. Spätere Fahrten mit demselben
     Start und Ziel landen automatisch darin.

   Unten im Fahrtenbuch stehen **Daten sichern** (siehe unten), die Versionsnummer und die Links
   zu Datenschutz und Impressum.

Das Halbkreis-Symbol schaltet die Darstellung um: automatisch → hell → dunkel. In praller Sonne
ist „hell“ meist besser lesbar.

Wer die Karte verschiebt, schaltet das Nachführen ab; **Folgen** unten rechts schaltet es wieder ein.

### Gut zu wissen

- **Display an lassen.** Im Browser misst die App nur, solange sie im Vordergrund ist und das
  Display an ist. Bei gesperrtem Display stoppt iOS das GPS. Nach dem Entsperren läuft es weiter,
  für die Lücke wird die Luftlinie gezählt. Lücken ab 15 Sekunden und 50 m (auch Tunnel) zeigt
  die Karte gestrichelt, die Fahrt im Fahrtenbuch nennt Dauer und geschätzte Strecke. Fürs
  Handy in der Tasche deshalb den Taschen-Modus nehmen statt das Display zu sperren.
- **Wird die App unterwegs beendet** (iOS räumt Speicher auf, Akku leer), ist die Fahrt nicht
  verloren. Sie wird alle 15 Sekunden zwischengespeichert und beim nächsten Öffnen als
  pausierte Fahrt wiederhergestellt.
- **Fahrzeit** zählt die Zeit ohne Pausen, Ø-Tempo = Distanz / Fahrzeit. Eine automatische
  Pause gibt es bewusst nicht: Stehzeit an der Ampel gehört zur Fahrt und zählt mit. Später
  ggf. als Einstellung.
- Die Fahrten liegen nur auf diesem iPhone (IndexedDB), und zwar fest an der Adresse der App.
  Wer die Website-Daten in Safari löscht oder die App vom Home-Bildschirm entfernt, löscht sie
  mit. Die App auf dem Home-Bildschirm hat außerdem einen eigenen Speicher, getrennt von Safari.
- **Daten sichern:** Im Fahrtenbuch unten erzeugt **Sicherung erstellen** eine JSON-Datei mit
  allen Fahrten und benannten Touren (Teilen-Menü → „In Dateien sichern“). **Sicherung
  wiederherstellen** liest sie wieder ein und ergänzt nur: Fahrten und Touren, die es schon
  gibt, bleiben unverändert, gelöscht wird nichts. Die gerade laufende Fahrt gehört nicht dazu.
  So kommen die Daten auf ein neues iPhone oder bei einem Umzug der App auf eine neue Adresse
  mit: alte Adresse öffnen, sichern, neue Adresse öffnen, wiederherstellen.
- Die Karte braucht Internet (OpenStreetMap). Die App selbst startet auch offline.

### Akku und Stromsparmodus

Die App braucht spürbar Strom, aber nicht wegen der Web-Technik: Eine native Fahrrad-App mit
Display an und Karte liegt in derselben Größenordnung. Die Zahlen sind Erfahrungswerte,
nicht gemessen.

| Verbraucher | Anteil | Bemerkung |
|---|---|---|
| Display | am größten | in der Sonne regelt iOS die Helligkeit hoch |
| GPS (genauer Standort) | mittel | läuft dauerhaft mit höchster Genauigkeit |
| Mobile Daten | gering bis mittel | Kartenkacheln werden unterwegs nachgeladen, bei schlechtem Netz mehr |
| Rechenleistung | gering | die Karte wird etwa einmal pro Sekunde nachgeführt |

- **Grobe Erwartung:** etwa 15–25 % Akku pro Stunde, in praller Sonne mit voller Helligkeit
  mehr. Ein voller Akku reicht etwa 4–6 Stunden. Für lange Touren eine Powerbank mitnehmen.
- **Wärme:** Wird das iPhone am Lenker in der Sonne heiß, besonders beim Laden, dimmt iOS das
  Display und drosselt das Gerät. Möglichst nicht in praller Sonne laden.
- **Sparen:** Dunkelmodus nutzen. Das iPhone 16 hat ein OLED-Display, auf dem Schwarz fast
  keinen Strom braucht. Nur wenn er in der Sonne schlecht lesbar ist, auf hell wechseln.
  Die Helligkeit nicht dauerhaft auf Maximum stellen, automatische Helligkeit reicht meist.
- **Taschen-Modus:** schwarzer Bildschirm, keine Kartenarbeit. Auf OLED-Displays (iPhone 12 und
  neuer, 11 Pro, X/XS) braucht dann fast nur noch das GPS Strom. Auf LCD-Displays (iPhone 11,
  XR, SE) leuchtet die Hintergrundbeleuchtung trotzdem, die Ersparnis ist kleiner.

**Stromsparmodus:**

- iOS setzt die automatische Sperre dabei fest auf 30 Sekunden. Das Display-Anlassen der App
  übersteuert das: Auf dem iPhone 16 bleibt das Display auch im Stromsparmodus an (getestet im
  Dezember 2026).
- Das GPS misst normal weiter.
- Prozessor und Bildwiederholrate werden gedrosselt, die Karte scrollt etwas weniger flüssig.
  Für die App ist das unkritisch.
- Die Ersparnis ist moderat, weil der größte Verbraucher, das Display, ohnehin an bleiben muss.

Den Akkustand kann die App nicht anzeigen, Safari gibt ihn Web-Apps nicht heraus.

## Hosting

Wie beim [Wäsche-Tool](https://github.com/seebaermichi/waesche-tool): statische Dateien per FTP ins Doc-Root einer (Sub-)Domain, z. B.
`fahrrad.deine-domain.de`. **HTTPS ist Pflicht**, sonst gibt Safari keinen Standort heraus.
Es gibt keinen Build-Schritt, kein Backend und keine Geheimnisse.

Hochgeladen wird **der Inhalt von `public/`**:

```
index.html  app.js  style.css
datenschutz.html         Datenschutzhinweise der App
ueber/                   Landing-Page (Vorstellung der App)
vendor/leaflet/          Leaflet 1.9.4 (JS, CSS, Bilder, Lizenz)
sw.js                    Service Worker (App offline startbar)
manifest.webmanifest
icon-180.png  icon-192.png  icon-512.png
.htaccess                Seite und Skripte nicht ungeprüft cachen
```

Die `.htaccess` nicht vergessen, viele FTP-Programme blenden Dateien mit Punkt am Anfang aus.
Ohne sie zeigt Safari nach einem Update tagelang die alte Version. Die Pfade sind relativ,
ein Unterordner statt Subdomain geht also auch.

### Selbst betreiben: vorher anpassen

Wer die App unter eigener Adresse veröffentlicht, ersetzt die Angaben des Autors durch eigene:

- **Impressum und Datenschutz:** `public/datenschutz.html` (Verantwortlicher, E-Mail, Hoster,
  Links) sowie die Links in `public/index.html` und `public/ueber/index.html`.
- **Landing-Page:** Adressen (`canonical`, `og:url`, `og:image`), angezeigte Adresse und Name in
  `public/ueber/index.html`, oder den Ordner samt den Links darauf weglassen.
- **Kartenkacheln:** Sie kommen vom Server der OpenStreetMap Foundation. Dafür gilt deren
  [Tile Usage Policy](https://operations.osmfoundation.org/policies/tiles/). Für viele Nutzer
  einen anderen Anbieter eintragen (`TILE_URL` und `TILE_ATTRIBUTION` in `public/app.js`) und die
  Datenschutzhinweise anpassen.

### Update veröffentlichen

1. Versionsnummer an **zwei** Stellen gleich hochzählen: `APP_VERSION` oben in `public/app.js`
   und `VERSION` oben in `public/sw.js`.
2. Änderungen in `CHANGELOG.md` festhalten.
3. Auf `main` pushen, der Rest läuft automatisch (siehe unten).
4. Tag `vX.Y.Z` auf den Commit setzen und pushen, dazu ein GitHub-Release mit dem Text aus dem
   Changelog anlegen.

Durch die neue `sw.js` installiert der Browser den neuen Service Worker. Anders als beim
Wäsche-Tool lädt sich die offene App dabei **nicht** selbst neu, das würde eine laufende Fahrt
unterbrechen. Die neue Version ist beim nächsten Start der App da. Die aktuelle Nummer steht
unten in der Fahrtenliste.

### Automatisch hochladen (GitHub Actions)

`.github/workflows/deploy.yml` lädt `public/` bei jedem Push auf `main` per FTPS hoch, wie beim
Wäsche-Tool und mit demselben FTP-Zugang. Er landet auf dem Server in `/apps/`, die App liegt
dort in **`/apps/fahrrad-app/`**. Dieser Ordner ist im Workflow fest eingetragen.

Einzutragen unter *Settings → Secrets and variables → Actions*: `FTP_HOST`, `FTP_USER` und
`FTP_PASS`. Ohne Secrets (etwa in einem Fork) wird nichts hochgeladen.

Unter *Actions → Deploy → Run workflow* gibt es zwei Schalter:

- **Nur anzeigen:** Probelauf ohne Upload.
- **Erste Installation:** legt den Ordner an und lädt auch die `.htaccess` hoch. Ohne diesen
  Schalter lädt der Workflow nur in einen Ordner, in dem die Fahrrad-App schon liegt.

Der Workflow löscht nichts. Entfernte Dateien und Änderungen an der `.htaccess` also von Hand
auf dem Server nachziehen.

## Landing-Page

Die Vorstellungsseite liegt in `public/ueber/` und ist unter
**https://fahrrad.michael-becker-berlin.de/ueber/** erreichbar. Sie wird mit der App hochgeladen
und nutzt deren Icons und Manifest. Diese Adresse eignet sich zum Weitergeben, die App selbst
bleibt unter `/`. Die Seite ist eine einzelne HTML-Datei ohne Skripte und ohne fremde Server.
Das Handy darauf ist mit HTML/CSS nachgebaut, kein Screenshot, und muss bei größeren Änderungen
an der App von Hand angepasst werden.

Die App verlinkt sie im Start-Overlay und unten im Fahrtenbuch („Über die App“). Impressum und
allgemeine Datenschutzerklärung sind die der Hauptdomain, dazu `public/datenschutz.html` für die
App.

Lokal ansehen: Server wie unter „Entwicklung“ starten, dann http://localhost:8000/ueber/.

## Entwicklung

```bash
python3 -m http.server 8000 -d public   # dann http://localhost:8000
```

`localhost` gilt auch ohne HTTPS als sicher, Geolocation funktioniert dort. In Chrome lässt sich
der Standort in den DevTools unter *Sensors* simulieren. Für echte Tests aufs Rad, über die
gehostete HTTPS-Version.

Icons neu erzeugen (Node, ohne Abhängigkeiten): `node scripts/make-icon.mjs`

## Technik

Vanilla JS, HTML und CSS ohne Build. [Leaflet](https://leafletjs.com) 1.9.4 liegt seit Version
0.5.0 selbst gehostet in `public/vendor/leaflet/` (unverändert aus dem npm-Paket, gleiche
Prüfsummen wie vorher auf unpkg). So lädt die App nichts mehr von fremden Servern außer den
Kartenkacheln, das hält die Datenschutzhinweise kurz. Kartendaten © OpenStreetMap-Mitwirkende.

- **Geschwindigkeit:** `coords.speed` vom GPS, sonst aus den letzten beiden Fixes berechnet.
  Nur aus Fixes mit Genauigkeit bis 25 m. Werte, die eine Beschleunigung über 3 m/s² bedeuten
  würden, gelten als GPS-Sprung und werden verworfen (sonst zeigte die App direkt nach dem
  Öffnen im Stand mal 37 km/h). Geglättet per Median über 5 Werte. **Max. Tempo** zählt nur,
  wenn es mindestens 3 Sekunden anlag.
- **Höhenmeter ↑:** Summe aller Anstiege einer Fahrt, Abfahrten werden nicht abgezogen (wie
  „Höhenmeter“ bei Komoot und Strava). Berechnet aus der GPS-Höhe der Trackpunkte. Gleitendes Mittel über 5 Punkte, dann
  zählen nur Anstiege ab 5 m über dem letzten Bezugspunkt. Grob wie bei einfachen
  Fahrrad-Apps; Komoot und Strava rechnen mit Geländemodellen genauer.
- **Distanz:** Haversine über die Track-Punkte. Verworfen werden Punkte mit Genauigkeit
  schlechter als 30 m, Schritte unter 5 m, Positionsrauschen im Stand und Sprünge über 90 km/h.
- **Speicher:** IndexedDB (Version 2) mit den Stores `rides` (Zusammenfassung mit Start, Ziel,
  Höhenmetern), `tracks` (Punkte), `state` (laufende Fahrt) und `tours` (benannte Touren).
  Fahrten von vor Version 0.3.0 bekommen Start, Ziel und Höhenmeter beim ersten Öffnen des
  Fahrtenbuchs aus ihrem Track nachgetragen.
- **Sicherung:** JSON mit `app: "fahrrad"`, `format: 1`, `rides`, `tracks` (Punkte je Fahrt-ID)
  und `tours`. Beim Einlesen geprüft; eine Sicherung mit höherem `format` lehnt eine ältere App
  ab. Fahrt-IDs sind die Startzeit in ms, darüber wird beim Ergänzen abgeglichen.
- **Wake Lock** wird bei Start/Weiter angefordert und nach jedem Zurückkehren in die App erneuert.

## Lizenz

[MIT](LICENSE) © Michael Becker

Enthalten bzw. genutzt, mit eigenen Lizenzen:

- [Leaflet](https://leafletjs.com) 1.9.4, BSD-2-Clause, siehe
  [`public/vendor/leaflet/LICENSE.txt`](public/vendor/leaflet/LICENSE.txt)
- Kartendaten © [OpenStreetMap-Mitwirkende](https://www.openstreetmap.org/copyright), ODbL. Sie
  werden beim Benutzen geladen und liegen nicht im Repository.

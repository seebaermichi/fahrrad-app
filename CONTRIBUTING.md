# Mitmachen · Contributing

*English summary below.*

Fehler und Ideen gern als [Issue](../../issues), kleine Korrekturen direkt als Pull Request. Bei
größeren Änderungen bitte erst ein Issue anlegen, damit wir uns über den Weg einig sind.

**Bitte keine echten Fahrten anhängen:** GPX-Dateien, Sicherungen und Screenshots der Karte
verraten oft, wo jemand wohnt.

## Fehler melden

Hilfreich sind Gerät, iOS- bzw. Android-Version, Browser oder Home-Bildschirm-App und die
Versionsnummer der App (unten im Fahrtenbuch).

## Entwickeln

```bash
python3 -m http.server 8000 -d public   # dann http://localhost:8000
```

Es gibt keinen Build und keine Abhängigkeiten. Den Standort simulieren die DevTools von Chrome
unter *Sensors*. Änderungen an GPS, Display-Anlassen oder Taschen-Modus bitte auf einem echten
Handy testen und im Pull Request nennen, auf welchem.

Vor dem Pull Request:

```bash
node --check public/app.js && node --check public/sw.js
```

Die Versionsnummer bitte nicht ändern, sie wird beim Veröffentlichen hochgezählt.

## Bewusste Entscheidungen

- **Vanilla JS, kein Framework, kein Build.**
- **Keine fremden Server** außer für die Kartenkacheln, kein Tracking. Fahrten bleiben auf dem
  Gerät.
- **Keine automatische Pause:** Stehzeit an der Ampel gehört zur Fahrt. Denkbar höchstens als
  Einstellung, die standardmäßig aus ist.
- **Kein automatischer Start** beim Losfahren, die Fahrt beginnt mit einem Tipp.
- **Kein Neuladen bei Updates,** das würde eine laufende Fahrt unterbrechen.
- **Texte und Kommentare auf Deutsch.**

---

## English summary

Bug reports and small pull requests are welcome; please open an issue before larger changes.
**Don't attach real rides** (GPX files, backups, map screenshots), as they often reveal where
someone lives. There is no build step: serve `public/` locally and simulate the location in Chrome
DevTools. Please test GPS and wake lock changes on a real phone. Deliberate choices: vanilla JS, no
third-party servers except map tiles, no auto-pause, no auto-start, German UI.

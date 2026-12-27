// Fahrrad-App – Tacho, Track und Fahrtenbuch. Vanilla JS ohne Build-Schritt.
//
// Bei jedem Release die Versionsnummer hier UND in sw.js hochzählen (siehe README).
const APP_VERSION = '0.5.2'

;(() => {
  'use strict'

  // --- Einstellungen ---------------------------------------------------------

  const MAX_ACCURACY = 30 // m – schlechtere Punkte kommen nicht in den Track
  const MIN_STEP = 5 // m – kleinere Sprünge sind meist GPS-Rauschen im Stand
  const MAX_SPEED = 25 // m/s (90 km/h) – schnellere „Sprünge“ sind Ausreißer
  const STILL_SPEED = 0.8 // m/s – darunter gilt man als stehend
  const STALE_AFTER = 8000 // ms ohne neuen Fix bzw. Tempowert → Geschwindigkeit unbekannt
  const SAVE_EVERY = 15000 // ms – laufende Fahrt zwischenspeichern
  const SPEED_ACCURACY = 25 // m – ungenauere Fixes liefern kein Tempo (z. B. WLAN-Ortung beim Start)
  const MAX_ACCEL = 3 // m/s² – schnelleres Beschleunigen schafft kein Rad, das ist ein GPS-Sprung
  const SMOOTHING = 5 // Anzahl Werte im gleitenden Median
  const MAX_HOLD = 3000 // ms – so lange muss ein Tempo anliegen, um als Max-Tempo zu zählen
  const ELE_SMOOTH = 2 // Punkte links und rechts im gleitenden Mittel der Höhe
  const ELE_THRESHOLD = 5 // m – kleinere Höhenänderungen sind GPS-Rauschen
  const TOUR_RADIUS = 100 // m – so nah müssen Start und Ziel liegen, damit es dieselbe Tour ist
  const LOOP_TOLERANCE = 0.15 // Rundfahrten: Distanz darf höchstens 15 % abweichen
  const MIN_TOUR_DISTANCE = 500 // m – kürzere Fahrten (versehentlich gestartet) bilden keine Tour
  const READY_AGAIN_AFTER = 5 * 60000 // ms im Hintergrund, nach denen das Start-Overlay wiederkommt
  const GAP_AFTER = 15000 // ms ohne brauchbaren Fix (Display gesperrt, Tunnel) → Lücke im Track
  const GAP_MIN_DISTANCE = 50 // m – kürzere Lücken fallen auf der Karte nicht auf
  const POCKET_HOLD = 3000 // ms gedrückt halten, um den Taschen-Modus zu verlassen

  // --- Hilfsfunktionen -------------------------------------------------------

  const $ = (id) => document.getElementById(id)

  const fmt1 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  const fmt2 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const fmtDate = new Intl.DateTimeFormat('de-DE', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
  const fmtTime = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })

  function formatDuration(ms) {
    const total = Math.max(0, Math.floor(ms / 1000))
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    const s = total % 60
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  }

  function formatKm(meters) {
    return fmt2.format(meters / 1000)
  }

  function averageKmh(meters, ms) {
    return ms > 0 ? meters / 1000 / (ms / 3600000) : 0
  }

  /** Entfernung zweier Koordinaten in Metern (Haversine). */
  function haversine(lat1, lon1, lat2, lon2) {
    const R = 6371000
    const rad = Math.PI / 180
    const dLat = (lat2 - lat1) * rad
    const dLon = (lon2 - lon1) * rad
    const a =
      Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)))
  }

  const round = (value, digits) => Math.round(value * 10 ** digits) / 10 ** digits

  const fmt0 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 })

  function formatAscent(meters) {
    return meters == null ? '–' : `${fmt0.format(meters)} m`
  }

  /** Kurze Dauer für Listen, z. B. „1:05 h“. */
  function formatHours(ms) {
    const min = Math.round(ms / 60000)
    return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')} h`
  }

  const dist = (a, b) => haversine(a[0], a[1], b[0], b[1])

  function median(values) {
    const sorted = [...values].sort((a, b) => a - b)
    const mid = sorted.length >> 1
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  }

  /**
   * Höhenmeter bergauf. Die GPS-Höhe schwankt um ±10 m und mehr: Einfach jedes Auf und Ab zu
   * addieren, ergäbe auch im Flachen Hunderte Meter. Deshalb erst glätten (gleitendes Mittel),
   * dann nur Anstiege zählen, die mindestens ELE_THRESHOLD über dem letzten Bezugspunkt liegen.
   * Ergibt null, wenn der Track keine Höhenwerte hat.
   */
  function ascentOf(segments) {
    let total = null
    for (const segment of segments) {
      const ele = segment.map((p) => p[3]).filter((e) => e != null && Number.isFinite(e))
      if (ele.length < 2) continue
      total ??= 0
      const smooth = ele.map((_, i) => {
        const part = ele.slice(Math.max(0, i - ELE_SMOOTH), i + ELE_SMOOTH + 1)
        return part.reduce((a, b) => a + b, 0) / part.length
      })
      let ref = smooth[0]
      for (const e of smooth) {
        if (e - ref >= ELE_THRESHOLD) {
          total += e - ref
          ref = e
        } else if (ref - e >= ELE_THRESHOLD) {
          ref = e
        }
      }
    }
    return total == null ? null : Math.round(total)
  }

  // Ein Trackpunkt ist [lat, lon, t, ele|null] oder [lat, lon, t, ele|null, 1]. Die 1 heißt: Vor
  // diesem Punkt fehlte das GPS (Display gesperrt, Tunnel). Die Strecke dorthin ist nur als
  // Luftlinie gezählt und wird gestrichelt gezeichnet.
  const isGapPoint = (p) => p[4] === 1

  /** Start, Ziel, Höhenmeter und Lücken ohne GPS für die Zusammenfassung einer Fahrt. */
  function trackFacts(segments) {
    const filled = segments.filter((s) => s.length)
    const first = filled[0]?.[0]
    const last = filled.at(-1)?.at(-1)
    let gapMs = 0
    let gapDistance = 0
    for (const s of filled) {
      for (let i = 1; i < s.length; i++) {
        if (!isGapPoint(s[i])) continue
        gapMs += s[i][2] - s[i - 1][2]
        gapDistance += dist(s[i - 1], s[i])
      }
    }
    return {
      from: first ? [first[0], first[1]] : null,
      to: last ? [last[0], last[1]] : null,
      ascent: ascentOf(filled),
      gapMs,
      gapDistance,
    }
  }

  /** Kurze Dauer für Lücken, z. B. „40 s“ oder „12 min“. */
  function formatGap(ms) {
    return ms < 60000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60000)} min`
  }

  // --- Speicher (IndexedDB) ----------------------------------------------------
  //
  // rides:  Zusammenfassung je Fahrt (für die Liste, klein)
  // tracks: die Punkte je Fahrt (nur für Details/Export geladen)
  // state:  die gerade laufende Fahrt, damit sie einen Absturz/Reload übersteht
  // tours:  benannte Touren (Name + Start/Ziel), ab Datenbank-Version 2

  const db = (() => {
    let opening
    function open() {
      opening ??= new Promise((resolve, reject) => {
        const req = indexedDB.open('fahrrad', 2)
        req.onupgradeneeded = (event) => {
          const d = req.result
          if (event.oldVersion < 1) {
            d.createObjectStore('rides', { keyPath: 'id' })
            d.createObjectStore('tracks')
            d.createObjectStore('state')
          }
          if (event.oldVersion < 2) d.createObjectStore('tours', { keyPath: 'id' })
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      return opening
    }

    async function run(store, mode, fn) {
      const d = await open()
      return new Promise((resolve, reject) => {
        const tx = d.transaction(store, mode)
        const result = fn(tx.objectStore(store))
        tx.oncomplete = () => resolve(result?.result)
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error)
      })
    }

    return {
      get: (store, key) => run(store, 'readonly', (s) => s.get(key)),
      getAll: (store) => run(store, 'readonly', (s) => s.getAll()),
      put: (store, value, key) => run(store, 'readwrite', (s) => s.put(value, key)),
      del: (store, key) => run(store, 'readwrite', (s) => s.delete(key)),
    }
  })()

  // --- Zustand -----------------------------------------------------------------

  /** 'idle' | 'recording' | 'paused' */
  let status = 'idle'
  /** { id, start, segments: [[lat, lon, t, ele|null], …][], distance, movingMs, maxSpeed } */
  let ride = null
  let resumedAt = 0 // Zeitpunkt des letzten Start/Weiter, solange status === 'recording'

  let lastFix = null // letzter GPS-Fix überhaupt (für Anzeige und Geschwindigkeit)
  let speedSamples = []
  let speedRef = null // { v, t } – letzter übernommener Rohwert, für die Beschleunigungsprüfung
  let speedAt = 0 // Zeitpunkt des letzten übernommenen Tempowerts
  let speedHistory = [] // [t, v] geglättet – für das Max-Tempo
  let currentSpeed = null // m/s, geglättet
  let geoDenied = false
  let follow = true
  let wakeLock = null
  let lastSave = 0
  let hiddenSince = 0
  let lastGoodT = null // Zeit des letzten ausreichend genauen Fixes während der Aufzeichnung
  let pocket = false // Taschen-Modus: schwarzer Bildschirm, Karte wird nicht nachgeführt

  function movingMs() {
    if (!ride) return 0
    return ride.movingMs + (status === 'recording' ? Date.now() - resumedAt : 0)
  }

  function currentSegment() {
    return ride.segments[ride.segments.length - 1]
  }

  // --- Karte ---------------------------------------------------------------------

  const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
  const TILE_ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'

  function accentColor() {
    return getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()
  }

  // Leaflet fordert eine Kachel, die einmal nicht geladen hat, nie wieder an: Sie gilt als fertig
  // und bleibt leer, bis man weit genug weg ist. Unterwegs reicht dafür ein kurzer Funkaussetzer
  // (Zellwechsel, App kommt aus dem Hintergrund), und die Karte bleibt trotz vollem Empfang grau.
  // Deshalb fehlgeschlagene Kacheln mit wachsendem Abstand erneut laden, und sofort, sobald das
  // Netz zurück ist oder die App wieder in den Vordergrund kommt.
  const TILE_RETRY_MS = [1000, 3000, 10000, 30000]
  const tileLayers = new Set()

  function addTiles(target) {
    const layer = L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTRIBUTION }).addTo(target)
    layer.failed = new Map() // <img> → { url, tries, timer }
    layer.on('tileerror', ({ tile }) => {
      const entry = layer.failed.get(tile) ?? { url: tile.src, tries: 0, timer: null }
      layer.failed.set(tile, entry)
      clearTimeout(entry.timer)
      const delay = TILE_RETRY_MS[Math.min(entry.tries, TILE_RETRY_MS.length - 1)]
      entry.timer = setTimeout(() => retryTile(layer, tile), delay)
    })
    layer.on('tileload', ({ tile }) => {
      clearTimeout(layer.failed.get(tile)?.timer)
      layer.failed.delete(tile)
    })
    layer.on('tileunload', ({ tile }) => {
      clearTimeout(layer.failed.get(tile)?.timer)
      layer.failed.delete(tile)
    })
    layer.on('remove', () => {
      for (const entry of layer.failed.values()) clearTimeout(entry.timer)
      layer.failed.clear()
      tileLayers.delete(layer)
    })
    tileLayers.add(layer)
    return layer
  }

  function retryTile(layer, tile) {
    const entry = layer.failed.get(tile)
    if (!entry || !tile.isConnected) return
    clearTimeout(entry.timer)
    entry.tries++
    // Safari lädt nicht neu, wenn man dieselbe Adresse noch einmal setzt. Erst entfernen, dann
    // im nächsten Takt wieder setzen – das löst einen echten neuen Abruf aus.
    tile.removeAttribute('src')
    setTimeout(() => {
      if (layer.failed.get(tile) === entry) tile.src = entry.url
    }, 0)
  }

  function retryFailedTiles() {
    for (const layer of tileLayers) for (const tile of [...layer.failed.keys()]) retryTile(layer, tile)
  }

  window.addEventListener('online', retryFailedTiles)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') retryFailedTiles()
  })

  const map = L.map('map', { zoomControl: false, attributionControl: true }).setView(
    [51.1657, 10.4515], // Mitte Deutschlands, bis der erste Fix kommt
    6,
  )
  addTiles(map)
  map.attributionControl.setPrefix(false)

  const trackLayer = L.layerGroup().addTo(map)
  let trackLines = []
  let liveLine = null // die Linie, an die neue Punkte angehängt werden
  const accuracyCircle = L.circle([0, 0], {
    radius: 0,
    stroke: false,
    fillOpacity: 0.12,
    interactive: false,
  })
  const positionMarker = L.circleMarker([0, 0], {
    radius: 8,
    weight: 3,
    color: '#ffffff',
    fillOpacity: 1,
    interactive: false,
  })

  function styleMapLayers() {
    const color = accentColor()
    positionMarker.setStyle({ fillColor: color })
    accuracyCircle.setStyle({ fillColor: color })
    for (const line of trackLines) line.setStyle({ color })
  }

  const latLng = (p) => [p[0], p[1]]
  const GAP_STYLE = { dashArray: '1 10', weight: 4, opacity: 0.8 }

  function liveStyle(gap) {
    const style = { color: accentColor(), weight: 5, opacity: 0.9, lineJoin: 'round' }
    return gap ? { ...style, ...GAP_STYLE } : style
  }

  /**
   * Track auf eine Karte zeichnen: durchgehende Stücke als Linie, Lücken ohne GPS gestrichelt.
   * Gibt alle Linien zurück und die letzte durchgehende (zum Weiterzeichnen).
   */
  function drawTrack(target, segments, style) {
    const lines = []
    let last = null
    for (const segment of segments) {
      let run = []
      const flush = () => {
        if (!run.length) return
        last = L.polyline(run.map(latLng), style).addTo(target)
        lines.push(last)
      }
      segment.forEach((p, i) => {
        if (i > 0 && isGapPoint(p)) {
          flush()
          run = []
          lines.push(L.polyline([latLng(segment[i - 1]), latLng(p)], { ...style, ...GAP_STYLE }).addTo(target))
        }
        run.push(p)
      })
      flush()
    }
    return { lines, last }
  }

  function addLiveLine(points, gap = false) {
    const line = L.polyline(points, liveStyle(gap)).addTo(trackLayer)
    trackLines.push(line)
    return line
  }

  function drawWholeTrack() {
    trackLayer.clearLayers()
    trackLines = []
    liveLine = null
    if (!ride) return
    const { lines, last } = drawTrack(trackLayer, ride.segments, liveStyle())
    trackLines = lines
    if (currentSegment().length) liveLine = last
  }

  function setFollow(on) {
    follow = on
    $('btn-follow').hidden = on
    if (on && lastFix) map.setView([lastFix.lat, lastFix.lon], Math.max(map.getZoom(), 16))
  }

  // Wer die Karte verschiebt, will sich umsehen – dann nicht mehr automatisch nachführen.
  map.on('dragstart', () => setFollow(false))
  $('btn-follow').addEventListener('click', () => setFollow(true))

  // --- GPS ---------------------------------------------------------------------------

  // Direkt nach dem Öffnen ortet das iPhone oft erst per WLAN/Mobilfunk (±50–100 m). Kommt dann
  // das GPS dazu, springt die Position – und mit ihr das Tempo, auch im Stand. Darum:
  // 1. Tempo nur aus genauen Fixes, auch wenn das iPhone selbst einen Wert mitliefert.
  // 2. Unmögliche Beschleunigung verwerfen (Bezug: letzter übernommener Wert).
  // 3. Median statt Mittelwert: Ein einzelner Ausreißer verschiebt die Anzeige nicht.
  function updateSpeed(fix) {
    if (fix.acc > SPEED_ACCURACY) return
    let speed = fix.speed
    if (speed == null || !(speed >= 0)) {
      // Kein Wert vom GPS: aus den letzten beiden ausreichend genauen Fixes berechnen.
      speed = null
      if (lastFix && lastFix.acc <= SPEED_ACCURACY) {
        const dt = (fix.t - lastFix.t) / 1000
        if (dt >= 0.5 && dt <= 10) speed = haversine(lastFix.lat, lastFix.lon, fix.lat, fix.lon) / dt
      }
    }
    if (speed == null) return

    if (speedRef && fix.t - speedRef.t > 5000) {
      speedSamples = []
      speedHistory = []
      speedRef = null
    }
    // Ohne Bezug (Start, längere Lücke) wie aus dem Stand: höchstens MAX_ACCEL in einer Sekunde.
    const ref = speedRef ?? { v: 0, t: fix.t - 1000 }
    const dt = Math.max(0, (fix.t - ref.t) / 1000)
    if (speed > ref.v + MAX_ACCEL * dt) return
    speedRef = { v: speed, t: fix.t }
    speedAt = Date.now()

    speedSamples.push(speed)
    if (speedSamples.length > SMOOTHING) speedSamples.shift()
    currentSpeed = median(speedSamples)
    if (currentSpeed < 0.4) currentSpeed = 0 // unter ~1,5 km/h: Stillstand

    if (status === 'recording') updateMaxSpeed(fix.t)
  }

  /** Max-Tempo: das höchste Tempo, das mindestens MAX_HOLD lang durchgehend anlag. */
  function updateMaxSpeed(t) {
    speedHistory.push([t, currentSpeed])
    speedHistory = speedHistory.filter(([ht]) => ht >= t - MAX_HOLD)
    if (speedHistory.length < 3 || t - speedHistory[0][0] < MAX_HOLD - 1000) return
    const held = Math.min(...speedHistory.map(([, v]) => v))
    ride.maxSpeed = Math.max(ride.maxSpeed, held)
  }

  function addToTrack(fix) {
    if (fix.acc > MAX_ACCURACY) return
    // Lücken an den Fixes messen, nicht an den Trackpunkten: Im Stand kommen weiter Fixes, sie
    // landen nur nicht im Track. Bei gesperrtem Display kommt gar nichts.
    const sinceGood = lastGoodT == null ? 0 : fix.t - lastGoodT
    lastGoodT = fix.t
    const point = [round(fix.lat, 6), round(fix.lon, 6), fix.t, fix.ele == null ? null : round(fix.ele, 1)]
    const segment = currentSegment()
    const last = segment[segment.length - 1]
    let gap = false

    if (last) {
      const d = haversine(last[0], last[1], point[0], point[1])
      const dt = (point[2] - last[2]) / 1000
      if (d < MIN_STEP) return
      // Im Stand wandert die Position im Rahmen der Genauigkeit – das ist keine Strecke.
      if (fix.speed != null && fix.speed >= 0 && fix.speed < STILL_SPEED && d < fix.acc) return
      // Unplausibel schneller Sprung (nach längerer Lücke, z. B. Display aus, aber zulassen).
      if (dt > 0 && dt < 60 && d / dt > MAX_SPEED) return
      ride.distance += d
      if (sinceGood > GAP_AFTER && d >= GAP_MIN_DISTANCE) {
        gap = true
        point.push(1)
        toast(`${formatGap(sinceGood)} ohne GPS – Strecke als Luftlinie geschätzt`)
      }
    }

    segment.push(point)
    if (pocket) return // Karte wird beim Verlassen des Taschen-Modus komplett neu gezeichnet
    if (gap) {
      addLiveLine([latLng(last), latLng(point)], true)
      liveLine = null
    }
    liveLine ??= addLiveLine([])
    liveLine.addLatLng(latLng(point))
  }

  function onPosition(pos) {
    const c = pos.coords
    const fix = {
      lat: c.latitude,
      lon: c.longitude,
      acc: c.accuracy,
      ele: c.altitude,
      speed: c.speed,
      t: pos.timestamp || Date.now(),
    }
    geoDenied = false

    updateSpeed(fix)
    if (status === 'recording') addToTrack(fix)
    lastFix = fix

    if (status === 'recording' && Date.now() - lastSave > SAVE_EVERY) saveCurrent()
    if (pocket) {
      renderPocket()
      return
    }
    showPosition(fix)
    render()
  }

  function showPosition(fix) {
    const latlng = [fix.lat, fix.lon]
    const isFirst = !map.hasLayer(positionMarker)
    positionMarker.setLatLng(latlng)
    accuracyCircle.setLatLng(latlng).setRadius(fix.acc)
    if (isFirst) {
      accuracyCircle.addTo(map)
      positionMarker.addTo(map)
      map.setView(latlng, 16)
    } else if (follow) map.panTo(latlng, { animate: true, duration: 0.5 })
  }

  function onPositionError(err) {
    if (err.code === err.PERMISSION_DENIED) geoDenied = true
    renderGps()
  }

  function startGeolocation() {
    if (!('geolocation' in navigator)) {
      geoDenied = true
      renderGps()
      return
    }
    navigator.geolocation.watchPosition(onPosition, onPositionError, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 20000,
    })
  }

  // --- Wake Lock ---------------------------------------------------------------------

  // Die Anfrage selbst geht synchron raus (wichtig: iOS erlaubt sie nur direkt im Tipp). Eine
  // zweite Anfrage, während die erste noch läuft, wartet nur mit – sonst könnte ihr Fehlschlag
  // die erfolgreiche erste wieder überschreiben.
  let wakeLockPending = null

  function requestWakeLock() {
    if (!('wakeLock' in navigator) || wakeLock || document.visibilityState !== 'visible') {
      return Promise.resolve()
    }
    wakeLockPending ??= navigator.wakeLock
      .request('screen')
      .then((lock) => {
        wakeLock = lock
        lock.addEventListener('release', () => {
          if (wakeLock === lock) wakeLock = null
          renderWake()
        })
      })
      .catch(() => {})
      .finally(() => {
        wakeLockPending = null
        renderWake()
      })
    return wakeLockPending
  }

  async function releaseWakeLock() {
    const lock = wakeLock
    wakeLock = null
    try {
      await lock?.release()
    } catch {}
    renderWake()
  }

  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible') {
      if (status === 'idle') {
        // Länger weg gewesen (z. B. App am nächsten Tag wieder geöffnet): wieder direkt starten lassen.
        if (Date.now() - hiddenSince > READY_AGAIN_AFTER) showReady()
        return
      }
      await requestWakeLock()
      // iOS gibt die Sperre ohne Berührung evtl. nicht wieder her – dann einmal antippen lassen.
      if (!wakeLock && 'wakeLock' in navigator) showReady()
    } else {
      hiddenSince = Date.now()
      cancelHold()
      if (status !== 'idle') saveCurrent()
    }
  })
  window.addEventListener('pagehide', () => {
    if (status !== 'idle') saveCurrent()
  })

  // --- Fahrt steuern ---------------------------------------------------------------

  function freshFix() {
    return lastFix && Date.now() - lastFix.t < STALE_AFTER ? lastFix : null
  }

  async function start() {
    await restoring
    if (status !== 'idle') return
    if (geoDenied) {
      await ask({
        title: 'Standort nicht freigegeben',
        text:
          'Ohne Standort kann die App weder Tempo noch Strecke messen. Auf dem iPhone: ' +
          'Einstellungen → Datenschutz & Sicherheit → Ortungsdienste → Safari-Websites → ' +
          '„Beim Verwenden der App“ und „Genauer Standort“ einschalten. Danach die App neu öffnen.',
        buttons: [{ label: 'OK', value: 'ok', kind: 'primary' }],
      })
      return
    }

    speedHistory = []
    ride = {
      id: Date.now(),
      start: Date.now(),
      segments: [[]],
      distance: 0,
      movingMs: 0,
      maxSpeed: 0,
    }
    drawWholeTrack()
    status = 'recording'
    resumedAt = Date.now()
    lastGoodT = null
    const fix = freshFix()
    if (fix) addToTrack(fix)
    setFollow(true)
    requestWakeLock()
    saveCurrent()
    render()
  }

  function pause() {
    if (status !== 'recording') return
    ride.movingMs += Date.now() - resumedAt
    status = 'paused'
    saveCurrent()
    render()
  }

  function resume() {
    if (status !== 'paused') return
    // Neues Teilstück: Was während der Pause passiert (Rad schieben, Café), zählt nicht.
    if (currentSegment().length > 0) {
      ride.segments.push([])
      liveLine = null
    }
    status = 'recording'
    resumedAt = Date.now()
    lastGoodT = null
    speedHistory = []
    const fix = freshFix()
    if (fix) addToTrack(fix)
    requestWakeLock()
    saveCurrent()
    render()
  }

  // Während der Rückfrage läuft die Aufzeichnung weiter – wer „Weiterfahren“ tippt, verliert
  // nichts, und es entsteht kein neues Teilstück.
  async function stop() {
    const choice = await ask({
      title: 'Fahrt beenden?',
      text: `${formatKm(ride.distance)} km in ${formatDuration(movingMs())}.`,
      buttons: [
        { label: 'Speichern', value: 'save', kind: 'primary' },
        { label: 'Verwerfen', value: 'discard', kind: 'danger' },
        { label: 'Weiterfahren', value: 'cancel' },
      ],
    })

    if (choice === 'save') {
      await finishRide(true)
    } else if (choice === 'discard') {
      const sure = await ask({
        title: 'Fahrt verwerfen?',
        text: 'Die Fahrt wird nicht gespeichert und lässt sich nicht wiederherstellen.',
        buttons: [
          { label: 'Verwerfen', value: 'yes', kind: 'danger' },
          { label: 'Abbrechen', value: 'no' },
        ],
      })
      if (sure === 'yes') await finishRide(false)
    }
  }

  async function finishRide(save) {
    if (!ride) return
    const finished = { ...ride, movingMs: movingMs() }
    const segments = finished.segments.filter((s) => s.length > 0)
    const lastPoint = segments.at(-1)?.at(-1)

    status = 'idle'
    ride = null
    releaseWakeLock()
    drawWholeTrack()
    render()

    try {
      if (save) {
        const summary = {
          id: finished.id,
          start: finished.start,
          end: lastPoint ? lastPoint[2] : Date.now(),
          distance: finished.distance,
          movingMs: finished.movingMs,
          maxSpeed: finished.maxSpeed,
          points: segments.reduce((n, s) => n + s.length, 0),
          ...trackFacts(segments),
        }
        await db.put('tracks', segments, finished.id)
        await db.put('rides', summary)
        toast(`Fahrt gespeichert · ${formatKm(summary.distance)} km`)
      } else {
        toast('Fahrt verworfen')
      }
      await db.del('state', 'current')
    } catch (err) {
      console.error(err)
      toast('Speichern fehlgeschlagen')
    }
  }

  function saveCurrent() {
    if (!ride) return
    lastSave = Date.now()
    const snapshot = { ...ride, movingMs: movingMs() }
    db.put('state', { ride: snapshot, savedAt: Date.now() }, 'current').catch((err) =>
      console.error(err),
    )
  }

  /** Eine Fahrt, die beim letzten Schließen noch lief, als pausiert zurückholen. */
  async function restoreCurrent() {
    try {
      const saved = await db.get('state', 'current')
      if (!saved?.ride || status !== 'idle') return
      ride = saved.ride
      status = 'paused'
      drawWholeTrack()
      render()
      toast('Unterbrochene Fahrt wiederhergestellt – „Weiter“ tippen')
    } catch (err) {
      console.error(err)
    }
  }

  $('btn-start').addEventListener('click', start)
  $('btn-pause').addEventListener('click', pause)
  $('btn-resume').addEventListener('click', resume)
  $('btn-stop').addEventListener('click', stop)

  // --- Anzeige -------------------------------------------------------------------

  function renderGps() {
    const pill = $('gps')
    const text = $('gps-text')
    const fix = freshFix()
    if (geoDenied) {
      pill.dataset.level = 'bad'
      text.textContent = 'Standort nicht freigegeben'
    } else if (!fix) {
      pill.dataset.level = lastFix ? 'bad' : 'none'
      text.textContent = lastFix ? 'Kein GPS-Signal' : 'GPS sucht …'
    } else {
      pill.dataset.level = fix.acc <= 15 ? 'good' : fix.acc <= MAX_ACCURACY ? 'warn' : 'bad'
      text.textContent = `GPS ±${Math.round(fix.acc)} m`
    }
  }

  function renderWake() {
    const pill = $('wake')
    if (status === 'idle') {
      pill.hidden = true
      return
    }
    pill.hidden = false
    if (wakeLock) {
      pill.dataset.level = 'good'
      $('wake-text').textContent = 'Display an'
    } else {
      pill.dataset.level = 'warn'
      $('wake-text').textContent = 'Display geht aus'
    }
  }

  function renderSpeed() {
    const fresh = freshFix() && Date.now() - speedAt < STALE_AFTER
    const kmh = fresh && currentSpeed != null ? currentSpeed * 3.6 : null
    if (kmh == null) {
      $('speed-int').textContent = '–'
      $('speed-dec').textContent = ''
      return
    }
    const [int, dec] = fmt1.format(kmh).split(',')
    $('speed-int').textContent = int
    $('speed-dec').textContent = `,${dec}`
  }

  function renderStats() {
    const ms = movingMs()
    const distance = ride?.distance ?? 0
    $('distance').textContent = formatKm(distance)
    $('duration').textContent = formatDuration(ms)
    $('average').textContent = fmt1.format(ms > 30000 ? averageKmh(distance, ms) : 0)
  }

  function renderControls() {
    $('btn-start').hidden = status !== 'idle'
    $('btn-pause').hidden = status !== 'recording'
    $('btn-resume').hidden = status !== 'paused'
    $('btn-stop').hidden = status === 'idle'
    $('btn-pocket').hidden = status !== 'recording'
    $('badge').hidden = status !== 'paused'
  }

  function render() {
    renderGps()
    renderWake()
    renderSpeed()
    renderStats()
    renderControls()
  }

  setInterval(() => {
    if (pocket) {
      renderPocket()
      return
    }
    renderGps()
    renderSpeed()
    renderStats()
  }, 1000)

  // --- Darstellung (Auto / Hell / Dunkel) --------------------------------------------

  const THEMES = ['auto', 'light', 'dark']
  const THEME_NAMES = { auto: 'Darstellung: automatisch', light: 'Darstellung: hell', dark: 'Darstellung: dunkel' }

  function currentTheme() {
    return document.documentElement.dataset.theme ?? 'auto'
  }

  function applyTheme(theme) {
    if (theme === 'auto') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem('fahrrad-theme', theme)
    } catch {}
    syncThemeColor()
  }

  function syncThemeColor() {
    const bg = pocket ? '#000000' : getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
    document.querySelector('meta[name="theme-color"]').setAttribute('content', bg)
    styleMapLayers()
  }

  $('btn-theme').addEventListener('click', () => {
    const next = THEMES[(THEMES.indexOf(currentTheme()) + 1) % THEMES.length]
    applyTheme(next)
    toast(THEME_NAMES[next])
  })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncThemeColor)

  // --- Fahrtenbuch: Fahrten, Statistik, Touren ------------------------------------------

  let book = null // { rides, groups, byRide } – beim Öffnen des Fahrtenbuchs geladen
  let bookTab = 'rides'
  let statsPeriod = 'week'
  try {
    bookTab = ['rides', 'stats', 'tours'].find((t) => t === localStorage.getItem('fahrrad-tab')) ?? bookTab
    statsPeriod = ['day', 'week', 'month'].find((p) => p === localStorage.getItem('fahrrad-period')) ?? statsPeriod
  } catch {}

  let detailMap = null
  let detailRide = null
  let detailTrack = null
  let tourMap = null
  let tourRideIds = [] // Fahrten der offenen Tour – darüber findet man sie nach Änderungen wieder

  function openSheet(id) {
    $(id).hidden = false
  }

  function closeSheet(id) {
    $(id).hidden = true
    if (id === 'detail' && detailMap) {
      detailMap.remove()
      detailMap = null
    }
    if (id === 'tour' && tourMap) {
      tourMap.remove()
      tourMap = null
    }
  }

  document.querySelectorAll('[data-close]').forEach((btn) =>
    btn.addEventListener('click', () => closeSheet(btn.dataset.close)),
  )

  const plural = (n, one, many) => `${fmt0.format(n)} ${n === 1 ? one : many}`

  /**
   * Alle Fahrten, neueste zuerst. Fahrten von vor Version 0.3.0 bekommen Start, Ziel und
   * Höhenmeter einmalig aus ihrem Track nachgetragen.
   */
  async function loadRides() {
    const rides = await db.getAll('rides')
    for (const r of rides) {
      if ('ascent' in r) continue
      Object.assign(r, trackFacts((await db.get('tracks', r.id)) ?? []))
      await db.put('rides', r)
    }
    return rides.sort((a, b) => b.start - a.start)
  }

  // --- Touren --------------------------------------------------------------------------
  //
  // Eine Tour sind Fahrten mit gleichem Start und gleichem Ziel (je höchstens TOUR_RADIUS
  // entfernt). Der Weg dazwischen darf sich unterscheiden – so sieht man, welcher Weg kürzer
  // oder schneller war. Hin- und Rückweg sind verschiedene Touren. Benannte Touren stehen in
  // IndexedDB, alle anderen werden bei jedem Öffnen neu aus den Fahrten gebildet.

  function sameTour(r, anchor) {
    if (dist(r.from, anchor.from) > TOUR_RADIUS || dist(r.to, anchor.to) > TOUR_RADIUS) return false
    // Rundfahrten ab Zuhause hätten alle denselben Start und dasselbe Ziel – dort zusätzlich die
    // Länge vergleichen, sonst landen die kurze Feierabendrunde und die Tagestour in einer Tour.
    const loop = dist(anchor.from, anchor.to) <= TOUR_RADIUS
    return !loop || Math.abs(r.distance - anchor.distance) <= LOOP_TOLERANCE * anchor.distance
  }

  function isLoop(g) {
    return dist(g.anchor.from, g.anchor.to) <= TOUR_RADIUS
  }

  /** Fahrten zu Touren gruppieren: zuerst zu benannten Touren, sonst zur ersten passenden Fahrt. */
  function groupTours(rides, named) {
    const groups = named.map((tour) => ({ tour, anchor: tour, rides: [] }))
    const byRide = new Map()
    const candidates = rides
      .filter((r) => r.from && r.to && r.distance >= MIN_TOUR_DISTANCE)
      .sort((a, b) => a.start - b.start)
    for (const r of candidates) {
      let g = groups.find((g) => sameTour(r, g.anchor))
      if (!g) {
        g = { tour: null, anchor: r, rides: [] }
        groups.push(g)
      }
      g.rides.push(r)
      byRide.set(r.id, g)
    }
    const shown = groups.filter((g) => g.rides.length >= 2 || (g.tour && g.rides.length > 0))
    for (const g of shown) g.rides.sort((a, b) => b.start - a.start)
    shown.sort((a, b) => b.rides[0].start - a.rides[0].start)
    return { groups: shown, byRide }
  }

  function tourName(g) {
    return g.tour?.name ?? (isLoop(g) ? 'Rundfahrt ohne Namen' : 'Tour ohne Namen')
  }

  /** Benannte Tour einer Fahrt, falls es eine gibt. */
  function namedTourOf(r) {
    const g = book?.byRide.get(r.id)
    return g?.tour && book.groups.includes(g) ? g : null
  }

  async function loadBook() {
    const [rides, named] = await Promise.all([loadRides(), db.getAll('tours')])
    book = { rides, ...groupTours(rides, named) }
  }

  // --- Fahrtenbuch anzeigen -------------------------------------------------------------

  async function showBook() {
    await loadBook()
    renderBook()
    $('version').textContent = `Version ${APP_VERSION}`
    openSheet('rides')
  }

  /** Nach Löschen oder Umbenennen: Daten neu laden, alle offenen Ansichten auffrischen. */
  async function refreshBook() {
    await loadBook()
    renderBook()
    if (!$('tour').hidden) {
      const g = tourRideIds.map((id) => book.byRide.get(id)).find((g) => g && book.groups.includes(g))
      if (g) showTour(g)
      else closeSheet('tour')
    }
  }

  function renderBook() {
    for (const btn of document.querySelectorAll('#book-tabs [data-tab]')) {
      const active = btn.dataset.tab === bookTab
      btn.setAttribute('aria-selected', String(active))
      $(`panel-${btn.dataset.tab}`).hidden = !active
    }
    if (bookTab === 'rides') renderRideList()
    else if (bookTab === 'stats') renderStatistics()
    else renderTourList()
  }

  for (const btn of document.querySelectorAll('#book-tabs [data-tab]')) {
    btn.addEventListener('click', () => {
      bookTab = btn.dataset.tab
      try {
        localStorage.setItem('fahrrad-tab', bookTab)
      } catch {}
      renderBook()
      $('book-body').scrollTop = 0
    })
  }

  /** Ein Listeneintrag wie in der Fahrtenliste: Titel, Zeile darunter, Wert rechts. */
  function listItem({ title, meta, value, unit, tags = [], onClick }) {
    const li = document.createElement('li')
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'ride-item'

    const main = document.createElement('div')
    main.className = 'ride-main'
    const head = document.createElement('div')
    head.className = 'ride-date'
    head.textContent = title
    main.append(head)
    if (tags.length) {
      const box = document.createElement('div')
      box.className = 'tags'
      for (const t of tags) {
        const span = document.createElement('span')
        span.className = 'tag'
        span.textContent = t
        box.append(span)
      }
      main.append(box)
    }
    const line = document.createElement('div')
    line.className = 'ride-meta'
    line.textContent = meta
    main.append(line)

    const right = document.createElement('div')
    right.className = 'ride-km'
    right.textContent = value
    if (unit) {
      const small = document.createElement('small')
      small.textContent = unit
      right.append(small)
    }

    const chevron = document.createElement('span')
    chevron.className = 'chevron'
    chevron.textContent = '›'

    btn.append(main, right, chevron)
    btn.addEventListener('click', onClick)
    li.append(btn)
    return li
  }

  function rideMeta(r) {
    const parts = [formatDuration(r.movingMs), `Ø ${fmt1.format(averageKmh(r.distance, r.movingMs))} km/h`]
    if (r.ascent != null) parts.push(`↑ ${formatAscent(r.ascent)}`)
    return parts.join(' · ')
  }

  function renderRideList() {
    const list = $('ride-list')
    list.replaceChildren()
    $('rides-empty').hidden = book.rides.length > 0
    for (const r of book.rides) {
      const g = namedTourOf(r)
      list.append(
        listItem({
          title: `${fmtDate.format(r.start)}, ${fmtTime.format(r.start)}`,
          tags: g ? [g.tour.name] : [],
          meta: rideMeta(r),
          value: formatKm(r.distance),
          unit: 'km',
          onClick: () => showDetail(r, 'rides'),
        }),
      )
    }
  }

  // --- Statistik ------------------------------------------------------------------------

  const fmtDayShort = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: 'numeric', month: 'short' })
  const fmtDM = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short' })
  const fmtMonth = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' })

  function startOfDay(t) {
    const d = new Date(t)
    d.setHours(0, 0, 0, 0)
    return d
  }
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
  /** Die Woche beginnt am Montag. */
  const startOfWeek = (t) => {
    const d = startOfDay(t)
    return addDays(d, -((d.getDay() + 6) % 7))
  }
  const startOfMonth = (t) => {
    const d = new Date(t)
    return new Date(d.getFullYear(), d.getMonth(), 1)
  }

  /** Kalenderwoche nach ISO 8601 (die Woche mit dem ersten Donnerstag ist KW 1). */
  function isoWeek(monday) {
    const thursday = addDays(monday, 3)
    const jan4 = new Date(thursday.getFullYear(), 0, 4)
    const week = 1 + Math.round(((thursday - jan4) / 86400000 - 3 + ((jan4.getDay() + 6) % 7)) / 7)
    return { week, year: thursday.getFullYear() }
  }

  const PERIODS = {
    day: {
      start: startOfDay,
      next: (d) => addDays(d, 1),
      label: (d) => (d.getFullYear() === new Date().getFullYear() ? fmtDayShort : fmtDate).format(d),
      gaps: false, // nur Tage mit Fahrt – sonst wird die Liste endlos
    },
    week: {
      start: startOfWeek,
      next: (d) => addDays(d, 7),
      label: (d) => {
        const { week, year } = isoWeek(d)
        const kw = year === new Date().getFullYear() ? `KW ${week}` : `KW ${week}/${year}`
        return `${kw} · ${fmtDM.format(d)} – ${fmtDM.format(addDays(d, 6))}`
      },
      gaps: true,
    },
    month: {
      start: startOfMonth,
      next: (d) => new Date(d.getFullYear(), d.getMonth() + 1, 1),
      label: (d) => fmtMonth.format(d),
      gaps: true,
    },
  }

  function emptyBucket(start) {
    return { start, distance: 0, movingMs: 0, ascent: null, count: 0 }
  }

  function addToBucket(b, r) {
    b.distance += r.distance
    b.movingMs += r.movingMs
    b.count += 1
    if (r.ascent != null) b.ascent = (b.ascent ?? 0) + r.ascent
  }

  /** Summen je Tag/Woche/Monat, neueste zuerst. Eine Fahrt zählt zu dem Tag, an dem sie begann. */
  function periodBuckets(rides, period) {
    const p = PERIODS[period]
    const buckets = new Map()
    for (const r of rides) {
      const start = p.start(r.start)
      const key = start.getTime()
      if (!buckets.has(key)) buckets.set(key, emptyBucket(start))
      addToBucket(buckets.get(key), r)
    }
    if (p.gaps && rides.length) {
      const now = p.start(Date.now()).getTime()
      for (let d = p.start(rides.at(-1).start); d.getTime() <= now; d = p.next(d)) {
        if (!buckets.has(d.getTime())) buckets.set(d.getTime(), emptyBucket(d))
      }
    }
    return [...buckets.values()].sort((a, b) => b.start - a.start)
  }

  function renderStatistics() {
    const rides = book.rides
    $('stats-empty').hidden = rides.length > 0
    $('stats-content').hidden = rides.length === 0

    for (const btn of document.querySelectorAll('#stats-periods [data-period]')) {
      btn.setAttribute('aria-selected', String(btn.dataset.period === statsPeriod))
    }

    // Überblick: diese Woche, dieser Monat, dieses Jahr, gesamt
    const now = Date.now()
    const since = (t) => rides.filter((r) => r.start >= t)
    const total = (list) => {
      const b = emptyBucket(null)
      for (const r of list) addToBucket(b, r)
      return b
    }
    const yearStart = new Date(new Date().getFullYear(), 0, 1).getTime()
    const overview = [
      ['Diese Woche', total(since(startOfWeek(now).getTime()))],
      ['Dieser Monat', total(since(startOfMonth(now).getTime()))],
      ['Dieses Jahr', total(since(yearStart))],
      ['Gesamt', total(rides)],
    ]
    const dl = $('stats-overview')
    dl.replaceChildren()
    for (const [label, b] of overview) {
      const div = document.createElement('div')
      const dt = document.createElement('dt')
      dt.textContent = label
      const dd = document.createElement('dd')
      dd.textContent = `${formatKm(b.distance)} km`
      const sub = document.createElement('span')
      sub.className = 'stat-sub'
      sub.textContent = plural(b.count, 'Fahrt', 'Fahrten')
      div.append(dt, dd, sub)
      dl.append(div)
    }

    // Liste je Zeitraum, mit Balken im Verhältnis zum stärksten Zeitraum
    const buckets = periodBuckets(rides, statsPeriod)
    const max = Math.max(...buckets.map((b) => b.distance), 1)
    const list = $('period-list')
    list.replaceChildren()
    for (const b of buckets) {
      const li = document.createElement('li')
      li.className = 'period'
      if (!b.count) li.classList.add('none')

      const head = document.createElement('div')
      head.className = 'period-head'
      const label = document.createElement('span')
      label.className = 'period-label'
      label.textContent = PERIODS[statsPeriod].label(b.start)
      const km = document.createElement('span')
      km.className = 'period-km'
      km.textContent = formatKm(b.distance)
      const unit = document.createElement('small')
      unit.textContent = 'km'
      km.append(unit)
      head.append(label, km)

      const bar = document.createElement('div')
      bar.className = 'period-bar'
      const fill = document.createElement('span')
      fill.style.width = `${(b.distance / max) * 100}%`
      bar.append(fill)

      const meta = document.createElement('div')
      meta.className = 'period-meta'
      const parts = b.count ? [plural(b.count, 'Fahrt', 'Fahrten'), formatHours(b.movingMs)] : ['keine Fahrt']
      if (b.count && b.ascent != null) parts.push(`↑ ${formatAscent(b.ascent)}`)
      meta.textContent = parts.join(' · ')

      li.append(head, bar, meta)
      list.append(li)
    }
  }

  for (const btn of document.querySelectorAll('#stats-periods [data-period]')) {
    btn.addEventListener('click', () => {
      statsPeriod = btn.dataset.period
      try {
        localStorage.setItem('fahrrad-period', statsPeriod)
      } catch {}
      renderStatistics()
    })
  }

  // --- Touren anzeigen ------------------------------------------------------------------

  function renderTourList() {
    const list = $('tour-list')
    list.replaceChildren()
    $('tours-empty').hidden = book.groups.length > 0
    for (const g of book.groups) {
      const typical = median(g.rides.map((r) => r.distance))
      list.append(
        listItem({
          title: tourName(g),
          meta: `${plural(g.rides.length, 'Fahrt', 'Fahrten')} · zuletzt ${fmtDM.format(g.rides[0].start)}`,
          value: formatKm(typical),
          unit: 'km',
          onClick: () => showTour(g),
        }),
      )
    }
  }

  function formatDelta(ms) {
    const s = Math.round(ms / 1000)
    return `+${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  }

  async function showTour(g) {
    tourRideIds = g.rides.map((r) => r.id)
    $('tour-title').textContent = tourName(g)
    $('btn-tour-name').textContent = g.tour ? 'Umbenennen' : 'Benennen'
    $('btn-tour-name').onclick = () => nameTour(g)

    const rides = g.rides
    const fastest = rides.reduce((a, b) => (b.movingMs < a.movingMs ? b : a))
    const shortest = rides.reduce((a, b) => (b.distance < a.distance ? b : a))
    const quickest = rides.reduce((a, b) =>
      averageKmh(b.distance, b.movingMs) > averageKmh(a.distance, a.movingMs) ? b : a,
    )
    const ascents = rides.map((r) => r.ascent).filter((a) => a != null)
    const minKm = Math.min(...rides.map((r) => r.distance))
    const maxKm = Math.max(...rides.map((r) => r.distance))
    const stats = [
      ['Fahrten', fmt0.format(rides.length)],
      ['Distanz', minKm === maxKm ? `${formatKm(minKm)} km` : `${fmt1.format(minKm / 1000)}–${fmt1.format(maxKm / 1000)} km`],
      ['Bestzeit', formatDuration(fastest.movingMs)],
      ['Ø Fahrzeit', formatDuration(rides.reduce((n, r) => n + r.movingMs, 0) / rides.length)],
      ['Bestes Ø', `${fmt1.format(averageKmh(quickest.distance, quickest.movingMs))} km/h`],
      ['Ø Höhenmeter ↑', ascents.length ? formatAscent(ascents.reduce((a, b) => a + b, 0) / ascents.length) : '–'],
    ]
    const dl = $('tour-stats')
    dl.replaceChildren()
    for (const [label, value] of stats) {
      const div = document.createElement('div')
      const dt = document.createElement('dt')
      dt.textContent = label
      const dd = document.createElement('dd')
      dd.textContent = value
      div.append(dt, dd)
      dl.append(div)
    }

    // Vergleich: Abstand zur Bestzeit, Kennzeichen für schnellste und kürzeste Fahrt
    const list = $('tour-rides')
    list.replaceChildren()
    const distancesDiffer = maxKm - minKm > 50
    for (const r of rides) {
      const tags = []
      if (rides.length > 1 && r === fastest) tags.push('Schnellste')
      if (distancesDiffer && r === shortest) tags.push('Kürzeste')
      let meta = rideMeta(r)
      if (r !== fastest) meta = meta.replace(formatDuration(r.movingMs), `${formatDuration(r.movingMs)} (${formatDelta(r.movingMs - fastest.movingMs)})`)
      list.append(
        listItem({
          title: `${fmtDate.format(r.start)}, ${fmtTime.format(r.start)}`,
          tags,
          meta,
          value: formatKm(r.distance),
          unit: 'km',
          onClick: () => showDetail(r, 'tour'),
        }),
      )
    }

    openSheet('tour')

    // Alle Wege der Tour übereinander, damit man Abweichungen sieht.
    const tracks = await Promise.all(rides.map((r) => db.get('tracks', r.id)))
    requestAnimationFrame(() => {
      tourMap?.remove()
      tourMap = L.map('tour-map', { zoomControl: false })
      addTiles(tourMap)
      tourMap.attributionControl.setPrefix(false)
      const bounds = L.latLngBounds([])
      for (const track of tracks) {
        const { lines } = drawTrack(tourMap, track ?? [], { color: accentColor(), weight: 4, opacity: 0.55 })
        for (const line of lines) bounds.extend(line.getBounds())
      }
      addEndpoints(tourMap, g.anchor.from, g.anchor.to)
      if (bounds.isValid()) tourMap.fitBounds(bounds, { padding: [24, 24] })
      else tourMap.setView(g.anchor.from, 14)
    })
  }

  async function nameTour(g) {
    const name = await askText({
      title: g.tour ? 'Tour umbenennen' : 'Tour benennen',
      text: 'Zum Beispiel „Arbeit“ oder „Runde Grunewald“. Leer lassen entfernt den Namen.',
      value: g.tour?.name ?? '',
    })
    if (name == null) return
    try {
      if (g.tour && name) await db.put('tours', { ...g.tour, name })
      else if (g.tour) await db.del('tours', g.tour.id)
      else if (name) {
        // Start, Ziel und Länge der ältesten Fahrt werden zum Maßstab für künftige Fahrten.
        const a = g.anchor
        await db.put('tours', { id: Date.now(), name, from: a.from, to: a.to, distance: a.distance })
      } else return
      await refreshBook()
      toast(name ? `Tour „${name}“ gespeichert` : 'Name entfernt')
    } catch (err) {
      console.error(err)
      toast('Speichern fehlgeschlagen')
    }
  }

  function addEndpoints(m, from, to) {
    L.circleMarker(from, { radius: 7, color: '#fff', weight: 3, fillColor: '#16a34a', fillOpacity: 1 })
      .bindTooltip('Start')
      .addTo(m)
    L.circleMarker(to, { radius: 7, color: '#fff', weight: 3, fillColor: '#d0281b', fillOpacity: 1 })
      .bindTooltip('Ziel')
      .addTo(m)
  }

  // --- Einzelne Fahrt -------------------------------------------------------------------

  async function showDetail(r, from) {
    detailRide = r
    detailTrack = (await db.get('tracks', r.id)) ?? []

    $('detail-back').textContent = from === 'tour' ? '‹ Tour' : '‹ Fahrten'
    $('detail-title').textContent = fmtDate.format(r.start)
    const g = namedTourOf(r)
    $('detail-tour').hidden = !g
    if (g) $('detail-tour').textContent = `Tour: ${g.tour.name}`

    const stats = [
      ['Distanz', `${formatKm(r.distance)} km`],
      ['Fahrzeit', formatDuration(r.movingMs)],
      ['Ø Tempo', `${fmt1.format(averageKmh(r.distance, r.movingMs))} km/h`],
      ['Max. Tempo', `${fmt1.format(r.maxSpeed * 3.6)} km/h`],
      ['Höhenmeter ↑', formatAscent(r.ascent)],
      ['Uhrzeit', `${fmtTime.format(r.start)}–${fmtTime.format(r.end)}`],
    ]
    const dl = $('detail-stats')
    dl.replaceChildren()
    for (const [label, value] of stats) {
      const div = document.createElement('div')
      const dt = document.createElement('dt')
      dt.textContent = label
      const dd = document.createElement('dd')
      dd.textContent = value
      div.append(dt, dd)
      dl.append(div)
    }
    const gapNote = $('detail-gap')
    gapNote.hidden = !(r.gapMs > 0)
    if (r.gapMs > 0) {
      gapNote.textContent =
        `${formatGap(r.gapMs)} ohne GPS, z. B. weil das Display gesperrt war (gestrichelt). ` +
        `Dafür ist die Luftlinie gezählt (${formatKm(r.gapDistance)} km), die echte Strecke war länger.`
    }

    openSheet('detail')

    // Karte erst nach dem Einblenden anlegen, sonst kennt Leaflet die Größe nicht.
    requestAnimationFrame(() => {
      detailMap?.remove()
      detailMap = L.map('detail-map', { zoomControl: false })
      addTiles(detailMap)
      detailMap.attributionControl.setPrefix(false)
      const segments = detailTrack.filter((s) => s.length)
      if (segments.length) {
        const { lines } = drawTrack(detailMap, segments, { color: accentColor(), weight: 5, opacity: 0.9 })
        addEndpoints(detailMap, latLng(segments[0][0]), latLng(segments.at(-1).at(-1)))
        detailMap.fitBounds(L.featureGroup(lines).getBounds(), { padding: [24, 24] })
      } else {
        detailMap.setView([51.1657, 10.4515], 6)
      }
    })
  }

  $('btn-rides').addEventListener('click', showBook)

  $('btn-delete').addEventListener('click', async () => {
    const choice = await ask({
      title: 'Fahrt löschen?',
      text: 'Die Fahrt wird endgültig von diesem Gerät gelöscht.',
      buttons: [
        { label: 'Löschen', value: 'yes', kind: 'danger' },
        { label: 'Abbrechen', value: 'no' },
      ],
    })
    if (choice !== 'yes') return
    await db.del('rides', detailRide.id)
    await db.del('tracks', detailRide.id)
    closeSheet('detail')
    await refreshBook()
    toast('Fahrt gelöscht')
  })

  // --- GPX-Export ---------------------------------------------------------------------

  function buildGpx(r, segments) {
    const esc = (s) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c])
    const name = esc(`Radfahrt ${fmtDate.format(r.start)}, ${fmtTime.format(r.start)}`)
    const segs = segments
      .filter((s) => s.length)
      .map((s) => {
        const pts = s
          .map(([lat, lon, t, ele]) => {
            const eleTag = ele == null ? '' : `<ele>${ele}</ele>`
            return `      <trkpt lat="${lat}" lon="${lon}">${eleTag}<time>${new Date(t).toISOString()}</time></trkpt>`
          })
          .join('\n')
        return `    <trkseg>\n${pts}\n    </trkseg>`
      })
      .join('\n')

    return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Fahrrad-App" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${name}</name>
    <time>${new Date(r.start).toISOString()}</time>
  </metadata>
  <trk>
    <name>${name}</name>
    <type>cycling</type>
${segs}
  </trk>
</gpx>
`
  }

  /** iPhone: Teilen-Menü („In Dateien sichern“, Komoot, Strava …). Sonst klassischer Download. */
  async function shareFile(text, filename, type, retried = false) {
    const file = new File([text], filename, { type })
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: filename })
        return true
      } catch (err) {
        if (err.name === 'AbortError') return false
        // Safari öffnet das Teilen-Menü nur kurz nach einem Tipp. Dauerte das Zusammenstellen
        // zu lange (große Sicherung), holt der Tipp im Dialog die Berührung nach.
        if (err.name === 'NotAllowedError' && !retried) {
          const choice = await ask({
            title: 'Datei ist bereit',
            text: filename,
            buttons: [
              { label: 'Teilen', value: 'share', kind: 'primary' },
              { label: 'Abbrechen', value: 'cancel' },
            ],
          })
          return choice === 'share' && shareFile(text, filename, type, true)
        }
      }
    }
    const url = URL.createObjectURL(file)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
    return true
  }

  const pad = (n) => String(n).padStart(2, '0')
  const fileDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

  $('btn-gpx').addEventListener('click', () => {
    if (!detailRide) return
    const d = new Date(detailRide.start)
    const filename = `radfahrt-${fileDate(d)}-${pad(d.getHours())}${pad(d.getMinutes())}.gpx`
    shareFile(buildGpx(detailRide, detailTrack), filename, 'application/gpx+xml')
  })

  // --- Sicherung: alle Fahrten und Touren in einer Datei ------------------------------
  //
  // Die Daten liegen in IndexedDB und gehören fest zu dieser Adresse (Origin). Bei neuem Handy,
  // geleertem Safari-Speicher oder einem Umzug der App auf eine andere Domain sind sie sonst
  // weg. Die Sicherung ist eine JSON-Datei; Wiederherstellen ergänzt nur, es überschreibt und
  // löscht nichts. Die gerade laufende Fahrt (Store `state`) gehört nicht dazu.

  const BACKUP_FORMAT = 1

  async function buildBackup() {
    const [rides, tours] = await Promise.all([db.getAll('rides'), db.getAll('tours')])
    const tracks = {}
    for (const r of rides) tracks[r.id] = (await db.get('tracks', r.id)) ?? []
    return { app: 'fahrrad', format: BACKUP_FORMAT, version: APP_VERSION, created: Date.now(), rides, tracks, tours }
  }

  const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
  const isPoint = (p) => Array.isArray(p) && isNum(p[0]) && isNum(p[1]) && isNum(p[2])
  const isTrack = (t) => Array.isArray(t) && t.every((s) => Array.isArray(s) && s.every(isPoint))
  const isRide = (r) => r && isNum(r.id) && isNum(r.start) && isNum(r.distance) && isNum(r.movingMs)
  const isTour = (t) => t && isNum(t.id) && typeof t.name === 'string' && Array.isArray(t.from) && Array.isArray(t.to)

  /** Prüft eine eingelesene Sicherung. Ergibt eine Fehlermeldung oder null. */
  function backupProblem(data) {
    if (data?.app !== 'fahrrad' || !Array.isArray(data.rides) || !Array.isArray(data.tours) || typeof data.tracks !== 'object')
      return 'Das ist keine Sicherung dieser App.'
    if (!isNum(data.format) || data.format > BACKUP_FORMAT)
      return 'Die Sicherung stammt aus einer neueren Version der App. Bitte die App zuerst aktualisieren.'
    if (!data.rides.every((r) => isRide(r) && isTrack(data.tracks[r.id])) || !data.tours.every(isTour))
      return 'Die Datei ist beschädigt oder unvollständig.'
    return null
  }

  $('btn-backup').addEventListener('click', async () => {
    try {
      const backup = await buildBackup()
      if (!backup.rides.length && !backup.tours.length) {
        toast('Noch nichts zu sichern')
        return
      }
      const filename = `fahrrad-sicherung-${fileDate(new Date())}.json`
      const shared = await shareFile(JSON.stringify(backup), filename, 'application/json')
      if (shared) toast(`${plural(backup.rides.length, 'Fahrt', 'Fahrten')} gesichert`)
    } catch (err) {
      console.error(err)
      toast('Sicherung fehlgeschlagen')
    }
  })

  $('btn-restore').addEventListener('click', () => $('restore-file').click())

  $('restore-file').addEventListener('change', async (event) => {
    const input = event.target
    const file = input.files?.[0]
    input.value = '' // dieselbe Datei soll sich erneut auswählen lassen
    if (!file) return

    let data
    try {
      data = JSON.parse(await file.text())
    } catch {
      data = null
    }
    const problem = backupProblem(data)
    if (problem) {
      await ask({ title: 'Wiederherstellen nicht möglich', text: problem, buttons: [{ label: 'OK', value: 'ok', kind: 'primary' }] })
      return
    }

    try {
      const [rides, tours] = await Promise.all([db.getAll('rides'), db.getAll('tours')])
      const haveRides = new Set(rides.map((r) => r.id))
      const haveTours = new Set(tours.map((t) => t.id))
      const newRides = data.rides.filter((r) => !haveRides.has(r.id))
      const newTours = data.tours.filter((t) => !haveTours.has(t.id))
      const known = data.rides.length - newRides.length

      if (!newRides.length && !newTours.length) {
        toast('Alles schon vorhanden')
        return
      }

      const created = isNum(data.created) ? ` vom ${fmtDate.format(data.created)}` : ''
      const parts = [newRides.length && plural(newRides.length, 'Fahrt', 'Fahrten'), newTours.length && plural(newTours.length, 'benannte Tour', 'benannte Touren')]
      const choice = await ask({
        title: 'Sicherung wiederherstellen?',
        text:
          `Die Sicherung${created} bringt ${parts.filter(Boolean).join(' und ')} neu dazu.` +
          (known ? ` ${plural(known, 'Fahrt ist', 'Fahrten sind')} schon vorhanden und ${known === 1 ? 'bleibt' : 'bleiben'} unverändert.` : '') +
          ' Es wird nichts gelöscht.',
        buttons: [
          { label: 'Wiederherstellen', value: 'restore', kind: 'primary' },
          { label: 'Abbrechen', value: 'cancel' },
        ],
      })
      if (choice !== 'restore') return

      // Track vor der Zusammenfassung schreiben: bricht es mittendrin ab, gibt es keine Fahrt
      // ohne Punkte, und ein erneutes Wiederherstellen holt den Rest nach.
      for (const r of newRides) {
        await db.put('tracks', data.tracks[r.id], r.id)
        await db.put('rides', r)
      }
      for (const t of newTours) await db.put('tours', t)
      await refreshBook()
      toast(`${parts.filter(Boolean).join(' und ')} wiederhergestellt`)
    } catch (err) {
      console.error(err)
      toast('Wiederherstellen fehlgeschlagen')
    }
  })

  // --- Dialog & Toast -----------------------------------------------------------------

  function ask({ title, text, buttons, input }) {
    const dialog = $('dialog')
    $('dialog-title').textContent = title
    $('dialog-text').textContent = text
    const field = $('dialog-input')
    field.hidden = input == null
    field.value = input ?? ''
    const box = $('dialog-buttons')
    box.replaceChildren()
    for (const b of buttons) {
      const btn = document.createElement('button')
      btn.className = `btn ${b.kind ?? ''}`
      btn.value = b.value
      btn.textContent = b.label
      box.append(btn)
    }
    dialog.returnValue = ''
    dialog.showModal()
    if (input != null) field.focus()
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true })
    })
  }

  /** Fragt einen kurzen Text ab. Ergibt null bei Abbruch. */
  async function askText({ title, text, value }) {
    const choice = await ask({
      title,
      text,
      input: value,
      buttons: [
        { label: 'Speichern', value: 'save', kind: 'primary' },
        { label: 'Abbrechen', value: 'cancel' },
      ],
    })
    return choice === 'save' ? $('dialog-input').value.trim().slice(0, 40) : null
  }

  let toastTimer
  function toast(message) {
    const el = $('toast')
    el.textContent = message
    el.classList.add('show')
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600)
  }

  // --- Taschen-Modus -------------------------------------------------------------------
  //
  // Bei gesperrtem Display stoppt iOS das GPS. Für die Fahrt mit dem Handy in der Tasche bleibt
  // das Display deshalb an, zeigt aber nur Schwarz (OLED: fast kein Strom). Die Karte wird nicht
  // nachgeführt. Berührungen durch den Stoff bewirken nichts: Entsperren nur durch langes
  // Halten auf dem Schloss.

  let holdTimer = null
  const unlockBtn = $('pocket-unlock')
  unlockBtn.style.setProperty('--hold', `${POCKET_HOLD}ms`)

  function enterPocket() {
    if (status !== 'recording') return
    requestWakeLock() // direkt im Tipp, falls iOS das Display-Anlassen zwischendurch beendet hat
    pocket = true
    document.body.classList.add('pocket-on')
    $('pocket').hidden = false
    syncThemeColor()
    renderPocket()
  }

  function leavePocket() {
    pocket = false
    document.body.classList.remove('pocket-on')
    $('pocket').hidden = true
    syncThemeColor()
    drawWholeTrack()
    if (lastFix) showPosition(lastFix)
    render()
  }

  function renderPocket() {
    const fix = freshFix()
    const info = $('pocket')
    if (status === 'paused') {
      info.dataset.level = 'warn'
      $('pocket-live').textContent = 'Pausiert'
    } else if (!fix || fix.acc > MAX_ACCURACY) {
      info.dataset.level = 'bad'
      $('pocket-live').textContent = 'Kein GPS-Signal'
    } else {
      info.dataset.level = 'good'
      $('pocket-live').textContent = 'Aufzeichnung läuft'
    }
    $('pocket-stats').textContent = `${formatKm(ride?.distance ?? 0)} km · ${formatDuration(movingMs())}`
  }

  function startHold(event) {
    event.preventDefault()
    if (holdTimer) return
    unlockBtn.classList.add('holding')
    $('pocket-hint').textContent = 'Weiter halten …'
    holdTimer = setTimeout(() => {
      cancelHold()
      leavePocket()
    }, POCKET_HOLD)
  }

  function cancelHold() {
    clearTimeout(holdTimer)
    holdTimer = null
    unlockBtn.classList.remove('holding')
    $('pocket-hint').textContent = 'Zum Entsperren 3 Sekunden auf das Schloss drücken'
  }

  $('btn-pocket').addEventListener('click', enterPocket)
  unlockBtn.addEventListener('pointerdown', startHold)
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    unlockBtn.addEventListener(type, cancelHold)
  }
  // Alles andere schlucken: kein Scrollen, Zoomen, Lupe oder Kontextmenü durch den Stoff.
  for (const type of ['touchstart', 'touchmove', 'contextmenu']) {
    $('pocket').addEventListener(type, (event) => event.preventDefault(), { passive: false })
  }

  // --- Start-Overlay -------------------------------------------------------------------
  //
  // Das Display anlassen (Wake Lock) erlaubt iOS nur nach einer Berührung. Deshalb erscheint
  // beim Öffnen ein Overlay: Ein Tipp startet die Fahrt und hält das Display an – ohne
  // zusätzlich „Start“ suchen zu müssen. Läuft schon eine Fahrt (wiederhergestellt oder nach
  // der Rückkehr in die App), holt der Tipp nur das Display-Anlassen zurück.

  const READY_TEXTS = {
    idle: [
      'Bereit zur Fahrt?',
      'Ein Tipp startet die Aufzeichnung. Das Display bleibt während der Fahrt an.',
      'Fahrt starten',
    ],
    recording: ['Aufzeichnung läuft', 'Einmal tippen, damit das Display anbleibt.', 'Display anlassen'],
    paused: [
      'Fahrt pausiert',
      'Einmal tippen, damit das Display anbleibt. Mit „Weiter“ geht die Fahrt weiter.',
      'Display anlassen',
    ],
  }

  function showReady() {
    if (!$('dialog').open) {
      const [title, text, cta] = READY_TEXTS[status]
      $('ready-title').textContent = title
      $('ready-text').textContent = text
      $('ready-cta').textContent = cta
      $('ready-skip').hidden = status !== 'idle'
      $('ready-about').hidden = status !== 'idle'
      $('ready').hidden = false
    }
  }

  $('ready').addEventListener('click', () => {
    $('ready').hidden = true
    requestWakeLock() // muss direkt im Tipp passieren, sonst lehnt iOS ab
    if (status === 'idle') start()
    render()
  })

  $('ready-skip').addEventListener('click', (event) => {
    event.stopPropagation()
    $('ready').hidden = true
  })

  // Nur den Link öffnen, nicht nebenbei die Fahrt starten.
  $('ready-about').addEventListener('click', (event) => event.stopPropagation())

  async function initReady() {
    await restoring
    if (status === 'idle') {
      showReady()
      return
    }
    // Wiederhergestellte Fahrt: Overlay nur, wenn das Display-Anlassen ohne Tipp nicht klappt.
    await requestWakeLock()
    if (!wakeLock && 'wakeLock' in navigator) showReady()
  }

  // --- Start ----------------------------------------------------------------------------

  syncThemeColor()
  render()
  const restoring = restoreCurrent()
  startGeolocation()
  initReady()

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch((err) => console.error(err))
  }
})()

// Fahrrad-App – Tacho, Track und Fahrtenbuch. Vanilla JS ohne Build-Schritt.
//
// Bei jedem Release die Versionsnummer hier UND in sw.js hochzählen (siehe README).
const APP_VERSION = '0.2.0'

;(() => {
  'use strict'

  // --- Einstellungen ---------------------------------------------------------

  const MAX_ACCURACY = 30 // m – schlechtere Punkte kommen nicht in den Track
  const MIN_STEP = 5 // m – kleinere Sprünge sind meist GPS-Rauschen im Stand
  const MAX_SPEED = 25 // m/s (90 km/h) – schnellere „Sprünge“ sind Ausreißer
  const STILL_SPEED = 0.8 // m/s – darunter gilt man als stehend
  const STALE_AFTER = 8000 // ms ohne neuen Fix → Geschwindigkeit unbekannt
  const SAVE_EVERY = 15000 // ms – laufende Fahrt zwischenspeichern
  const SMOOTHING = 3 // Anzahl Werte im gleitenden Durchschnitt
  const READY_AGAIN_AFTER = 5 * 60000 // ms im Hintergrund, nach denen das Start-Overlay wiederkommt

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

  // --- Speicher (IndexedDB) ----------------------------------------------------
  //
  // rides:  Zusammenfassung je Fahrt (für die Liste, klein)
  // tracks: die Punkte je Fahrt (nur für Details/Export geladen)
  // state:  die gerade laufende Fahrt, damit sie einen Absturz/Reload übersteht

  const db = (() => {
    let opening
    function open() {
      opening ??= new Promise((resolve, reject) => {
        const req = indexedDB.open('fahrrad', 1)
        req.onupgradeneeded = () => {
          const d = req.result
          d.createObjectStore('rides', { keyPath: 'id' })
          d.createObjectStore('tracks')
          d.createObjectStore('state')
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
  let currentSpeed = null // m/s, geglättet
  let geoDenied = false
  let follow = true
  let wakeLock = null
  let lastSave = 0
  let hiddenSince = 0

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

  const map = L.map('map', { zoomControl: false, attributionControl: true }).setView(
    [51.1657, 10.4515], // Mitte Deutschlands, bis der erste Fix kommt
    6,
  )
  L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTRIBUTION }).addTo(map)
  map.attributionControl.setPrefix(false)

  const trackLayer = L.layerGroup().addTo(map)
  let trackLines = []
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

  function newTrackLine(points = []) {
    const line = L.polyline(
      points.map((p) => [p[0], p[1]]),
      { color: accentColor(), weight: 5, opacity: 0.9, lineJoin: 'round' },
    ).addTo(trackLayer)
    trackLines.push(line)
    return line
  }

  function drawWholeTrack() {
    trackLayer.clearLayers()
    trackLines = []
    if (!ride) return
    for (const segment of ride.segments) newTrackLine(segment)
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

  function updateSpeed(fix) {
    let speed = fix.speed
    if (speed == null || !(speed >= 0)) {
      // Kein Wert vom GPS: aus den letzten beiden ausreichend genauen Fixes berechnen.
      speed = null
      if (lastFix && fix.acc <= MAX_ACCURACY && lastFix.acc <= MAX_ACCURACY) {
        const dt = (fix.t - lastFix.t) / 1000
        if (dt >= 0.5 && dt <= 10) speed = haversine(lastFix.lat, lastFix.lon, fix.lat, fix.lon) / dt
      }
    }
    if (speed == null) return

    if (lastFix && fix.t - lastFix.t > 5000) speedSamples = []
    speedSamples.push(speed)
    if (speedSamples.length > SMOOTHING) speedSamples.shift()
    currentSpeed = speedSamples.reduce((a, b) => a + b, 0) / speedSamples.length
    if (currentSpeed < 0.4) currentSpeed = 0 // unter ~1,5 km/h: Stillstand
  }

  function addToTrack(fix) {
    if (fix.acc > MAX_ACCURACY) return
    const point = [round(fix.lat, 6), round(fix.lon, 6), fix.t, fix.ele == null ? null : round(fix.ele, 1)]
    const segment = currentSegment()
    const last = segment[segment.length - 1]

    if (last) {
      const d = haversine(last[0], last[1], point[0], point[1])
      const dt = (point[2] - last[2]) / 1000
      if (d < MIN_STEP) return
      // Im Stand wandert die Position im Rahmen der Genauigkeit – das ist keine Strecke.
      if (fix.speed != null && fix.speed >= 0 && fix.speed < STILL_SPEED && d < fix.acc) return
      // Unplausibel schneller Sprung (nach längerer Lücke, z. B. Display aus, aber zulassen).
      if (dt > 0 && dt < 60 && d / dt > MAX_SPEED) return
      ride.distance += d
    }

    segment.push(point)
    if (currentSpeed != null) ride.maxSpeed = Math.max(ride.maxSpeed, currentSpeed)
    const line = trackLines[trackLines.length - 1] ?? newTrackLine()
    line.addLatLng([point[0], point[1]])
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
    const isFirst = !lastFix
    lastFix = fix

    const latlng = [fix.lat, fix.lon]
    positionMarker.setLatLng(latlng)
    accuracyCircle.setLatLng(latlng).setRadius(fix.acc)
    if (!map.hasLayer(positionMarker)) {
      accuracyCircle.addTo(map)
      positionMarker.addTo(map)
    }
    if (isFirst) map.setView(latlng, 16)
    else if (follow) map.panTo(latlng, { animate: true, duration: 0.5 })

    if (status === 'recording' && Date.now() - lastSave > SAVE_EVERY) saveCurrent()
    render()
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
      newTrackLine()
    }
    status = 'recording'
    resumedAt = Date.now()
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
    const kmh = freshFix() && currentSpeed != null ? currentSpeed * 3.6 : null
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
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
    document.querySelector('meta[name="theme-color"]').setAttribute('content', bg)
    styleMapLayers()
  }

  $('btn-theme').addEventListener('click', () => {
    const next = THEMES[(THEMES.indexOf(currentTheme()) + 1) % THEMES.length]
    applyTheme(next)
    toast(THEME_NAMES[next])
  })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncThemeColor)

  // --- Fahrtenliste & Details ---------------------------------------------------------

  let detailMap = null
  let detailRide = null
  let detailTrack = null

  function openSheet(id) {
    $(id).hidden = false
  }

  function closeSheet(id) {
    $(id).hidden = true
    if (id === 'detail' && detailMap) {
      detailMap.remove()
      detailMap = null
    }
  }

  document.querySelectorAll('[data-close]').forEach((btn) =>
    btn.addEventListener('click', () => closeSheet(btn.dataset.close)),
  )

  async function showRides() {
    const rides = (await db.getAll('rides')).sort((a, b) => b.start - a.start)
    const list = $('ride-list')
    list.replaceChildren()
    $('rides-empty').hidden = rides.length > 0

    for (const r of rides) {
      const li = document.createElement('li')
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'ride-item'

      const main = document.createElement('div')
      main.className = 'ride-main'
      const date = document.createElement('div')
      date.className = 'ride-date'
      date.textContent = `${fmtDate.format(r.start)}, ${fmtTime.format(r.start)}`
      const meta = document.createElement('div')
      meta.className = 'ride-meta'
      meta.textContent = `${formatDuration(r.movingMs)} · Ø ${fmt1.format(averageKmh(r.distance, r.movingMs))} km/h`
      main.append(date, meta)

      const km = document.createElement('div')
      km.className = 'ride-km'
      km.innerHTML = `${formatKm(r.distance)}<small>km</small>`

      const chevron = document.createElement('span')
      chevron.className = 'chevron'
      chevron.textContent = '›'

      btn.append(main, km, chevron)
      btn.addEventListener('click', () => showDetail(r))
      li.append(btn)
      list.append(li)
    }

    $('version').textContent = `Version ${APP_VERSION}`
    openSheet('rides')
  }

  async function showDetail(r) {
    detailRide = r
    detailTrack = (await db.get('tracks', r.id)) ?? []

    $('detail-title').textContent = fmtDate.format(r.start)
    const stats = [
      ['Distanz', `${formatKm(r.distance)} km`],
      ['Fahrzeit', formatDuration(r.movingMs)],
      ['Ø Tempo', `${fmt1.format(averageKmh(r.distance, r.movingMs))} km/h`],
      ['Max. Tempo', `${fmt1.format(r.maxSpeed * 3.6)} km/h`],
      ['Start', fmtTime.format(r.start)],
      ['Ende', fmtTime.format(r.end)],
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

    openSheet('detail')

    // Karte erst nach dem Einblenden anlegen, sonst kennt Leaflet die Größe nicht.
    requestAnimationFrame(() => {
      detailMap = L.map('detail-map', { zoomControl: false })
      L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTRIBUTION }).addTo(detailMap)
      detailMap.attributionControl.setPrefix(false)
      const segments = detailTrack.map((s) => s.map((p) => [p[0], p[1]]))
      if (segments.some((s) => s.length)) {
        const line = L.polyline(segments, { color: accentColor(), weight: 5, opacity: 0.9 }).addTo(detailMap)
        const first = detailTrack.find((s) => s.length)[0]
        const last = detailTrack.findLast((s) => s.length).at(-1)
        L.circleMarker([first[0], first[1]], { radius: 7, color: '#fff', weight: 3, fillColor: '#16a34a', fillOpacity: 1 })
          .bindTooltip('Start')
          .addTo(detailMap)
        L.circleMarker([last[0], last[1]], { radius: 7, color: '#fff', weight: 3, fillColor: '#d0281b', fillOpacity: 1 })
          .bindTooltip('Ziel')
          .addTo(detailMap)
        detailMap.fitBounds(line.getBounds(), { padding: [24, 24] })
      } else {
        detailMap.setView([51.1657, 10.4515], 6)
      }
    })
  }

  $('btn-rides').addEventListener('click', showRides)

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
    await showRides()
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

  $('btn-gpx').addEventListener('click', async () => {
    if (!detailRide) return
    const d = new Date(detailRide.start)
    const pad = (n) => String(n).padStart(2, '0')
    const filename = `radfahrt-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.gpx`
    const gpx = buildGpx(detailRide, detailTrack)

    // iPhone: Teilen-Menü („In Dateien sichern“, Komoot, Strava …). Sonst klassischer Download.
    const file = new File([gpx], filename, { type: 'application/gpx+xml' })
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: filename })
        return
      } catch (err) {
        if (err.name === 'AbortError') return
      }
    }
    const url = URL.createObjectURL(new Blob([gpx], { type: 'application/gpx+xml' }))
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
  })

  // --- Dialog & Toast -----------------------------------------------------------------

  function ask({ title, text, buttons }) {
    const dialog = $('dialog')
    $('dialog-title').textContent = title
    $('dialog-text').textContent = text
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
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true })
    })
  }

  let toastTimer
  function toast(message) {
    const el = $('toast')
    el.textContent = message
    el.classList.add('show')
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600)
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

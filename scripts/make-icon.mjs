// Erzeugt die App-Icons als PNG – ohne Bildbibliothek, nur mit zlib aus der Node-Standard-
// bibliothek. So bleibt das Projekt ohne zusätzliche Abhängigkeiten und die Icons lassen
// sich jederzeit neu bauen: `node scripts/make-icon.mjs`.

import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public')
const SIZES = [180, 192, 512]

const BACKGROUND = [11, 11, 12] // fast schwarz, wie die Buttons
const FOREGROUND = [255, 255, 255]

// --- PNG-Grundgerüst --------------------------------------------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(buffer) {
  let c = 0xffffffff
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

/** pixels: RGBA-Buffer der Länge size*size*4 */
function encodePng(size, pixels) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // Bittiefe
  ihdr[9] = 6 // Farbtyp RGBA
  // 10..12 bleiben 0: Deflate, Standardfilter, kein Interlace

  // Jede Scanline bekommt ein führendes Filter-Byte (0 = keine Filterung).
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1)
    raw[rowStart] = 0
    pixels.copy(raw, rowStart + 1, y * size * 4, (y + 1) * size * 4)
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// --- Motiv: Fahrrad -----------------------------------------------------------
//
// Alle Maße relativ zur Icongröße (0…1). Linien werden über ihren Abstand zum Pixel
// gezeichnet, mit etwa einem Pixel weicher Kante. Alles liegt innerhalb der sicheren Zone
// für maskierbare Icons (Kreis mit 40 % Radius um die Mitte).

const ACCENT = [91, 147, 255]

const WHEEL_R = 0.165
const REAR = [0.29, 0.6]
const FRONT = [0.71, 0.6]
const CRANK = [0.47, 0.6]
const SEAT = [0.4, 0.4]
const HEAD = [0.64, 0.42]

const LINES = [
  [REAR, CRANK],
  [REAR, SEAT],
  [CRANK, SEAT],
  [SEAT, HEAD],
  [CRANK, HEAD],
  [HEAD, FRONT],
  [SEAT, [0.385, 0.335]], // Sattelstütze
  [[0.335, 0.335], [0.44, 0.335]], // Sattel
  [HEAD, [0.625, 0.345]], // Vorbau
  [[0.625, 0.345], [0.69, 0.345]], // Lenker
]

function segmentDistance(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax
  const dy = by - ay
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

function coverage(distance, halfWidth, edge) {
  return Math.min(1, Math.max(0, (halfWidth - distance) / edge + 0.5))
}

function drawIcon(size) {
  const pixels = Buffer.alloc(size * size * 4)
  const edge = 1 / size
  const stroke = 0.022 // halbe Linienbreite
  const shiftY = -0.04 // Motiv optisch mittig

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) / size
      const py = (y + 0.5) / size - shiftY

      let white = 0
      for (const [a, b] of LINES) white = Math.max(white, coverage(segmentDistance(px, py, a, b), stroke, edge))
      for (const hub of [REAR, FRONT]) {
        const d = Math.abs(Math.hypot(px - hub[0], py - hub[1]) - WHEEL_R)
        white = Math.max(white, coverage(d, stroke * 1.15, edge))
      }
      // Nabe vorne als Akzentpunkt – die Farbe von Track und Position in der App
      const dot = coverage(Math.hypot(px - FRONT[0], py - FRONT[1]), 0.03, edge)

      const offset = (y * size + x) * 4
      for (let c = 0; c < 3; c++) {
        let v = BACKGROUND[c] + (FOREGROUND[c] - BACKGROUND[c]) * white
        v = v + (ACCENT[c] - v) * dot
        pixels[offset + c] = Math.round(v)
      }
      pixels[offset + 3] = 255
    }
  }

  return encodePng(size, pixels)
}

mkdirSync(OUT_DIR, { recursive: true })
for (const size of SIZES) {
  const file = join(OUT_DIR, `icon-${size}.png`)
  writeFileSync(file, drawIcon(size))
  console.log(`icon-${size}.png geschrieben`)
}

// Hand-authored miniature cities — one small low-poly diorama per landmark
// city, built from the cityKit primitives. Every model is designed to read
// at ~60px wide: one iconic silhouette, a few supporting shapes, done.
// Colors sit in the app's designed-atlas palette (warm stone, pastel walls,
// terracotta, patina teal, glass slate-blue) — never photographic.

import { box, cone, cyl, gable, platform, proceduralCity, sheet, taper, winGrid } from '../lib/cityKit'
import type { Face, RGB, Vec3 } from '../lib/cityKit'

const STONE: RGB = [212, 202, 180]
const WATER: RGB = [70, 150, 205]
const TERRACOTTA: RGB = [190, 96, 68]
const OLIVE: RGB = [106, 128, 80]

/** Craggy flat-topped rock: an irregular ring wall between two radius
 * profiles, capped with a plateau. Stack two for strata. */
function mesa(
  f: Face[],
  cx: number,
  cy: number,
  z0: number,
  h: number,
  rBot: number[],
  rTop: number[],
  cliff: RGB,
  top: RGB,
) {
  const n = rBot.length
  const z1 = z0 + h
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const a0 = (i / n) * Math.PI * 2
    const a1 = (j / n) * Math.PI * 2
    f.push({
      pts: [
        [cx + Math.cos(a0) * rBot[i], cy + Math.sin(a0) * rBot[i], z0],
        [cx + Math.cos(a1) * rBot[j], cy + Math.sin(a1) * rBot[j], z0],
        [cx + Math.cos(a1) * rTop[j], cy + Math.sin(a1) * rTop[j], z1],
        [cx + Math.cos(a0) * rTop[i], cy + Math.sin(a0) * rTop[i], z1],
      ],
      color: cliff,
    })
    // top as a fan of wedges (not one big n-gon) so the painter sort orders
    // buildings standing on the plateau correctly
    f.push({
      pts: [
        [cx, cy, z1],
        [cx + Math.cos(a0) * rTop[i], cy + Math.sin(a0) * rTop[i], z1],
        [cx + Math.cos(a1) * rTop[j], cy + Math.sin(a1) * rTop[j], z1],
      ],
      color: top,
    })
  }
}

/** Set baked AO on the last `count` faces pushed (crevices, shaded interiors). */
function withAO(f: Face[], count: number, ao: number) {
  for (let i = f.length - count; i < f.length; i++) f[i].ao = ao
}

function olive(f: Face[], x: number, y: number, s = 1) {
  box(f, x, y, 0, 0.022 * s, 0.022 * s, 0.05 * s, [122, 96, 70])
  cone(f, x, y, 0.04 * s, 0.085 * s, 0.15 * s, OLIVE, 6)
}

/** Athens — the Acropolis: Parthenon on its craggy rock, the Odeon theatre
 * in the south slope, a blue-domed chapel, whitewashed town, olive grove. */
function athens(): Face[] {
  const f: Face[] = []
  // the rock: two craggy strata (lower cliff darker, upper band sunnier)
  const rb = [0.86, 0.76, 0.83, 0.88, 0.78, 0.84, 0.72, 0.8, 0.86, 0.78]
  const rm = rb.map((r, i) => r * 0.84 + (i % 3) * 0.02)
  const rt = rb.map((r, i) => r * 0.72 + ((i + 1) % 2) * 0.03)
  mesa(f, 0, 0, 0, 0.17, rb, rm, [172, 156, 128], [186, 171, 140])
  mesa(f, 0, 0, 0.17, 0.16, rm, rt, [192, 177, 148], [188, 174, 144])
  // stepped stylobate
  box(f, 0, 0, 0.33, 0.84, 0.55, 0.028, [214, 206, 188])
  box(f, 0, 0, 0.358, 0.79, 0.5, 0.028, [222, 214, 196])
  // cella (the inner hall): warmer and darker so the columns read against it
  box(f, 0, 0, 0.386, 0.42, 0.24, 0.2, [204, 192, 166])
  withAO(f, 5, 0.72)
  // peristyle: sixteen marble columns around the perimeter
  for (const x of [-0.28, -0.168, -0.056, 0.056, 0.168, 0.28]) {
    for (const y of [-0.165, 0.165]) box(f, x, y, 0.386, 0.05, 0.05, 0.21, [240, 234, 218])
  }
  for (const x of [-0.28, 0.28]) {
    for (const y of [-0.055, 0.055]) box(f, x, y, 0.386, 0.05, 0.05, 0.21, [238, 232, 216])
  }
  // entablature, shadowed frieze band, pediment roof
  box(f, 0, 0, 0.596, 0.76, 0.44, 0.05, [232, 226, 208])
  box(f, 0, 0, 0.646, 0.76, 0.44, 0.018, [202, 190, 166])
  withAO(f, 5, 0.85)
  gable(f, 0, 0, 0.664, 0.76, 0.44, 0.13, [222, 211, 186])
  // the Odeon: three stone tiers stepping down the south slope to a stage
  const thX = 0.18
  const thY = -1.14
  const tiers = [
    { r: 0.36, h: 0.115, c: [212, 200, 178] as RGB },
    { r: 0.27, h: 0.075, c: [206, 194, 172] as RGB },
    { r: 0.19, h: 0.038, c: [214, 202, 180] as RGB },
  ]
  const segs = 7
  for (let k = 0; k < tiers.length; k++) {
    const t = tiers[k]
    const rIn = tiers[k + 1]?.r ?? 0.115
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI
      const a1 = ((i + 1) / segs) * Math.PI
      const c0 = Math.cos(a0)
      const s0 = Math.sin(a0)
      const c1 = Math.cos(a1)
      const s1 = Math.sin(a1)
      // outer wall (only the stretch clear of the rock face shows)
      f.push({
        pts: [
          [thX + c1 * t.r, thY + s1 * t.r, 0],
          [thX + c0 * t.r, thY + s0 * t.r, 0],
          [thX + c0 * t.r, thY + s0 * t.r, t.h],
          [thX + c1 * t.r, thY + s1 * t.r, t.h],
        ],
        color: t.c,
      })
      // seating: the flat top ring
      f.push({
        pts: [
          [thX + c0 * t.r, thY + s0 * t.r, t.h],
          [thX + c0 * rIn, thY + s0 * rIn, t.h],
          [thX + c1 * rIn, thY + s1 * rIn, t.h],
          [thX + c1 * t.r, thY + s1 * t.r, t.h],
        ],
        color: [t.c[0] + 10, t.c[1] + 10, t.c[2] + 10],
      })
    }
    // straight south face closing the half-ring
    f.push({
      pts: [
        [thX - t.r, thY, 0],
        [thX + t.r, thY, 0],
        [thX + t.r, thY, t.h],
        [thX - t.r, thY, t.h],
      ],
      color: t.c,
    })
  }
  // stage floor
  f.push({
    pts: [[thX - 0.115, thY, 0.006], [thX + 0.115, thY, 0.006], [thX + 0.08, thY + 0.1, 0.006], [thX - 0.08, thY + 0.1, 0.006]],
    color: [196, 184, 162],
    flat: true,
  })
  // blue-domed chapel on the north-east approach
  cyl(f, 1.04, 0.55, 0, 0.075, 0.09, [244, 242, 234], 6)
  cyl(f, 1.04, 0.55, 0.09, 0.078, 0.035, [70, 120, 186], 6, 0.05)
  cone(f, 1.04, 0.55, 0.125, 0.05, 0.05, [70, 120, 186], 6)
  // whitewashed town spread around the foot of the rock: warm-toned flat
  // roofs so the houses read as houses from above, tiny blue doors
  const town: Array<[number, number, number, number, number]> = [
    [-1.02, 0.62, 0.16, 0.13, 0.09],
    [-1.18, 0.24, 0.14, 0.12, 0.08],
    [-1.08, -0.18, 0.15, 0.12, 0.1],
    [1.14, 0.16, 0.15, 0.13, 0.09],
    [1.02, -0.38, 0.14, 0.11, 0.08],
    [-0.78, 0.94, 0.15, 0.12, 0.09],
    [0.68, 0.92, 0.14, 0.12, 0.08],
    [-1.28, -0.52, 0.13, 0.11, 0.08],
  ]
  town.forEach(([x, y, w, d, h], i) => {
    box(f, x, y, 0, w, d, h, i % 2 ? [234, 231, 222] : [241, 238, 229])
    box(f, x, y, h, w * 0.86, d * 0.86, 0.012, [219, 213, 198])
    if (i === 3) gable(f, x, y, h, w, d, 0.05, TERRACOTTA)
    if (i % 3 === 0) {
      // a blue door on the south wall
      const dy = y - d / 2 - 0.004
      f.push({
        pts: [[x - 0.018, dy, 0], [x + 0.018, dy, 0], [x + 0.018, dy, 0.045], [x - 0.018, dy, 0.045]],
        color: [70, 120, 186],
      })
    }
  })
  // olive grove on the south-west approach
  olive(f, -0.72, -0.88, 1.15)
  olive(f, -0.48, -1.05, 0.95)
  olive(f, -0.95, -0.62, 1.05)
  olive(f, 0.78, -0.72, 0.9)
  olive(f, 0.45, 1.08, 1.0)
  olive(f, -0.55, -1.28, 1.1)
  // the flag on the plateau's east bastion
  box(f, 0.47, -0.05, 0.33, 0.014, 0.014, 0.15, [216, 218, 222])
  const flag: Vec3[] = [[0.477, -0.05, 0.475], [0.545, -0.05, 0.475], [0.545, -0.05, 0.442], [0.477, -0.05, 0.442]]
  f.push({ pts: flag, color: [86, 138, 210] })
  f.push({ pts: [...flag].reverse(), color: [86, 138, 210] })
  return f
}

const PASTEL: RGB[] = [
  [244, 238, 222],
  [242, 216, 168],
  [232, 186, 176],
  [238, 230, 206],
  [226, 214, 186],
]

let pastelIdx = 0
function pastelHouse(f: Face[], x: number, y: number, z0: number, w = 0.16, d = 0.13, h = 0.1) {
  box(f, x, y, z0, w, d, h, PASTEL[pastelIdx++ % PASTEL.length])
  gable(f, x, y, z0 + h, w, d, 0.06, TERRACOTTA)
}

/** Lisbon — pastel terraces climbing from the Tagus, São Jorge on the crown,
 * Belém Tower in the river, the 25 de Abril bridge crossing to the south. */
function lisbon(): Face[] {
  const f: Face[] = []
  pastelIdx = 0
  // the Tagus along the south shore
  sheet(
    f,
    [
      [-1.35, -1.3, 0.002],
      [1.45, -1.3, 0.002],
      [1.45, -0.48, 0.002],
      [0.5, -0.6, 0.002],
      [-0.2, -0.66, 0.002],
      [-0.9, -0.6, 0.002],
      [-1.35, -0.48, 0.002],
    ],
    WATER,
    true, // water panel: lab-only, the globe has the real sea here
  )
  // three terraces stepping up from the river
  const prof = [1.0, 0.9, 0.96, 1.02, 0.92, 0.98, 0.86, 0.94, 1.0, 0.9]
  mesa(f, 0.05, 0.58, 0, 0.1, prof.map((r) => r * 0.88), prof.map((r) => r * 0.82), [204, 190, 162], [199, 187, 158])
  mesa(f, 0, 0.64, 0.1, 0.1, prof.map((r) => r * 0.6), prof.map((r) => r * 0.54), [208, 194, 166], [201, 189, 160])
  mesa(f, 0.02, 0.7, 0.2, 0.09, prof.map((r) => r * 0.36), prof.map((r) => r * 0.31), [204, 190, 162], [197, 185, 156])
  // waterfront row (the Baixa)
  for (const x of [-0.85, -0.55, -0.25, 0.05, 0.35, 0.65]) pastelHouse(f, x, -0.42, 0)
  // houses climbing the terraces
  for (const [x, y] of [[-0.5, 0.2], [-0.18, 0.14], [0.14, 0.18], [0.46, 0.24], [0.64, 0.5], [-0.64, 0.48]]) {
    pastelHouse(f, x, y, 0.1, 0.15, 0.12, 0.09)
  }
  for (const [x, y] of [[-0.28, 0.6], [0.26, 0.52]]) pastelHouse(f, x, y, 0.2, 0.14, 0.12, 0.09)
  // São Jorge castle on the crown: keep, two round towers, red banners
  box(f, 0.02, 0.7, 0.29, 0.2, 0.15, 0.09, [206, 196, 174])
  cyl(f, -0.07, 0.63, 0.29, 0.034, 0.12, [212, 202, 180], 6)
  cone(f, -0.07, 0.63, 0.41, 0.042, 0.05, [166, 74, 52], 6)
  cyl(f, 0.11, 0.77, 0.29, 0.034, 0.12, [212, 202, 180], 6)
  cone(f, 0.11, 0.77, 0.41, 0.042, 0.05, [166, 74, 52], 6)
  // Belém Tower standing in the river
  box(f, -0.75, -0.88, 0.002, 0.15, 0.15, 0.26, STONE)
  box(f, -0.75, -0.88, 0.262, 0.1, 0.1, 0.07, [220, 210, 188])
  cone(f, -0.75, -0.88, 0.332, 0.05, 0.06, TERRACOTTA, 4)
  // the 25 de Abril bridge crossing the Tagus
  box(f, 1.05, -0.92, 0.11, 0.06, 0.8, 0.022, [186, 72, 50])
  box(f, 1.05, -0.72, 0.002, 0.09, 0.035, 0.29, [192, 76, 52])
  box(f, 1.05, -1.12, 0.002, 0.09, 0.035, 0.29, [192, 76, 52])
  for (const [yTop, yEnd] of [[-0.72, -0.53], [-0.72, -0.92], [-1.12, -0.92], [-1.12, -1.3]]) {
    const cable: Vec3[] = [
      [1.05, yTop, 0.285],
      [1.05, yEnd, 0.15],
      [1.05, yEnd, 0.132],
      [1.05, yTop, 0.265],
    ]
    f.push({ pts: cable, color: [202, 86, 62] })
    f.push({ pts: [...cable].reverse(), color: [202, 86, 62] })
  }
  // tram 28 rattling along the waterfront
  box(f, 0.9, -0.38, 0, 0.15, 0.08, 0.07, [242, 198, 64])
  box(f, 0.9, -0.38, 0.07, 0.13, 0.07, 0.012, [246, 242, 232])
  // green hills beyond town
  olive(f, -1.05, 0.1, 1.1)
  olive(f, -0.8, 0.85, 1.0)
  olive(f, 0.92, 0.55, 1.05)
  olive(f, 1.1, 0.12, 0.9)
  return f
}

/** New York — Manhattan island in its harbor: One WTC, Empire State,
 * Chrysler, Lady Liberty on her islet, the orange Staten Island ferry. */
function newYork(): Face[] {
  const f: Face[] = []
  // the harbor wraps the island
  sheet(
    f,
    [
      [-1.35, -1.3, 0.002],
      [1.45, -1.3, 0.002],
      [1.45, 0.4, 0.002],
      [1.1, 0.45, 0.002],
      [0.95, -0.05, 0.002],
      [0.2, -0.42, 0.002],
      [-0.6, -0.45, 0.002],
      [-1.35, -0.3, 0.002],
    ],
    WATER,
    true, // water panel: lab-only, the globe has the real sea here
  )
  // Manhattan: a raised city slab
  platform(
    f,
    [[-0.95, 0.08], [-0.55, -0.3], [0.25, -0.34], [0.8, -0.02], [0.9, 0.42], [0.55, 0.8], [-0.1, 0.92], [-0.75, 0.62]],
    0,
    0.05,
    [184, 176, 156],
    [200, 196, 184],
  )
  const Z = 0.05 // street level
  // One World Trade Center: tapered glass tower + spire
  taper(f, -0.5, 0.1, Z, 0.26, 0.26, 0.15, 0.15, 0.78, [150, 180, 208])
  box(f, -0.5, 0.1, Z + 0.78, 0.02, 0.02, 0.14, [205, 215, 225])
  winGrid(f, 'S', -0.5, 0.1, Z, 0.24, 0.24, 0.76, 3, 7)
  winGrid(f, 'E', -0.5, 0.1, Z, 0.24, 0.24, 0.76, 2, 7)
  // Empire State Building: three setbacks and a spire
  box(f, 0.1, 0.42, Z, 0.3, 0.24, 0.34, [202, 190, 170])
  box(f, 0.1, 0.42, Z + 0.34, 0.21, 0.17, 0.26, [208, 196, 176])
  box(f, 0.1, 0.42, Z + 0.6, 0.12, 0.1, 0.14, [214, 202, 182])
  box(f, 0.1, 0.42, Z + 0.74, 0.025, 0.025, 0.12, [216, 206, 188])
  winGrid(f, 'S', 0.1, 0.42, Z, 0.3, 0.24, 0.34, 4, 4)
  winGrid(f, 'S', 0.1, 0.42, Z + 0.34, 0.21, 0.17, 0.26, 3, 3)
  // Chrysler: silver shaft, art-deco crown, needle
  box(f, 0.45, 0.62, Z, 0.16, 0.16, 0.32, [202, 204, 210])
  taper(f, 0.45, 0.62, Z + 0.32, 0.12, 0.12, 0.03, 0.03, 0.1, [214, 216, 222])
  box(f, 0.45, 0.62, Z + 0.42, 0.012, 0.012, 0.07, [220, 222, 228])
  winGrid(f, 'S', 0.45, 0.62, Z, 0.16, 0.16, 0.32, 2, 4)
  // supporting skyline
  box(f, 0.55, 0.18, Z, 0.2, 0.14, 0.5, [128, 158, 190])
  winGrid(f, 'S', 0.55, 0.18, Z, 0.2, 0.14, 0.5, 2, 6)
  box(f, -0.2, 0.62, Z, 0.19, 0.16, 0.28, [178, 144, 120])
  winGrid(f, 'S', -0.2, 0.62, Z, 0.19, 0.16, 0.28, 3, 3)
  // low midtown filler blocks
  box(f, -0.72, 0.3, Z, 0.15, 0.13, 0.1, [190, 184, 170])
  box(f, -0.35, -0.12, Z, 0.18, 0.14, 0.14, [196, 190, 176])
  box(f, 0.3, -0.1, Z, 0.16, 0.13, 0.09, [186, 180, 166])
  box(f, 0.02, 0.12, Z, 0.14, 0.12, 0.16, [192, 186, 172])
  box(f, -0.05, 0.75, Z, 0.15, 0.12, 0.11, [188, 182, 168])
  // Brooklyn across the East River
  platform(f, [[0.95, -0.55], [1.45, -0.68], [1.45, -0.18], [1.05, -0.14]], 0, 0.035, [186, 178, 158], [196, 190, 174])
  box(f, 1.2, -0.32, 0.035, 0.14, 0.12, 0.08, [192, 186, 172])
  box(f, 1.32, -0.5, 0.035, 0.13, 0.11, 0.06, [186, 180, 166])
  // Liberty Island: pedestal, patina figure, torch glowing at night
  platform(f, [[-0.82, -0.74], [-0.6, -0.74], [-0.6, -0.54], [-0.82, -0.54]], 0, 0.03, [176, 166, 144], [190, 182, 162])
  box(f, -0.71, -0.64, 0.03, 0.1, 0.1, 0.1, [196, 188, 168])
  taper(f, -0.71, -0.64, 0.13, 0.06, 0.06, 0.032, 0.032, 0.22, [118, 196, 170])
  box(f, -0.675, -0.625, 0.35, 0.02, 0.02, 0.08, [118, 196, 170])
  const torch: Vec3[] = [[-0.69, -0.64, 0.43], [-0.66, -0.64, 0.43], [-0.66, -0.61, 0.46], [-0.69, -0.61, 0.46]]
  f.push({ pts: torch, color: [255, 214, 120], win: true })
  f.push({ pts: [...torch].reverse(), color: [255, 214, 120], win: true })
  // the Staten Island ferry, mid-crossing
  box(f, 0.15, -0.78, 0.002, 0.11, 0.045, 0.03, [232, 130, 40])
  box(f, 0.15, -0.78, 0.032, 0.08, 0.035, 0.014, [246, 244, 238])
  return f
}

// Hand-made models by city, mapped from the airports that serve them.
const BUILDERS: Record<string, () => Face[]> = {
  ATH: athens,
  LIS: lisbon,
  JFK: newYork,
  LGA: newYork,
  EWR: newYork,
}

const cache = new Map<string, Face[]>()

/** The diorama for an airport: a hand-made landmark city, or a modest
 * procedural town so no stop on the trip is left bare. */
export function cityFaces(iata: string): Face[] {
  let faces = cache.get(iata)
  if (!faces) {
    faces = BUILDERS[iata] ? BUILDERS[iata]() : proceduralCity(iata)
    cache.set(iata, faces)
  }
  return faces
}

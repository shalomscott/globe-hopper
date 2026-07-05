// Low-poly miniature city kit — the building blocks for the little diorama
// cities that stand on the globe at itinerary stops (Civ-style: flat-shaded
// designed color, no textures, toy scale).
//
// Model space: x = local east, y = local north, z = up. One model unit is
// mapped to CITY_UNIT globe radii at render time, so author cities within
// roughly x,y ∈ [-1, 1] and keep landmark heights under ~1.
//
// Faces are authored with outward winding (right-hand rule, normal pointing
// out of the solid) so the renderer can backface-cull by screen winding and
// sun-shade by true normal. No bottoms — cities sit on the ground.

export type Vec3 = [number, number, number]
export type RGB = [number, number, number]

export interface Face {
  pts: Vec3[]
  color: RGB
  /** window pane: cool glass by day, warm glow at night */
  win?: boolean
  /** unlit surface (water, ground): keeps its color regardless of sun angle */
  flat?: boolean
  /** water panel: shown in the lab for composition, skipped on the globe —
   * the real map already has the sea under every city */
  water?: boolean
  /** baked ambient occlusion: multiplies the face's light (under eaves, inner
   * walls, canyon floors) so crevices stay dark regardless of sun angle */
  ao?: number
}

// --- shared shading: the globe pass and the #citylab workbench must light
// models identically, or judgments made in the lab wouldn't transfer ---

export interface CityTint {
  dayF: number
  nightF: number
  tR: number
  tG: number
  tB: number
}

/**
 * Day/night palette shift from the sun's height over the city (sunDot =
 * up·sun, i.e. sin of solar elevation): tracks the terminator shading so a
 * night city darkens and cools exactly like the terrain it stands on.
 */
export function cityTint(sunDot: number): CityTint {
  const tt = Math.max(0, Math.min(1, (sunDot + 0.02) / 0.32))
  const dayF = tt * tt * (3 - 2 * tt)
  const nightF = 1 - dayF
  const dim = 0.3 + 0.7 * dayF
  return {
    dayF,
    nightF,
    tR: dim * (1 - nightF * 0.16),
    tG: dim * (1 - nightF * 0.08),
    tB: dim * (1 + nightF * 0.22),
  }
}

/** Final fill for a face: flat-shaded designed color × sun lambert × baked AO
 * × day/night tint; window panes swap from cool glass to warm glow at night. */
export function faceFill(face: Face, lambert: number, t: CityTint): string {
  if (face.win) {
    return `rgb(${Math.round(66 * t.tR + 255 * t.nightF)},${Math.round(
      88 * t.tG + 208 * t.nightF,
    )},${Math.round(106 * t.tB + 126 * t.nightF)})`
  }
  // sun side warm, shade side dimmer AND cooler — the hue shift is what makes
  // flat-shaded low-poly forms model instead of reading as one beige mass
  const br = (face.flat ? 1 : 0.52 + 0.48 * lambert) * (face.ao ?? 1)
  const cool = face.flat ? 0 : (1 - lambert) * 0.1
  return `rgb(${Math.round(face.color[0] * br * t.tR * (1 - cool))},${Math.round(
    face.color[1] * br * t.tG,
  )},${Math.round(face.color[2] * br * t.tB * (1 + cool))})`
}

/** Axis-aligned box standing on z0: top + four walls. */
export function box(
  f: Face[],
  cx: number,
  cy: number,
  z0: number,
  w: number,
  d: number,
  h: number,
  color: RGB,
) {
  const x0 = cx - w / 2
  const x1 = cx + w / 2
  const y0 = cy - d / 2
  const y1 = cy + d / 2
  const z1 = z0 + h
  f.push(
    { pts: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], color }, // top
    { pts: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], color }, // south
    { pts: [[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]], color }, // north
    { pts: [[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]], color }, // west
    { pts: [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], color }, // east
  )
}

/** Tapered box (frustum) — skyscrapers that narrow toward the top. */
export function taper(
  f: Face[],
  cx: number,
  cy: number,
  z0: number,
  w0: number,
  d0: number,
  w1: number,
  d1: number,
  h: number,
  color: RGB,
) {
  const z1 = z0 + h
  const xa0 = cx - w0 / 2, xa1 = cx + w0 / 2, ya0 = cy - d0 / 2, ya1 = cy + d0 / 2
  const xb0 = cx - w1 / 2, xb1 = cx + w1 / 2, yb0 = cy - d1 / 2, yb1 = cy + d1 / 2
  f.push(
    { pts: [[xb0, yb0, z1], [xb1, yb0, z1], [xb1, yb1, z1], [xb0, yb1, z1]], color }, // top
    { pts: [[xa0, ya0, z0], [xa1, ya0, z0], [xb1, yb0, z1], [xb0, yb0, z1]], color }, // south
    { pts: [[xa1, ya1, z0], [xa0, ya1, z0], [xb0, yb1, z1], [xb1, yb1, z1]], color }, // north
    { pts: [[xa0, ya1, z0], [xa0, ya0, z0], [xb0, yb0, z1], [xb0, yb1, z1]], color }, // west
    { pts: [[xa1, ya0, z0], [xa1, ya1, z0], [xb1, yb1, z1], [xb1, yb0, z1]], color }, // east
  )
}

/** Gabled roof sitting on z0, ridge running along x. */
export function gable(
  f: Face[],
  cx: number,
  cy: number,
  z0: number,
  w: number,
  d: number,
  h: number,
  color: RGB,
) {
  const x0 = cx - w / 2
  const x1 = cx + w / 2
  const y0 = cy - d / 2
  const y1 = cy + d / 2
  const z1 = z0 + h
  f.push(
    { pts: [[x0, y0, z0], [x1, y0, z0], [x1, cy, z1], [x0, cy, z1]], color }, // south slope
    { pts: [[x1, y1, z0], [x0, y1, z0], [x0, cy, z1], [x1, cy, z1]], color }, // north slope
    { pts: [[x0, y1, z0], [x0, y0, z0], [x0, cy, z1]], color }, // west gable
    { pts: [[x1, y0, z0], [x1, y1, z0], [x1, cy, z1]], color }, // east gable
  )
}

/**
 * Cylinder (or truncated cone via r1) standing on z0, n flat sides.
 * r1 = 0 makes a cone (apex, no top face).
 */
export function cyl(
  f: Face[],
  cx: number,
  cy: number,
  z0: number,
  r: number,
  h: number,
  color: RGB,
  n = 6,
  r1 = r,
) {
  const z1 = z0 + h
  const top: Vec3[] = []
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2
    const a1 = ((i + 1) / n) * Math.PI * 2
    f.push({
      pts: [
        [cx + Math.cos(a0) * r, cy + Math.sin(a0) * r, z0],
        [cx + Math.cos(a1) * r, cy + Math.sin(a1) * r, z0],
        [cx + Math.cos(a1) * r1, cy + Math.sin(a1) * r1, z1],
        [cx + Math.cos(a0) * r1, cy + Math.sin(a0) * r1, z1],
      ],
      color,
    })
    top.push([cx + Math.cos(a0) * r1, cy + Math.sin(a0) * r1, z1])
  }
  if (r1 > 0.001) f.push({ pts: top, color })
}

export function cone(
  f: Face[],
  cx: number,
  cy: number,
  z0: number,
  r: number,
  h: number,
  color: RGB,
  n = 6,
) {
  cyl(f, cx, cy, z0, r, h, color, n, 0)
}

/** Sloped ground wedge: top rises from h0 at the south edge to h1 at the north. */
export function ramp(
  f: Face[],
  cx: number,
  cy: number,
  z0: number,
  w: number,
  d: number,
  h0: number,
  h1: number,
  color: RGB,
) {
  const x0 = cx - w / 2
  const x1 = cx + w / 2
  const y0 = cy - d / 2
  const y1 = cy + d / 2
  const za = z0 + h0
  const zb = z0 + h1
  f.push(
    { pts: [[x0, y0, za], [x1, y0, za], [x1, y1, zb], [x0, y1, zb]], color }, // slanted top
    { pts: [[x0, y0, z0], [x1, y0, z0], [x1, y0, za], [x0, y0, za]], color }, // south
    { pts: [[x0, y1, z0], [x0, y0, z0], [x0, y0, za], [x0, y1, zb]], color }, // west
    { pts: [[x1, y0, z0], [x1, y1, z0], [x1, y1, zb], [x1, y0, za]], color }, // east
    { pts: [[x1, y1, z0], [x0, y1, z0], [x0, y1, zb], [x1, y1, zb]], color }, // north
  )
}

/** Flat ground/water polygon; author the points CCW as seen from above. */
export function sheet(f: Face[], pts: Vec3[], color: RGB, water = false) {
  f.push({ pts, color, flat: true, water })
}

/**
 * Flat-topped land mass from an outline (authored CCW from above): perimeter
 * walls plus a fanned top. The fan keeps top faces small so the painter sort
 * orders buildings standing on the platform correctly.
 */
export function platform(
  f: Face[],
  outline: Array<[number, number]>,
  z0: number,
  h: number,
  wall: RGB,
  top: RGB,
) {
  const n = outline.length
  let cx = 0
  let cy = 0
  for (const [x, y] of outline) {
    cx += x / n
    cy += y / n
  }
  const z1 = z0 + h
  for (let i = 0; i < n; i++) {
    const [x0, y0] = outline[i]
    const [x1, y1] = outline[(i + 1) % n]
    f.push({ pts: [[x0, y0, z0], [x1, y1, z0], [x1, y1, z1], [x0, y0, z1]], color: wall })
    f.push({ pts: [[cx, cy, z1], [x0, y0, z1], [x1, y1, z1]], color: top })
  }
}

/**
 * A grid of window panes on one wall of a box (same geometry args as box()).
 * Panes float just outside the wall plane so the painter sort keeps them on
 * top. Dark glass by day; the renderer swaps in a warm glow at night.
 */
export function winGrid(
  f: Face[],
  side: 'S' | 'N' | 'E' | 'W',
  cx: number,
  cy: number,
  z0: number,
  w: number,
  d: number,
  h: number,
  cols: number,
  rows: number,
) {
  const eps = 0.012
  const color: RGB = [255, 214, 132]
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const u0 = 0.14 + 0.72 * ((i + 0.18) / cols)
      const u1 = 0.14 + 0.72 * ((i + 0.82) / cols)
      const v0 = z0 + h * (0.1 + 0.8 * ((j + 0.15) / rows))
      const v1 = z0 + h * (0.1 + 0.8 * ((j + 0.85) / rows))
      let pts: Vec3[]
      if (side === 'S') {
        const y = cy - d / 2 - eps
        pts = [[cx - w / 2 + u0 * w, y, v0], [cx - w / 2 + u1 * w, y, v0], [cx - w / 2 + u1 * w, y, v1], [cx - w / 2 + u0 * w, y, v1]]
      } else if (side === 'N') {
        const y = cy + d / 2 + eps
        pts = [[cx - w / 2 + u1 * w, y, v0], [cx - w / 2 + u0 * w, y, v0], [cx - w / 2 + u0 * w, y, v1], [cx - w / 2 + u1 * w, y, v1]]
      } else if (side === 'E') {
        const x = cx + w / 2 + eps
        pts = [[x, cy - d / 2 + u0 * d, v0], [x, cy - d / 2 + u1 * d, v0], [x, cy - d / 2 + u1 * d, v1], [x, cy - d / 2 + u0 * d, v1]]
      } else {
        const x = cx - w / 2 - eps
        pts = [[x, cy - d / 2 + u1 * d, v0], [x, cy - d / 2 + u0 * d, v0], [x, cy - d / 2 + u0 * d, v1], [x, cy - d / 2 + u1 * d, v1]]
      }
      f.push({ pts, color, win: true })
    }
  }
}

// --- procedural fallback: a modest skyline for cities without a hand-made
// model, seeded from the airport code so every stop gets the same little
// town every time. Deliberately humbler than the authored landmarks. ---

const WALL_PALETTE: RGB[] = [
  [222, 212, 192],
  [232, 222, 202],
  [204, 192, 174],
  [236, 228, 210],
  [196, 186, 172],
]
const ROOF_TERRACOTTA: RGB = [188, 104, 76]
const ROOF_SLATE: RGB = [112, 122, 134]
const TREE_OLIVE: RGB = [106, 128, 80]

export function proceduralCity(seedStr: string): Face[] {
  let s = 2166136261
  for (let i = 0; i < seedStr.length; i++) s = Math.imul(s ^ seedStr.charCodeAt(i), 16777619)
  const rand = () => {
    s = Math.imul(s ^ (s >>> 15), 2246822519)
    s = Math.imul(s ^ (s >>> 13), 3266489917)
    return ((s ^= s >>> 16) >>> 0) / 4294967296
  }
  const f: Face[] = []
  const slots: Array<[number, number]> = []
  for (const sx of [-0.52, 0, 0.52]) for (const sy of [-0.38, 0.12, 0.55]) slots.push([sx, sy])
  // shuffle
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[slots[i], slots[j]] = [slots[j], slots[i]]
  }
  const n = 6 + Math.floor(rand() * 3)
  for (let i = 0; i < n; i++) {
    const [sx, sy] = slots[i]
    const x = sx + (rand() - 0.5) * 0.16
    const y = sy + (rand() - 0.5) * 0.16
    const wall = WALL_PALETTE[Math.floor(rand() * WALL_PALETTE.length)]
    if (i === 0) {
      // one modest tower so the town has a silhouette
      const w = 0.2 + rand() * 0.06
      const h = 0.42 + rand() * 0.22
      box(f, x, y, 0, w, w * 0.85, h, wall)
      winGrid(f, 'S', x, y, 0, w, w * 0.85, h, 2, 4)
    } else {
      const w = 0.15 + rand() * 0.1
      const d = 0.12 + rand() * 0.08
      const h = 0.1 + rand() * 0.14
      box(f, x, y, 0, w, d, h, wall)
      if (rand() < 0.55) gable(f, x, y, h, w, d, 0.05 + rand() * 0.04, rand() < 0.6 ? ROOF_TERRACOTTA : ROOF_SLATE)
    }
  }
  for (let i = 0; i < 2; i++) {
    const [sx, sy] = slots[(n + i) % slots.length]
    cone(f, sx + (rand() - 0.5) * 0.2, sy + (rand() - 0.5) * 0.2, 0, 0.07, 0.15, TREE_OLIVE, 5)
  }
  return f
}

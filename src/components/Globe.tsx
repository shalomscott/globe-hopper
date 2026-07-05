import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import {
  geoDistance,
  geoEquirectangular,
  geoGraticule10,
  geoInterpolate,
  geoOrthographic,
  geoPath,
} from 'd3-geo'
import { feature, mesh, neighbors } from 'topojson-client'
import worldData from 'world-atlas/countries-110m.json'
import usStates from '../data/us-states.json'
import earthTintUrl from '../assets/earth-tint.webp'
import { AIRPORTS } from '../data/airports'
import { cityFaces } from '../data/cityModels'
import { cityTint, faceFill } from '../lib/cityKit'
import { antisolarPoint, subsolarPoint } from '../lib/sun'
import type { ResolvedFlight } from '../types'

export interface GlobeHandle {
  playTrip(): void
  stop(): void
}

interface GlobeProps {
  flights: ResolvedFlight[]
  selectedId: string | null
  onSelect(id: string | null): void
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const world = worldData as any
const countries = feature(world, world.objects.countries) as any
const borders = mesh(world, world.objects.countries, (a: any, b: any) => a !== b)
const coastline = mesh(world, world.objects.countries, (a: any, b: any) => a === b)
const graticule = geoGraticule10()

// Classic-atlas country tinting: no two neighbors share a shade. Greedy-color
// the adjacency graph (highest degree first); each class is a subtle
// warm↔cool / light↔dark nudge applied to the climate tint in the shader.
const TINT_CLASSES: Array<[number, number]> = [
  [0, 0.9], // lighter
  [0.9, 0], // warmer
  [-0.9, 0], // cooler
  [0, -0.9], // deeper
  [0.6, -0.6], // warm-deep
  [-0.6, 0.6], // cool-light
]
const countryTint: number[] = (() => {
  const adj = neighbors(world.objects.countries.geometries) as number[][]
  const cls = new Array<number>(adj.length).fill(-1)
  const order = adj.map((_, i) => i).sort((a, b) => adj[b].length - adj[a].length)
  for (const i of order) {
    if (adj[i].length === 0) {
      // islands can't clash — spread them across the palette by index
      cls[i] = i % TINT_CLASSES.length
      continue
    }
    const used = new Set(adj[i].map((n) => cls[n]))
    let c = 0
    while (used.has(c)) c++
    cls[i] = c % TINT_CLASSES.length
  }
  return cls
})()

// Arc gradient: near-white ice at the origin into sky-cyan (the atmosphere's
// own hue) at the destination — luminance keeps it apart from the ocean blue
// underneath. Departure keeps a single amber dot (the UI accent); direction
// is also carried by dot styling and motion, so color never works alone.
const ORIGIN_RGB = [240, 250, 255] as const
const DEST_RGB = [56, 189, 248] as const
const ORIGIN_DOT = '#ffd166'
const DEST_DOT = '#38bdf8'
const ARC_SAMPLES = 80
const ARC_COLORS = Array.from({ length: ARC_SAMPLES + 1 }, (_, i) => {
  const t = i / ARC_SAMPLES
  const r = Math.round(ORIGIN_RGB[0] + (DEST_RGB[0] - ORIGIN_RGB[0]) * t)
  const g = Math.round(ORIGIN_RGB[1] + (DEST_RGB[1] - ORIGIN_RGB[1]) * t)
  const b = Math.round(ORIGIN_RGB[2] + (DEST_RGB[2] - ORIGIN_RGB[2]) * t)
  return `rgb(${r},${g},${b})`
})

const LABEL_TEXT = '#e6edf7'
const LABEL_BG = 'rgba(9,16,31,0.78)'

// One sun-lit planet: a blue-marble base, with the actual night side darkened
// per-pixel by the shading pass (no theme toggle — the sun decides).
const OCEAN_CENTER = 'rgb(64,152,222)'
const OCEAN_EDGE = 'rgb(24,82,150)'
const LAND_FILL = 'rgb(139,190,108)'
// Coastline and country borders share one style: a multiply stroke, so each
// line reads as a darkened shade of whatever terrain (or ocean) it crosses —
// classic printed-atlas linework. Inland borders fade away as the camera
// pulls up to altitude; the coast stays.
const BORDER_MULT = 'rgb(158,164,176)' // multiply → ~38% darkening of the underlay
const GRATICULE_STROKE = 'rgba(255,255,255,0.07)'

// --- zoom & linework tuning ---
// zoom 1 fits the whole globe: its on-screen radius is min(w,h) × 0.42 × zoom.
// Because zoom is relative to the canvas, a fixed ceiling shows far less
// ground detail on a phone than on a desktop window — so canvases smaller
// than ZOOM_REF_PX get their ceiling raised in proportion, and max zoom-in
// reaches the same street-level scale everywhere.
const MIN_ZOOM = 0.7
const MAX_ZOOM = 8 // ceiling on a desktop-sized canvas (was 6.5)
const ZOOM_REF_PX = 700 // canvas min-dimension where MAX_ZOOM applies as-is
const WHEEL_ZOOM_RATE = 0.0016 // scroll sensitivity
// Coastline, country and US-state borders share one stroke. It thickens
// gently as the camera comes down (zoom^growth, capped) so linework keeps
// its presence when a country fills the screen.
const BORDER_WIDTH = 1.25 // px at zoom 1
const BORDER_ZOOM_GROWTH = 0.22 // exponent: width multiplier is zoom^this
const BORDER_MAX_THICKEN = 1.9 // …capped at this ×
const BORDER_FADE_START = 1.15 // inland borders fade in past this zoom
const BORDER_FADE_SPAN = 0.45 // …and are fully opaque this much later
// --- miniature cities ---
// Low-poly dioramas stand at the trip's airports (hand-made landmarks in
// cityModels.ts, a procedural town elsewhere). They rise out of the ground
// once the camera drops past CITY_ZOOM_START.
const CITY_ZOOM_START = 3.0 // cities appear past this zoom...
const CITY_ZOOM_SPAN = 0.5 // ...and are fully grown this much later
const CITY_UNIT = 0.016 // one model unit in globe radii — overall city size
const CITY_LEAN = 0.55 // extra screen-up shear per unit height, so facades read even at screen center
const ATMO = [125, 211, 252]
const ATMO_A = 0.36
const LIMB_A = 0.34
const STAR_DIM = 0.75

// Stylized-atlas land: a climate tint (satellite imagery posterized to a
// small designed palette, then smoothed) — smooth designed color at any
// zoom, never photographic blur.
const loadImage = (src: string) => {
  const holder: { img: HTMLImageElement | null } = { img: null }
  const img = new Image()
  img.onload = () => {
    holder.img = img
  }
  img.src = src
  return holder
}
const tintImage = loadImage(earthTintUrl)

const GLOBE_VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`

// The daylit planet surface: ocean gradient, flat climate-tinted land (gated
// by a land mask so the vector coastlines stay authoritative) and a day-side
// ocean glint. Night darkening happens in a 2D overlay above the vector
// strokes, so graticule and borders sink into the dark too.
const GLOBE_FRAG = `
precision highp float;
uniform vec2 uCenter;   // globe center, device px, GL orientation (y up)
uniform float uR;       // globe radius, device px
uniform vec3 uEast;
uniform vec3 uNorth;
uniform vec3 uForward;
uniform vec3 uSun;
uniform sampler2D uTex;    // climate tint
uniform sampler2D uMask;   // land polygons

const float PI = 3.14159265358979;
const vec3 OCEAN_C = vec3(0.251, 0.596, 0.871);
const vec3 OCEAN_E = vec3(0.094, 0.322, 0.588);

void main() {
  float uu = (gl_FragCoord.x - uCenter.x) / uR;
  float vv = (gl_FragCoord.y - uCenter.y) / uR;
  float r = length(vec2(uu, vv));
  float alpha = 1.0 - smoothstep(1.0, 1.0 + 2.0 / uR, r);
  if (alpha <= 0.0) { gl_FragColor = vec4(0.0); return; }
  float lim = min(1.0, 1.0 / max(r, 1e-5));
  float u2 = uu * lim;
  float v2 = vv * lim;
  float zz = sqrt(max(0.0, 1.0 - u2 * u2 - v2 * v2));
  vec3 p = u2 * uEast + v2 * uNorth + zz * uForward;
  float lon = atan(p.y, p.x);
  float lat = asin(clamp(p.z, -1.0, 1.0));
  vec2 tc = vec2(lon / (2.0 * PI) + 0.5, 0.5 - lat / PI);
  vec3 land = texture2D(uTex, tc).rgb;
  vec3 mk = texture2D(uMask, tc).rgb;
  // Crisp shoreline: the mask's linear-filter ramp is ~1 texel wide, which at
  // high zoom smears terrain past the coast vector. Sharpen the threshold in
  // proportion to zoom (uR px per globe radius) so the edge stays ~1px on
  // screen but keeps its anti-aliasing when zoomed out.
  float halfw = clamp(340.0 / uR, 0.06, 0.5);
  float m = smoothstep(0.5 - halfw, 0.5 + halfw, mk.r);
  // classic-atlas country tint: a subtle warm/cool + light/dark nudge per
  // country (baked into the mask's G/B channels; neighbors never match)
  float wc = mk.g - 0.502;
  float ld = mk.b - 0.502;
  land *= (1.0 + ld * 0.22) * vec3(1.0 + wc * 0.18, 1.0, 1.0 - wc * 0.16);
  // ocean: radial gradient with an upper-left highlight, like the 2D one
  float od = length(vec2(uu, vv) - vec2(-0.25, 0.3));
  vec3 ocean = mix(OCEAN_C, OCEAN_E, smoothstep(0.1, 1.3, od));
  vec3 base = mix(ocean, land, m);
  // sun glint on the day-side ocean
  float d = dot(p, uSun);
  base += vec3(1.0, 1.0, 0.94) * pow(max(d, 0.0), 14.0) * 0.22 * (1.0 - m);
  gl_FragColor = vec4(base * alpha, alpha);
}
`

// City lights on the night side, straight from the airport DB: every large
// airport plus a thinned sample of scheduled mediums (~1,300 points).
const CITY_LIGHTS: Array<[number, number, number]> = AIRPORTS.filter(
  (a, i) => a[6] === 0 || (a[6] === 1 && i % 3 === 0),
).map((a) => [a[5], a[4], a[6]])

interface ArcGeom {
  flight: ResolvedFlight
  samples: Array<[number, number]>
  interp: (t: number) => [number, number]
  angular: number // radians
  lift: number
  birth: number
}

interface Star {
  x: number
  y: number
  r: number
  phase: number
  speed: number
}

interface Playback {
  leg: number
  phase: 'fly' | 'dwell'
  start: number
}

function shortestDelta(deg: number): number {
  // double-mod so aggressive spins (|deg| >> 360) still land in [-180, 180)
  return ((((deg + 180) % 360) + 360) % 360) - 180
}

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
}

function easeOut(t: number): number {
  return 1 - Math.pow(1 - t, 3)
}

function easeOutBack(t: number): number {
  // settles at 1 with a small overshoot on the way — the "city founded" pop
  const c1 = 1.70158
  return 1 + (c1 + 1) * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2)
}

/** Rotation that centers the view on [lon, lat]. */
function rotationFor(p: [number, number]): [number, number] {
  return [-p[0], Math.max(-75, Math.min(75, -p[1]))]
}

function zoomFor(angular: number): number {
  // Fit both endpoints plus padding: centered on the midpoint, each endpoint
  // sits sin(a/2) globe-radii from screen center, so this zoom puts them at
  // ~70% of the viewport's half-extent. Short hops get to zoom right in.
  const a = Math.min(angular, Math.PI * 0.95)
  return Math.max(1, Math.min(5, 0.82 / Math.sin(Math.max(a, 0.03) / 2)))
}

/** Spherical centroid of a set of [lon, lat] points. */
function centroidOf(points: Array<[number, number]>): [number, number] {
  let x = 0,
    y = 0,
    z = 0
  for (const [lon, lat] of points) {
    const la = (lat * Math.PI) / 180
    const lo = (lon * Math.PI) / 180
    x += Math.cos(la) * Math.cos(lo)
    y += Math.cos(la) * Math.sin(lo)
    z += Math.sin(la)
  }
  const lon = (Math.atan2(y, x) * 180) / Math.PI
  const lat = (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI
  return [lon, lat]
}

export const Globe = forwardRef<GlobeHandle, GlobeProps>(function Globe(props, ref) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const propsRef = useRef(props)
  propsRef.current = props

  const view = useRef({
    rot: [-20, -25] as [number, number],
    zoom: 1,
    target: null as { rot: [number, number]; zoom: number } | null,
    vLambda: 0,
    vPhi: 0,
    dragging: false,
    lastInteraction: 0,
    playback: null as Playback | null,
    reducedMotion: false,
  })
  const geomsRef = useRef<ArcGeom[]>([])
  const badgesRef = useRef<Array<{ x: number; y: number; id: string }>>([])
  const starsRef = useRef<Star[]>([])

  // Rebuild arc geometry when flights change; keep birth times for arcs
  // that already existed so they don't re-animate.
  useEffect(() => {
    const prev = new Map(geomsRef.current.map((g) => [g.flight.id, g]))
    const now = performance.now()
    // Round trips / repeated legs trace identical great circles and would
    // stack into one unreadable line — each repeat of an A↔B pair arcs a
    // little higher than the one before, so out and back read as two lines.
    const repeats = new Map<string, number>()
    geomsRef.current = props.flights.map((flight) => {
      const from: [number, number] = [flight.fromAirport.lon, flight.fromAirport.lat]
      const to: [number, number] = [flight.toAirport.lon, flight.toAirport.lat]
      const interp = geoInterpolate(from, to)
      const angular = geoDistance(from, to)
      const samples = Array.from(
        { length: ARC_SAMPLES + 1 },
        (_, i) => interp(i / ARC_SAMPLES) as [number, number],
      )
      const pairKey = flight.from < flight.to ? `${flight.from}|${flight.to}` : `${flight.to}|${flight.from}`
      const repeat = repeats.get(pairKey) ?? 0
      repeats.set(pairKey, repeat + 1)
      const baseLift = 0.1 * Math.min(1, angular / (Math.PI / 3))
      const existing = prev.get(flight.id)
      return {
        flight,
        samples,
        interp,
        angular,
        lift: baseLift + repeat * Math.max(0.045, baseLift * 0.55),
        birth: existing?.birth ?? now,
      }
    })
  }, [props.flights])

  // Focus the selected flight.
  useEffect(() => {
    if (!props.selectedId) return
    const geom = geomsRef.current.find((g) => g.flight.id === props.selectedId)
    if (!geom) return
    const v = view.current
    v.playback = null
    v.target = { rot: rotationFor(geom.interp(0.5)), zoom: zoomFor(geom.angular) }
  }, [props.selectedId])

  useImperativeHandle(ref, () => ({
    playTrip() {
      const v = view.current
      if (!geomsRef.current.length) return
      v.playback = { leg: 0, phase: 'fly', start: performance.now() }
      v.vLambda = 0
      v.vPhi = 0
      propsRef.current.onSelect(null)
    },
    stop() {
      view.current.playback = null
    },
  }))

  useEffect(() => {
    const container = containerRef.current
    const canvas = canvasRef.current
    if (!container || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const v = view.current
    v.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    // per-airport rise state for the miniature cities (0 = buried, 1 = up)
    const cityAnims = new Map<string, number>()

    let w = container.clientWidth
    let h = container.clientHeight
    let raf = 0
    let lastFrame = performance.now()

    // Sun position, refreshed once a minute: subsolar/antisolar points plus
    // the sun's unit vector for the per-pixel shading pass.
    let sunCache: {
      stamp: number
      sub: [number, number]
      anti: [number, number]
      vec: [number, number, number]
    } | null = null
    const sunNow = () => {
      const stamp = Math.floor(Date.now() / 60000)
      if (!sunCache || sunCache.stamp !== stamp) {
        const sub = subsolarPoint(new Date())
        const la = (sub[1] * Math.PI) / 180
        const lo = (sub[0] * Math.PI) / 180
        sunCache = {
          stamp,
          sub,
          anti: antisolarPoint(new Date()),
          vec: [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)],
        }
      }
      return sunCache
    }

    // WebGL planet surface: one fullscreen-triangle pass renders the ocean,
    // textured land, day/night terminator, sunset band and glint at full
    // device resolution, then gets composited under the 2D vector layers.
    const glCanvas = document.createElement('canvas')
    const gl = glCanvas.getContext('webgl', { premultipliedAlpha: true, antialias: false })
    let glProgram: WebGLProgram | null = null
    const glLoc: Record<string, WebGLUniformLocation | null> = {}
    let texUploaded = false
    if (gl) {
      const compile = (type: number, src: string) => {
        const s = gl.createShader(type)!
        gl.shaderSource(s, src)
        gl.compileShader(s)
        return s
      }
      const prog = gl.createProgram()!
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, GLOBE_VERT))
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, GLOBE_FRAG))
      gl.linkProgram(prog)
      if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        glProgram = prog
        gl.useProgram(prog)
        const buf = gl.createBuffer()
        gl.bindBuffer(gl.ARRAY_BUFFER, buf)
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
        const aPos = gl.getAttribLocation(prog, 'aPos')
        gl.enableVertexAttribArray(aPos)
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)
        for (const name of ['uCenter', 'uR', 'uEast', 'uNorth', 'uForward', 'uSun', 'uTex', 'uMask']) {
          glLoc[name] = gl.getUniformLocation(prog, name)
        }
        const makeTex = (unit: number) => {
          gl.activeTexture(gl.TEXTURE0 + unit)
          gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
        }
        // land mask (unit 1): the countries rasterized once to equirect.
        // R carries the land mask (the shader shows texture inside it, styled
        // ocean outside, so vector coastlines stay the single source of truth
        // for shorelines); G/B carry each country's atlas-tint class around a
        // neutral 128, so mip blending at edges fades to "no shift".
        const MW = 4096 // high-res so the mask edge tracks the coast vectors even zoomed in
        const MH = 2048
        const maskCanvas = document.createElement('canvas')
        maskCanvas.width = MW
        maskCanvas.height = MH
        const mg = maskCanvas.getContext('2d')!
        mg.fillStyle = 'rgb(0,128,128)'
        mg.fillRect(0, 0, MW, MH)
        const eq = geoEquirectangular()
          .scale(MW / (2 * Math.PI))
          .translate([MW / 2, MH / 2])
        const eqPath = geoPath(eq, mg)
        // tint pass — G/B only, fill without stroke. A stroke would push each
        // country's tint ~a texel across the shared border (whoever draws
        // last wins), which zoomed in reads as a shade band beside the border
        // line. Plain fills keep the tint transition centered on the border
        // vector; any hairline seam between antialiased fills lands exactly
        // under the drawn border stroke, so it never shows.
        countries.features.forEach((f: any, i: number) => {
          const [wc, ld] = TINT_CLASSES[countryTint[i]]
          mg.fillStyle = `rgb(0,${Math.round(128 + wc * 100)},${Math.round(128 + ld * 100)})`
          mg.beginPath()
          eqPath(f)
          mg.fill()
        })
        // coverage pass — R only, fill without stroke so the land edge sits
        // exactly on the coast vectors (a stroke would push it half a texel
        // out to sea, which zoomed in reads as terrain leaking past the
        // shoreline). Additive fills close the seams instead: neighboring
        // countries tile exactly, so their edge coverages sum back to full.
        const covCanvas = document.createElement('canvas')
        covCanvas.width = MW
        covCanvas.height = MH
        const cg = covCanvas.getContext('2d')!
        cg.fillStyle = '#000'
        cg.fillRect(0, 0, MW, MH)
        cg.globalCompositeOperation = 'lighter'
        cg.fillStyle = 'rgb(255,0,0)'
        const covPath = geoPath(eq, cg)
        countries.features.forEach((f: any) => {
          cg.beginPath()
          covPath(f)
          cg.fill()
        })
        mg.globalCompositeOperation = 'lighter' // fills R; G/B stay untouched
        mg.drawImage(covCanvas, 0, 0)
        makeTex(1)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskCanvas)
        gl.generateMipmap(gl.TEXTURE_2D)
        // climate tint (unit 0): flat land-green until the image arrives
        makeTex(0)
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          1,
          1,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          new Uint8Array([132, 182, 102, 255]),
        )
        gl.generateMipmap(gl.TEXTURE_2D)
        gl.uniform1i(glLoc.uTex, 0)
        gl.uniform1i(glLoc.uMask, 1)
        gl.disable(gl.BLEND)
        gl.disable(gl.DEPTH_TEST)
      }
    }

    // Night overlay: low-res per-pixel darkening drawn ABOVE the vector
    // strokes so graticule and borders sink into the dark night too. Each
    // pixel's angle to the sun is a dot product in view space; the warm
    // sunset band is gated to dissolve into true night.
    const SHADE_S = 112
    const shadeCanvas = document.createElement('canvas')
    shadeCanvas.width = shadeCanvas.height = SHADE_S
    const shadeCtx = shadeCanvas.getContext('2d')!
    const shadeImg = shadeCtx.createImageData(SHADE_S, SHADE_S)

    const renderShade = (sunVec: [number, number, number]) => {
      const lam0 = (-v.rot[0] * Math.PI) / 180
      const phi0 = (-v.rot[1] * Math.PI) / 180
      const cosP = Math.cos(phi0)
      const sinP = Math.sin(phi0)
      const cosL = Math.cos(lam0)
      const sinL = Math.sin(lam0)
      const [sx, sy, sz] = sunVec
      // sun vector in view basis (east, north, forward)
      const se = -sinL * sx + cosL * sy
      const sn = -sinP * cosL * sx - sinP * sinL * sy + cosP * sz
      const sf = cosP * cosL * sx + cosP * sinL * sy + sinP * sz
      const data = shadeImg.data
      let k = 0
      for (let j = 0; j < SHADE_S; j++) {
        const vv = ((j + 0.5) / SHADE_S) * 2 - 1 // screen y, down+
        for (let i = 0; i < SHADE_S; i++, k += 4) {
          let uu = ((i + 0.5) / SHADE_S) * 2 - 1
          let vv2 = vv
          const rr = uu * uu + vv * vv
          if (rr > 1) {
            // outside the disk: extend the limb value so upscaling never
            // leaves a bright rim (the draw is clipped to the globe circle)
            const inv = 1 / Math.sqrt(rr)
            uu *= inv
            vv2 *= inv
          }
          const d =
            uu * se - vv2 * sn + (rr < 1 ? Math.sqrt(1 - rr) : 0) * sf // cos(angle to sun)
          // night darkening: smoothstep across a ~18° twilight band — deep
          // enough to feel like night, light enough that country tints and
          // borders still read through the dark
          let t = (d + 0.02) / 0.32
          t = t < 0 ? 0 : t > 1 ? 1 : t
          const night = (1 - t * t * (3 - 2 * t)) * 0.78
          // warm sunset band, gated so it dissolves into true night
          const band = 1 - Math.abs(d - 0.08) / 0.13
          let gate = (d + 0.01) / 0.09
          gate = gate < 0 ? 0 : gate > 1 ? 1 : gate
          const warm = band > 0 ? band * band * 0.17 * gate : 0
          const a = night + warm
          if (a < 0.004) {
            data[k + 3] = 0
            continue
          }
          data[k] = (7 * night + 255 * warm) / a
          data[k + 1] = (13 * night + 132 * warm) / a
          data[k + 2] = (30 * night + 70 * warm) / a
          data[k + 3] = Math.min(255, a * 255)
        }
      }
      shadeCtx.putImageData(shadeImg, 0, 0)
    }

    // Pre-rendered warm glow sprite for the night-side city lights: a bright
    // round core dissolving into a soft halo. drawImage per light is cheap;
    // per-light radial gradients would not be.
    const glowSprite = document.createElement('canvas')
    glowSprite.width = glowSprite.height = 64
    const gg = glowSprite.getContext('2d')!
    const glowGrad = gg.createRadialGradient(32, 32, 0, 32, 32, 32)
    glowGrad.addColorStop(0, 'rgba(255,243,214,0.95)')
    glowGrad.addColorStop(0.16, 'rgba(255,220,150,0.7)')
    glowGrad.addColorStop(0.45, 'rgba(255,198,112,0.2)')
    glowGrad.addColorStop(1, 'rgba(255,180,90,0)')
    gg.fillStyle = glowGrad
    gg.fillRect(0, 0, 64, 64)

    starsRef.current = Array.from({ length: 170 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: Math.random() * 1.1 + 0.3,
      phase: Math.random() * Math.PI * 2,
      speed: Math.random() * 1.2 + 0.4,
    }))

    let dpr = 1
    const resize = () => {
      w = container.clientWidth
      h = container.clientHeight
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      if (gl && glProgram) {
        glCanvas.width = canvas.width
        glCanvas.height = canvas.height
        gl.viewport(0, 0, glCanvas.width, glCanvas.height)
      }
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(container)

    // Frame the whole trip on first paint.
    if (propsRef.current.flights.length) {
      const pts = propsRef.current.flights.flatMap(
        (f) =>
          [
            [f.fromAirport.lon, f.fromAirport.lat],
            [f.toAirport.lon, f.toAirport.lat],
          ] as Array<[number, number]>,
      )
      v.rot = rotationFor(centroidOf(pts))
    }

    const projection = geoOrthographic().clipAngle(90)
    const path = geoPath(projection, ctx)

    const projectLifted = (
      p: [number, number],
      liftT: number,
      cx: number,
      cy: number,
    ): [number, number] | null => {
      const center: [number, number] = [-v.rot[0], -v.rot[1]]
      if (geoDistance(p, center) > Math.PI / 2 + liftT * 0.35) return null
      const xy = projection(p)
      if (!xy) return null
      return [cx + (xy[0] - cx) * (1 + liftT), cy + (xy[1] - cy) * (1 + liftT)]
    }

    const drawPlane = (x: number, y: number, angle: number, scale = 1) => {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(angle)
      ctx.scale(scale, scale)
      ctx.beginPath()
      ctx.moveTo(9, 0)
      ctx.lineTo(-6, 5.5)
      ctx.lineTo(-3, 0)
      ctx.lineTo(-6, -5.5)
      ctx.closePath()
      ctx.fillStyle = '#ffffff'
      ctx.shadowColor = 'rgba(255,255,255,0.9)'
      ctx.shadowBlur = 8
      ctx.fill()
      ctx.restore()
    }

    const render = (now: number) => {
      raf = requestAnimationFrame(render)
      const dt = Math.min(0.05, (now - lastFrame) / 1000)
      lastFrame = now

      const cx = w / 2
      const cy = h / 2
      const baseR = Math.max(10, Math.min(w, h) * 0.42)

      // --- physics: focus easing, inertia, idle auto-rotate ---
      if (v.target) {
        const f = 1 - Math.exp(-dt * (v.playback ? 6 : 4))
        const dLambda = shortestDelta(v.target.rot[0] - v.rot[0])
        const dPhi = v.target.rot[1] - v.rot[1]
        const dz = v.target.zoom - v.zoom
        v.rot[0] += dLambda * f
        v.rot[1] += dPhi * f
        v.zoom += dz * f
        if (!v.playback && Math.abs(dLambda) < 0.05 && Math.abs(dPhi) < 0.05 && Math.abs(dz) < 0.005) {
          v.target = null
        }
      } else if (!v.dragging) {
        if (Math.abs(v.vLambda) > 0.01 || Math.abs(v.vPhi) > 0.01) {
          v.rot[0] += v.vLambda * dt
          v.rot[1] = Math.max(-85, Math.min(85, v.rot[1] + v.vPhi * dt))
          const decay = Math.exp(-3 * dt)
          v.vLambda *= decay
          v.vPhi *= decay
        } else if (!v.reducedMotion && now - v.lastInteraction > 4000) {
          v.rot[0] += 1.8 * dt
        }
      }

      const R = baseR * v.zoom
      projection.rotate([v.rot[0], v.rot[1]]).translate([cx, cy]).scale(R)

      const sun = sunNow()
      const viewCenter: [number, number] = [-v.rot[0], -v.rot[1]]

      // --- background ---
      ctx.clearRect(0, 0, w, h)
      ctx.save()
      for (const s of starsRef.current) {
        const sx = s.x * w
        const sy = s.y * h
        if (Math.hypot(sx - cx, sy - cy) < R + 4) continue
        const tw = v.reducedMotion ? 0.55 : 0.45 + 0.35 * Math.sin((now / 1000) * s.speed + s.phase)
        ctx.globalAlpha = tw * STAR_DIM
        ctx.fillStyle = '#cdd9ee'
        ctx.beginPath()
        ctx.arc(sx, sy, s.r, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()

      // atmosphere glow
      const glow = ctx.createRadialGradient(cx, cy, R * 0.95, cx, cy, R * 1.18)
      glow.addColorStop(0, `rgba(${ATMO},${ATMO_A})`)
      glow.addColorStop(0.5, `rgba(${ATMO},${ATMO_A * 0.32})`)
      glow.addColorStop(1, `rgba(${ATMO},0)`)
      ctx.fillStyle = glow
      ctx.beginPath()
      ctx.arc(cx, cy, R * 1.18, 0, Math.PI * 2)
      ctx.fill()

      // planet surface: GPU pass (climate-tinted land, ocean, glint)
      if (gl && glProgram) {
        if (!texUploaded && tintImage.img) {
          gl.activeTexture(gl.TEXTURE0)
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tintImage.img)
          gl.generateMipmap(gl.TEXTURE_2D)
          texUploaded = true
        }
        const lam0 = (-v.rot[0] * Math.PI) / 180
        const phi0 = (-v.rot[1] * Math.PI) / 180
        const cosP = Math.cos(phi0)
        const sinP = Math.sin(phi0)
        const cosL = Math.cos(lam0)
        const sinL = Math.sin(lam0)
        gl.uniform2f(glLoc.uCenter, cx * dpr, glCanvas.height - cy * dpr)
        gl.uniform1f(glLoc.uR, R * dpr)
        gl.uniform3f(glLoc.uEast, -sinL, cosL, 0)
        gl.uniform3f(glLoc.uNorth, -sinP * cosL, -sinP * sinL, cosP)
        gl.uniform3f(glLoc.uForward, cosP * cosL, cosP * sinL, sinP)
        gl.uniform3f(glLoc.uSun, sun.vec[0], sun.vec[1], sun.vec[2])
        gl.clearColor(0, 0, 0, 0)
        gl.clear(gl.COLOR_BUFFER_BIT)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        ctx.drawImage(glCanvas, 0, 0, w, h)
      } else {
        // no WebGL: flat stylized globe (no texture or night shading)
        const ocean = ctx.createRadialGradient(cx - R * 0.25, cy - R * 0.3, R * 0.1, cx, cy, R)
        ocean.addColorStop(0, OCEAN_CENTER)
        ocean.addColorStop(1, OCEAN_EDGE)
        ctx.fillStyle = ocean
        ctx.beginPath()
        ctx.arc(cx, cy, R, 0, Math.PI * 2)
        ctx.fill()
        ctx.beginPath()
        path(countries)
        ctx.fillStyle = LAND_FILL
        ctx.fill()
      }

      // graticule, coastline, borders — crisp vectors above the surface
      ctx.beginPath()
      path(graticule)
      ctx.strokeStyle = GRATICULE_STROKE
      ctx.lineWidth = 1
      ctx.stroke()

      // multiply strokes: every border line is a darkened shade of the
      // terrain it sits on, so coast, country and state linework match by
      // nature — and share one width, which grows gently with zoom
      ctx.save()
      ctx.globalCompositeOperation = 'multiply'
      ctx.lineJoin = 'round'
      ctx.strokeStyle = BORDER_MULT
      ctx.lineWidth =
        BORDER_WIDTH * Math.min(BORDER_MAX_THICKEN, Math.max(1, Math.pow(v.zoom, BORDER_ZOOM_GROWTH)))
      ctx.beginPath()
      path(coastline)
      ctx.stroke()
      // inland borders only exist near the ground — fade in as you descend
      const borderFade = Math.max(0, Math.min(1, (v.zoom - BORDER_FADE_START) / BORDER_FADE_SPAN))
      if (borderFade > 0.01) {
        ctx.globalAlpha = borderFade
        ctx.beginPath()
        path(borders)
        ctx.stroke()
        ctx.beginPath()
        path(usStates as any)
        ctx.stroke()
        ctx.globalAlpha = 1
      }
      ctx.restore()

      // night falls over surface and vectors alike
      renderShade(sun.vec)
      ctx.save()
      ctx.beginPath()
      ctx.arc(cx, cy, R, 0, Math.PI * 2)
      ctx.clip()
      ctx.drawImage(shadeCanvas, cx - R - 2, cy - R - 2, R * 2 + 4, R * 2 + 4)
      ctx.restore()

      // city lights glow on the night side (from the airport DB), round and
      // haloed, each with its own faint slow twinkle
      const lightSize = Math.sqrt(v.zoom)
      for (let li = 0; li < CITY_LIGHTS.length; li++) {
        const [llon, llat, rank] = CITY_LIGHTS[li]
        const p: [number, number] = [llon, llat]
        const dAnti = geoDistance(p, sun.anti)
        if (dAnti > 1.63) continue // day side
        const dView = geoDistance(p, viewCenter)
        if (dView > 1.5) continue
        const xy = projection(p)
        if (!xy) continue
        const nd = Math.min(1, Math.max(0, (Math.PI / 2 + 0.06 - dAnti) / 0.3))
        const twinkle = v.reducedMotion
          ? 1
          : 0.86 + 0.14 * Math.sin(now * 0.0011 * (1 + (li % 7) * 0.3) + li * 1.7)
        const a = nd * (rank === 0 ? 1 : 0.6) * twinkle * Math.cos(Math.min(dView, 1.5))
        if (a < 0.02) continue
        ctx.globalAlpha = a
        const s = (rank === 0 ? 9 : 5.5) * lightSize
        ctx.drawImage(glowSprite, xy[0] - s / 2, xy[1] - s / 2, s, s)
      }
      ctx.globalAlpha = 1

      // limb (edge) shading for depth
      const limb = ctx.createRadialGradient(cx, cy, R * 0.85, cx, cy, R)
      limb.addColorStop(0, 'rgba(0,0,0,0)')
      limb.addColorStop(1, `rgba(2,6,16,${LIMB_A})`)
      ctx.fillStyle = limb
      ctx.beginPath()
      ctx.arc(cx, cy, R, 0, Math.PI * 2)
      ctx.fill()

      // --- miniature cities ---
      // Tiny flat-shaded 3D dioramas at the itinerary stops, projected
      // through the same orthographic camera as the globe: backface-culled by
      // screen winding, painter-sorted, each face Lambert-lit by the real sun
      // (so cities keep local time — dark facades and warm windows at night).
      // A slight screen-up shear per unit height (CITY_LEAN) keeps facades
      // readable when a city sits at screen center, where a true top-down
      // view would show only roofs.
      const cityGate = Math.max(0, Math.min(1, (v.zoom - CITY_ZOOM_START) / CITY_ZOOM_SPAN))
      {
        const lam0 = (-v.rot[0] * Math.PI) / 180
        const phi0 = (-v.rot[1] * Math.PI) / 180
        const cosP = Math.cos(phi0)
        const sinP = Math.sin(phi0)
        const cosL = Math.cos(lam0)
        const sinL = Math.sin(lam0)
        const bE = [-sinL, cosL, 0]
        const bN = [-sinP * cosL, -sinP * sinL, cosP]
        const bF = [cosP * cosL, cosP * sinL, sinP]
        const stops = new Map<string, { lon: number; lat: number }>()
        for (const g of geomsRef.current) {
          stops.set(g.flight.fromAirport.iata, g.flight.fromAirport)
          stops.set(g.flight.toAirport.iata, g.flight.toAirport)
        }
        const cities: Array<{
          iata: string
          up: number[]
          eL: number[]
          nL: number[]
          depthC: number
          anim: number
        }> = []
        for (const [iata, ap] of stops) {
          const prev = cityAnims.get(iata) ?? 0
          const anim = prev + (cityGate - prev) * (1 - Math.exp(-dt * 6))
          cityAnims.set(iata, anim)
          if (anim < 0.02) continue
          const la = (ap.lat * Math.PI) / 180
          const lo = (ap.lon * Math.PI) / 180
          const up = [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)]
          const depthC = up[0] * bF[0] + up[1] * bF[1] + up[2] * bF[2]
          if (depthC < 0.18) continue // over the horizon (or nearly): skip
          const eL = [-Math.sin(lo), Math.cos(lo), 0]
          const nL = [
            up[1] * eL[2] - up[2] * eL[1],
            up[2] * eL[0] - up[0] * eL[2],
            up[0] * eL[1] - up[1] * eL[0],
          ]
          cities.push({ iata, up, eL, nL, depthC, anim })
        }
        cities.sort((a, b) => a.depthC - b.depthC) // far cities first
        for (const c of cities) {
          const limbFade = Math.min(1, (c.depthC - 0.18) / 0.22)
          const rise = v.reducedMotion ? c.anim : Math.max(0, easeOutBack(Math.min(1, c.anim)))
          const alpha = limbFade * Math.min(1, c.anim * 2.5)
          const hs = CITY_UNIT * (0.5 + 0.5 * rise) // footprint eases open...
          const vs = CITY_UNIT * rise // ...while buildings grow out of the ground
          const [ux, uy, uz] = c.up
          const { eL, nL } = c
          // city local time, from the same sun as the terminator: night dims
          // and cools the palette to match the darkened terrain underneath
          const dSun = ux * sun.vec[0] + uy * sun.vec[1] + uz * sun.vec[2]
          const tint = cityTint(dSun)
          ctx.globalAlpha = alpha
          // soft contact shadow: the ground circle, projected exactly via the
          // screen images of the local tangent vectors
          const X0 = cx + R * (ux * bE[0] + uy * bE[1])
          const Y0 = cy - R * (ux * bN[0] + uy * bN[1] + uz * bN[2])
          const fr = 1.1 * hs * R
          ctx.save()
          ctx.globalCompositeOperation = 'multiply'
          ctx.transform(
            (eL[0] * bE[0] + eL[1] * bE[1]) * fr,
            -(eL[0] * bN[0] + eL[1] * bN[1]) * fr,
            (nL[0] * bE[0] + nL[1] * bE[1]) * fr,
            -(nL[0] * bN[0] + nL[1] * bN[1] + nL[2] * bN[2]) * fr,
            X0,
            Y0,
          )
          const shadow = ctx.createRadialGradient(0, 0, 0.15, 0, 0, 1)
          shadow.addColorStop(0, 'rgb(202,205,215)')
          shadow.addColorStop(1, 'rgb(255,255,255)')
          ctx.fillStyle = shadow
          ctx.beginPath()
          ctx.arc(0, 0, 1, 0, Math.PI * 2)
          ctx.fill()
          ctx.restore()
          // project every face, cull, shade, then paint far-to-near — ground
          // plates (flat faces) go down first as an underlay so a large water
          // or plaza polygon can never cover the buildings standing on it
          const draws: Array<{ xs: number[]; ys: number[]; depth: number; fill: string }> = []
          const flats: typeof draws = []
          for (const face of cityFaces(c.iata)) {
            if (face.water) continue // the map has the real sea under every city
            const npts = face.pts.length
            const xs = new Array<number>(npts)
            const ys = new Array<number>(npts)
            const wx = new Array<number>(npts)
            const wy = new Array<number>(npts)
            const wz = new Array<number>(npts)
            let depth = 0
            for (let i = 0; i < npts; i++) {
              const [mx, my, mz] = face.pts[i]
              const ex = mx * hs
              const ny = my * hs
              const uzs = 1 + mz * vs
              const gx = eL[0] * ex + nL[0] * ny + ux * uzs
              const gy = eL[1] * ex + nL[1] * ny + uy * uzs
              const gz = nL[2] * ny + uz * uzs
              wx[i] = gx
              wy[i] = gy
              wz[i] = gz
              xs[i] = cx + R * (gx * bE[0] + gy * bE[1])
              ys[i] = cy - R * (gx * bN[0] + gy * bN[1] + gz * bN[2]) - mz * vs * R * CITY_LEAN
              depth += gx * bF[0] + gy * bF[1] + gz * bF[2]
            }
            // backface cull by screen winding (outward faces wind negative)
            let area = 0
            for (let i = 0; i < npts; i++) {
              const j = (i + 1) % npts
              area += xs[i] * ys[j] - xs[j] * ys[i]
            }
            if (area >= -0.5) continue
            let lam = 0
            if (!face.flat && !face.win) {
              const ax = wx[1] - wx[0]
              const ay = wy[1] - wy[0]
              const az = wz[1] - wz[0]
              const bx = wx[2] - wx[0]
              const by = wy[2] - wy[0]
              const bz = wz[2] - wz[0]
              const nx = ay * bz - az * by
              const nyv = az * bx - ax * bz
              const nz = ax * by - ay * bx
              const nlen = Math.hypot(nx, nyv, nz) || 1
              lam = Math.max(0, (nx * sun.vec[0] + nyv * sun.vec[1] + nz * sun.vec[2]) / nlen)
            }
            ;(face.flat ? flats : draws).push({
              xs,
              ys,
              depth: depth / npts,
              fill: faceFill(face, lam, tint),
            })
          }
          draws.sort((a, b) => a.depth - b.depth)
          for (const d of [...flats, ...draws]) {
            ctx.fillStyle = d.fill
            ctx.strokeStyle = d.fill // hairline stroke seals AA seams between faces
            ctx.lineWidth = 0.6
            ctx.beginPath()
            ctx.moveTo(d.xs[0], d.ys[0])
            for (let i = 1; i < d.xs.length; i++) ctx.lineTo(d.xs[i], d.ys[i])
            ctx.closePath()
            ctx.fill()
            ctx.stroke()
          }
          ctx.globalAlpha = 1
        }
      }

      // --- flights ---
      const geoms = geomsRef.current
      const selectedId = propsRef.current.selectedId
      const badgeCandidates: Array<{ x: number; y: number; id: string; idx: number; selected: boolean }> = []
      const labels = new Map<string, { p: [number, number]; iata: string }>()

      // overlay elements (arcs, dots, badges, labels) grow gently with zoom:
      // close-up there's more ground per screen px, so heavier lines and
      // larger type fill the room instead of getting lost in it. On phones
      // the same furniture crowds the smaller globe, so scale it down too
      // (tap targets in the hit test stay full size).
      const ds = Math.min(1, Math.max(0.75, Math.min(w, h) / 700))
      const es = Math.min(1.6, Math.pow(v.zoom, 0.3)) * ds

      ctx.lineCap = 'round'

      geoms.forEach((geom, idx) => {
        const selected = geom.flight.id === selectedId
        const drawIn = v.reducedMotion
          ? 1
          : Math.min(1, Math.max(0, (now - geom.birth - idx * 220) / 1100))
        const progress = easeOut(drawIn)
        if (progress <= 0) return
        const maxIdx = Math.floor(ARC_SAMPLES * progress)

        const pts: Array<[number, number] | null> = []
        for (let i = 0; i <= maxIdx; i++) {
          const t = i / ARC_SAMPLES
          pts.push(projectLifted(geom.samples[i], geom.lift * Math.sin(Math.PI * t), cx, cy))
        }

        // contiguous visible stretches of the arc (it can dip behind the limb)
        const runs: Array<{ start: number; end: number }> = []
        let runStart = -1
        for (let i = 0; i <= pts.length; i++) {
          if (i < pts.length && pts[i]) {
            if (runStart < 0) runStart = i
          } else if (runStart >= 0) {
            if (i - runStart > 1) runs.push({ start: runStart, end: i - 1 })
            runStart = -1
          }
        }

        // one stroke per run, gradient painted along it — stroking the arc
        // segment-by-segment would double the translucent passes wherever
        // round caps overlap, beading the line with darker dots
        const strokeRuns = (width: number, alpha: number, color?: string) => {
          if (alpha < 0.01) return
          ctx.globalAlpha = alpha
          ctx.lineWidth = width
          for (const run of runs) {
            const a = pts[run.start]!
            const b = pts[run.end]!
            if (color) {
              ctx.strokeStyle = color
            } else if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 2) {
              ctx.strokeStyle = ARC_COLORS[Math.floor((run.start + run.end) / 2)]
            } else {
              const grad = ctx.createLinearGradient(a[0], a[1], b[0], b[1])
              const span = run.end - run.start
              const step = Math.max(1, Math.ceil(span / 10))
              for (let i = run.start; i < run.end; i += step) {
                grad.addColorStop((i - run.start) / span, ARC_COLORS[i])
              }
              grad.addColorStop(1, ARC_COLORS[run.end])
              ctx.strokeStyle = grad
            }
            ctx.beginPath()
            ctx.moveTo(a[0], a[1])
            for (let i = run.start + 1; i <= run.end; i++) ctx.lineTo(pts[i]![0], pts[i]![1])
            ctx.stroke()
          }
          ctx.globalAlpha = 1
        }

        // luminous line: a soft same-hue glow under a crisp gradient core —
        // no outline, the arc reads as light rather than paint
        strokeRuns((selected ? 12 : 8.5) * es, selected ? 0.32 : 0.22)
        strokeRuns((selected ? 4 : 3) * es, selected ? 1 : 0.95)
        if (selected) strokeRuns(1.6 * es, 0.8, 'rgba(255,255,255,0.95)')

        // traveling comet — a faint pulse of motion along completed arcs
        if (!v.reducedMotion && progress >= 1 && !v.playback) {
          const t = ((now / 7000) + idx * 0.17) % 1
          const p = projectLifted(geom.interp(t), geom.lift * Math.sin(Math.PI * t), cx, cy)
          if (p) {
            ctx.globalAlpha = 0.9
            ctx.fillStyle = '#ffffff'
            ctx.beginPath()
            ctx.arc(p[0], p[1], (selected ? 2.6 : 1.8) * es, 0, Math.PI * 2)
            ctx.fill()
            ctx.globalAlpha = 1
          }
        }

        // endpoints
        const drawEndpoint = (t01: 0 | 1) => {
          const airport = t01 === 0 ? geom.flight.fromAirport : geom.flight.toAirport
          const p = projectLifted([airport.lon, airport.lat], 0, cx, cy)
          if (!p) return
          const color = t01 === 0 ? ORIGIN_DOT : DEST_DOT
          if (!v.reducedMotion) {
            const pulse = ((now / 1600) + idx * 0.31 + t01 * 0.5) % 1
            ctx.globalAlpha = (1 - pulse) * 0.45
            ctx.strokeStyle = color
            ctx.lineWidth = 1.4 * es
            ctx.beginPath()
            ctx.arc(p[0], p[1], (3.5 + pulse * 10) * es, 0, Math.PI * 2)
            ctx.stroke()
            ctx.globalAlpha = 1
          }
          ctx.fillStyle = color
          ctx.beginPath()
          ctx.arc(p[0], p[1], 3.2 * es, 0, Math.PI * 2)
          ctx.fill()
          ctx.fillStyle = '#0b1526'
          ctx.beginPath()
          ctx.arc(p[0], p[1], 1.2 * es, 0, Math.PI * 2)
          ctx.fill()
          labels.set(airport.iata, { p, iata: airport.iata })
        }
        if (progress > 0.05) drawEndpoint(0)
        if (progress >= 1) drawEndpoint(1)

        // numbered midpoint badge (matches the flight cards) — collected now,
        // drawn after every arc so overlaps can be resolved first
        if (geoms.length > 1 && progress >= 1) {
          const mid = projectLifted(geom.interp(0.5), geom.lift, cx, cy)
          if (mid) badgeCandidates.push({ x: mid[0], y: mid[1], id: geom.flight.id, idx, selected })
        }
      })

      // Badge declutter: where numbers would pile up, only one shows — the
      // selected flight first, then earlier legs beat later ones. A badge
      // that would sit under an airport label gives way too (the label wins);
      // the selected badge always shows, drawn above the labels.
      const labelFont = `600 ${(12.5 * es).toFixed(1)}px system-ui, -apple-system, sans-serif`
      ctx.font = labelFont
      const labelList = [...labels.values()].map(({ p, iata }) => ({
        p,
        iata,
        tw: ctx.measureText(iata).width,
      }))
      const labelRects = labelList.map((l) => ({
        x: l.p[0] - l.tw / 2 - 6 * es,
        y: l.p[1] - 16 * es - 9.5 * es,
        w: l.tw + 12 * es,
        h: 19 * es,
      }))
      const badgeR = 10 * es
      const shownBadges: typeof badgeCandidates = []
      const byPriority = [...badgeCandidates].sort(
        (a, b) => Number(b.selected) - Number(a.selected) || a.idx - b.idx,
      )
      for (const c of byPriority) {
        const hitsBadge = shownBadges.some((s) => Math.hypot(s.x - c.x, s.y - c.y) < badgeR * 2 + 2)
        const hitsLabel = labelRects.some(
          (r) => c.x > r.x - badgeR && c.x < r.x + r.w + badgeR && c.y > r.y - badgeR && c.y < r.y + r.h + badgeR,
        )
        if (c.selected || (!hitsBadge && !hitsLabel)) shownBadges.push(c)
      }
      badgesRef.current = shownBadges

      const drawBadge = (c: (typeof badgeCandidates)[number]) => {
        ctx.beginPath()
        ctx.arc(c.x, c.y, badgeR, 0, Math.PI * 2)
        ctx.fillStyle = c.selected ? '#7dd3fc' : LABEL_BG
        ctx.fill()
        ctx.strokeStyle = c.selected ? 'rgba(255,255,255,0.9)' : 'rgba(176,214,255,0.45)'
        ctx.lineWidth = 1
        ctx.stroke()
        ctx.fillStyle = c.selected ? '#08222e' : LABEL_TEXT
        ctx.font = `650 ${(11.5 * es).toFixed(1)}px system-ui, -apple-system, sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(String(c.idx + 1), c.x, c.y + 0.5)
      }
      for (const c of shownBadges) if (!c.selected) drawBadge(c)

      // airport labels (drawn above arcs and unselected badges)
      ctx.font = labelFont
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      for (let i = 0; i < labelList.length; i++) {
        const { p, iata } = labelList[i]
        const r = labelRects[i]
        ctx.fillStyle = LABEL_BG
        ctx.beginPath()
        ctx.roundRect(r.x, r.y, r.w, r.h, r.h / 2)
        ctx.fill()
        ctx.strokeStyle = 'rgba(255,255,255,0.12)'
        ctx.lineWidth = 1
        ctx.stroke()
        ctx.fillStyle = LABEL_TEXT
        ctx.fillText(iata, p[0], p[1] - 16 * es + 0.5)
      }

      // the selected flight's number stays readable above everything
      for (const c of shownBadges) if (c.selected) drawBadge(c)

      // --- playback: fly the trip ---
      if (v.playback && geoms.length) {
        const pb = v.playback
        const geom = geoms[Math.min(pb.leg, geoms.length - 1)]
        if (pb.phase === 'fly') {
          const dur = v.reducedMotion ? 700 : 1800 + (geom.angular / Math.PI) * 3800
          const t = Math.min(1, (now - pb.start) / dur)
          const et = easeInOut(t)
          const pos = geom.interp(et)
          // fly low: short hops hug the ground, long hauls pull up a little —
          // the closer camera makes the ground actually stream past
          const flyZoom = Math.max(2.2, Math.min(4, 4.3 - (geom.angular / Math.PI) * 2.6))
          v.target = { rot: rotationFor(pos), zoom: flyZoom }
          const liftT = geom.lift * Math.sin(Math.PI * et)
          const p = projectLifted(pos, liftT, cx, cy)
          const p2 = projectLifted(geom.interp(Math.min(1, et + 0.01)), liftT, cx, cy)
          if (p && p2) drawPlane(p[0], p[1], Math.atan2(p2[1] - p[1], p2[0] - p[0]), 1.15 * es)
          if (t >= 1) {
            pb.phase = 'dwell'
            pb.start = now
          }
        } else if (now - pb.start > 650) {
          if (pb.leg + 1 < geoms.length) {
            pb.leg += 1
            pb.phase = 'fly'
            pb.start = now
          } else {
            v.playback = null
            v.target = null
            v.lastInteraction = now
          }
        }
      }
    }
    raf = requestAnimationFrame(render)

    // --- interaction ---
    // phones get a proportionally higher ceiling — see the zoom tuning block
    const zoomMax = () => MAX_ZOOM * Math.max(1, ZOOM_REF_PX / Math.min(w, h))
    const pointers = new Map<number, { x: number; y: number }>()
    let pinchDist = 0
    let downAt = 0
    let downPos = { x: 0, y: 0 }
    let moved = 0
    let lastMove = { x: 0, y: 0, t: 0 }

    const interact = () => {
      v.lastInteraction = performance.now()
      v.target = null
      v.playback = null
    }

    const onPointerDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId)
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pointers.size === 1) {
        v.dragging = true
        v.vLambda = 0
        v.vPhi = 0
        downAt = performance.now()
        downPos = { x: e.clientX, y: e.clientY }
        moved = 0
        lastMove = { x: e.clientX, y: e.clientY, t: downAt }
      } else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()]
        pinchDist = Math.hypot(a.x - b.x, a.y - b.y)
      }
      interact()
    }

    const onPointerMove = (e: PointerEvent) => {
      const prev = pointers.get(e.pointerId)
      if (!prev) return
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()]
        const d = Math.hypot(a.x - b.x, a.y - b.y)
        if (pinchDist > 0) {
          v.zoom = Math.max(MIN_ZOOM, Math.min(zoomMax(), v.zoom * (d / pinchDist)))
        }
        pinchDist = d
        interact()
        return
      }
      if (!v.dragging) return
      const dx = e.clientX - prev.x
      const dy = e.clientY - prev.y
      moved += Math.abs(dx) + Math.abs(dy)
      const R = Math.max(10, Math.min(w, h) * 0.42) * v.zoom
      const k = 90 / R
      v.rot[0] += dx * k
      v.rot[1] = Math.max(-85, Math.min(85, v.rot[1] - dy * k))
      const t = performance.now()
      const dtMove = Math.max(1, t - lastMove.t)
      v.vLambda = ((e.clientX - lastMove.x) * k * 1000) / dtMove
      v.vPhi = (-(e.clientY - lastMove.y) * k * 1000) / dtMove
      lastMove = { x: e.clientX, y: e.clientY, t }
      interact()
    }

    const onPointerUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId)
      if (pointers.size < 2) pinchDist = 0
      if (pointers.size === 0) {
        v.dragging = false
        // treat as a tap → maybe select a flight badge
        const dt = performance.now() - downAt
        if (moved < 6 && dt < 400) {
          v.vLambda = 0
          v.vPhi = 0
          const rect = canvas.getBoundingClientRect()
          const x = downPos.x - rect.left
          const y = downPos.y - rect.top
          let best: { id: string; d: number } | null = null
          const hitR = 18 * Math.min(1.6, Math.pow(v.zoom, 0.3)) // badges scale with zoom
          for (const bdg of badgesRef.current) {
            const d = Math.hypot(bdg.x - x, bdg.y - y)
            if (d < hitR && (!best || d < best.d)) best = { id: bdg.id, d }
          }
          if (best) propsRef.current.onSelect(best.id)
        } else if (performance.now() - lastMove.t > 80) {
          v.vLambda = 0
          v.vPhi = 0
        }
      }
    }

    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      v.zoom = Math.max(MIN_ZOOM, Math.min(zoomMax(), v.zoom * Math.exp(-e.deltaY * WHEEL_ZOOM_RATE)))
      interact()
    }

    const onDblClick = () => {
      v.target = { rot: [v.rot[0], v.rot[1]], zoom: 1 }
      v.lastInteraction = performance.now()
    }

    canvas.addEventListener('pointerdown', onPointerDown)
    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerup', onPointerUp)
    canvas.addEventListener('pointercancel', onPointerUp)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    canvas.addEventListener('dblclick', onDblClick)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerUp)
      canvas.removeEventListener('wheel', onWheel)
      canvas.removeEventListener('dblclick', onDblClick)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div ref={containerRef} className="globe-container" aria-label="Interactive globe showing flight routes">
      <canvas ref={canvasRef} className="globe-canvas" />
    </div>
  )
})

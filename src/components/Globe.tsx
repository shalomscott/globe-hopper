import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import {
  geoCircle,
  geoDistance,
  geoGraticule10,
  geoInterpolate,
  geoOrthographic,
  geoPath,
  type GeoPermissibleObjects,
} from 'd3-geo'
import { feature, mesh } from 'topojson-client'
import worldData from 'world-atlas/countries-110m.json'
import { AIRPORTS } from '../data/airports'
import { antisolarPoint } from '../lib/sun'
import type { ResolvedFlight } from '../types'

export interface GlobeHandle {
  playTrip(): void
  stop(): void
}

interface GlobeProps {
  flights: ResolvedFlight[]
  selectedId: string | null
  theme: 'day' | 'night'
  onSelect(id: string | null): void
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const world = worldData as any
const countries = feature(world, world.objects.countries) as any
const borders = mesh(world, world.objects.countries, (a: any, b: any) => a !== b)
const graticule = geoGraticule10()

// Arc gradient: origin (warm amber) → destination (rose). Direction is also
// carried by dot styling and motion, so color never works alone.
const ORIGIN_RGB = [255, 209, 102] as const
const DEST_RGB = [255, 93, 115] as const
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

// Day/night globe themes as numeric colors, cross-faded per frame so toggling
// melts from one look to the other instead of snapping.
const NIGHT = {
  ocean0: [20, 38, 74],
  ocean1: [10, 21, 38],
  land: [35, 52, 80],
  border: [148, 163, 184, 0.16],
  graticule: [148, 163, 184, 0.06],
  atmo: [96, 165, 250],
  atmoA: 0.22,
  limbA: 0.42,
  starDim: 1,
  shadeA: 0.065, // per-ring terminator shading
  cloudA: 0.12,
}
const DAY = {
  ocean0: [62, 151, 221],
  ocean1: [30, 95, 168],
  land: [141, 191, 110],
  border: [255, 255, 255, 0.3],
  graticule: [255, 255, 255, 0.08],
  atmo: [125, 211, 252],
  atmoA: 0.38,
  limbA: 0.3,
  starDim: 0.6,
  shadeA: 0.105,
  cloudA: 0.3,
}
const mixN = (a: number, b: number, t: number) => a + (b - a) * t
const mixRGB = (a: number[], b: number[], t: number) =>
  `rgb(${Math.round(mixN(a[0], b[0], t))},${Math.round(mixN(a[1], b[1], t))},${Math.round(mixN(a[2], b[2], t))})`
const mixRGBA = (a: number[], b: number[], t: number) =>
  `rgba(${Math.round(mixN(a[0], b[0], t))},${Math.round(mixN(a[1], b[1], t))},${Math.round(
    mixN(a[2], b[2], t),
  )},${mixN(a[3], b[3], t).toFixed(3)})`

// City lights on the night side, straight from the airport DB: every large
// airport plus a thinned sample of scheduled mediums (~1,300 points).
const CITY_LIGHTS: Array<[number, number, number]> = AIRPORTS.filter(
  (a, i) => a[6] === 0 || (a[6] === 1 && i % 3 === 0),
).map((a) => [a[5], a[4], a[6]])

// Drifting cloud clusters: puffs of [dLon, dLat, radiusDeg] around a center.
// Tropics drift east→west (trade winds), mid-latitudes west→east.
interface Cloud {
  lon: number
  lat: number
  speed: number
  puffs: Array<[number, number, number]>
}
const CLOUDS: Cloud[] = Array.from({ length: 26 }, () => {
  const lat = (Math.asin(Math.random() * 1.8 - 0.9) * 180) / Math.PI
  const zonal = Math.abs(lat) < 28 ? -1 : 1
  return {
    lon: Math.random() * 360 - 180,
    lat,
    speed: zonal * (0.04 + Math.random() * 0.08),
    puffs: Array.from({ length: 3 + Math.floor(Math.random() * 4) }, () => [
      (Math.random() - 0.5) * 14,
      (Math.random() - 0.5) * 5,
      2.2 + Math.random() * 4.2,
    ]),
  }
})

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
  return ((deg + 540) % 360) - 180
}

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
}

function easeOut(t: number): number {
  return 1 - Math.pow(1 - t, 3)
}

/** Rotation that centers the view on [lon, lat]. */
function rotationFor(p: [number, number]): [number, number] {
  return [-p[0], Math.max(-75, Math.min(75, -p[1]))]
}

function zoomFor(angular: number): number {
  const a = Math.min(angular, Math.PI * 0.95)
  return Math.max(1, Math.min(2.3, 0.8 / Math.sin(Math.max(a, 0.05) / 2)))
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
    themeMix: 0, // 0 = night, 1 = day; eased toward the theme prop
  })
  const geomsRef = useRef<ArcGeom[]>([])
  const badgesRef = useRef<Array<{ x: number; y: number; id: string }>>([])
  const starsRef = useRef<Star[]>([])

  // Rebuild arc geometry when flights change; keep birth times for arcs
  // that already existed so they don't re-animate.
  useEffect(() => {
    const prev = new Map(geomsRef.current.map((g) => [g.flight.id, g]))
    const now = performance.now()
    geomsRef.current = props.flights.map((flight) => {
      const from: [number, number] = [flight.fromAirport.lon, flight.fromAirport.lat]
      const to: [number, number] = [flight.toAirport.lon, flight.toAirport.lat]
      const interp = geoInterpolate(from, to)
      const angular = geoDistance(from, to)
      const samples = Array.from(
        { length: ARC_SAMPLES + 1 },
        (_, i) => interp(i / ARC_SAMPLES) as [number, number],
      )
      const existing = prev.get(flight.id)
      return {
        flight,
        samples,
        interp,
        angular,
        lift: 0.1 * Math.min(1, angular / (Math.PI / 3)),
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
    v.themeMix = propsRef.current.theme === 'day' ? 1 : 0

    let w = container.clientWidth
    let h = container.clientHeight
    let raf = 0
    let lastFrame = performance.now()

    // Soft cloud sprite, drawn once and stamped per puff (cheaper than
    // per-frame radial gradients).
    const cloudSprite = document.createElement('canvas')
    cloudSprite.width = cloudSprite.height = 64
    const sctx = cloudSprite.getContext('2d')!
    const cg = sctx.createRadialGradient(32, 32, 2, 32, 32, 30)
    cg.addColorStop(0, 'rgba(255,255,255,0.9)')
    cg.addColorStop(0.55, 'rgba(255,255,255,0.45)')
    cg.addColorStop(1, 'rgba(255,255,255,0)')
    sctx.fillStyle = cg
    sctx.fillRect(0, 0, 64, 64)

    // Sun position + terminator rings, refreshed once a minute.
    let sunCache: {
      stamp: number
      anti: [number, number]
      rings: GeoPermissibleObjects[]
    } | null = null
    const sunNow = () => {
      const stamp = Math.floor(Date.now() / 60000)
      if (!sunCache || sunCache.stamp !== stamp) {
        const anti = antisolarPoint(new Date())
        const circle = geoCircle().center(anti)
        // nested circles → soft penumbra around the terminator
        sunCache = {
          stamp,
          anti,
          rings: [98, 94.5, 91, 87.5, 84].map((r) => circle.radius(r)()),
        }
      }
      return sunCache
    }

    starsRef.current = Array.from({ length: 170 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: Math.random() * 1.1 + 0.3,
      phase: Math.random() * Math.PI * 2,
      speed: Math.random() * 1.2 + 0.4,
    }))

    const resize = () => {
      w = container.clientWidth
      h = container.clientHeight
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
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

      // ease theme cross-fade (0 = night, 1 = day)
      const themeTarget = propsRef.current.theme === 'day' ? 1 : 0
      v.themeMix = v.reducedMotion
        ? themeTarget
        : v.themeMix + (themeTarget - v.themeMix) * (1 - Math.exp(-dt * 3.5))
      const m = Math.abs(v.themeMix - themeTarget) < 0.002 ? themeTarget : v.themeMix
      v.themeMix = m

      const sun = sunNow()
      const viewCenter: [number, number] = [-v.rot[0], -v.rot[1]]

      // --- background ---
      ctx.clearRect(0, 0, w, h)
      ctx.save()
      const starDim = mixN(NIGHT.starDim, DAY.starDim, m)
      for (const s of starsRef.current) {
        const sx = s.x * w
        const sy = s.y * h
        if (Math.hypot(sx - cx, sy - cy) < R + 4) continue
        const tw = v.reducedMotion ? 0.55 : 0.45 + 0.35 * Math.sin((now / 1000) * s.speed + s.phase)
        ctx.globalAlpha = tw * starDim
        ctx.fillStyle = '#cdd9ee'
        ctx.beginPath()
        ctx.arc(sx, sy, s.r, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()

      // atmosphere glow
      const atmo = mixRGB(NIGHT.atmo, DAY.atmo, m)
      const atmoA = mixN(NIGHT.atmoA, DAY.atmoA, m)
      const glow = ctx.createRadialGradient(cx, cy, R * 0.95, cx, cy, R * 1.18)
      glow.addColorStop(0, atmo.replace('rgb', 'rgba').replace(')', `,${atmoA.toFixed(3)})`))
      glow.addColorStop(0.5, atmo.replace('rgb', 'rgba').replace(')', `,${(atmoA * 0.32).toFixed(3)})`))
      glow.addColorStop(1, atmo.replace('rgb', 'rgba').replace(')', ',0)'))
      ctx.fillStyle = glow
      ctx.beginPath()
      ctx.arc(cx, cy, R * 1.18, 0, Math.PI * 2)
      ctx.fill()

      // ocean
      const ocean = ctx.createRadialGradient(cx - R * 0.25, cy - R * 0.3, R * 0.1, cx, cy, R)
      ocean.addColorStop(0, mixRGB(NIGHT.ocean0, DAY.ocean0, m))
      ocean.addColorStop(1, mixRGB(NIGHT.ocean1, DAY.ocean1, m))
      ctx.fillStyle = ocean
      ctx.beginPath()
      ctx.arc(cx, cy, R, 0, Math.PI * 2)
      ctx.fill()

      // graticule, land, borders
      ctx.beginPath()
      path(graticule)
      ctx.strokeStyle = mixRGBA(NIGHT.graticule, DAY.graticule, m)
      ctx.lineWidth = 1
      ctx.stroke()

      ctx.beginPath()
      path(countries)
      ctx.fillStyle = mixRGB(NIGHT.land, DAY.land, m)
      ctx.fill()

      ctx.beginPath()
      path(borders)
      ctx.strokeStyle = mixRGBA(NIGHT.border, DAY.border, m)
      ctx.lineWidth = 0.7
      ctx.stroke()

      // drifting clouds (dimmed by the night shade drawn after them)
      const cloudA = mixN(NIGHT.cloudA, DAY.cloudA, m)
      for (const c of CLOUDS) {
        const lon = c.lon + (v.reducedMotion ? 0 : (now / 1000) * c.speed)
        for (const [dl, dp, r] of c.puffs) {
          const p: [number, number] = [lon + dl, c.lat + dp]
          const dView = geoDistance(p, viewCenter)
          if (dView > 1.45) continue
          const xy = projection(p)
          if (!xy) continue
          const pr = R * ((r * Math.PI) / 180)
          ctx.globalAlpha = cloudA * Math.cos(Math.min(dView, 1.45))
          ctx.drawImage(cloudSprite, xy[0] - pr * 1.5, xy[1] - pr, pr * 3, pr * 2)
        }
      }
      ctx.globalAlpha = 1

      // night side + soft terminator (real sun position)
      const shadeA = mixN(NIGHT.shadeA, DAY.shadeA, m)
      ctx.fillStyle = `rgba(4,10,24,${shadeA.toFixed(3)})`
      for (const ring of sun.rings) {
        ctx.beginPath()
        path(ring)
        ctx.fill()
      }

      // city lights sparkle on the night side (from the airport DB)
      ctx.fillStyle = 'rgb(255,205,128)'
      const lightSize = Math.sqrt(v.zoom)
      for (const [llon, llat, rank] of CITY_LIGHTS) {
        const p: [number, number] = [llon, llat]
        const dAnti = geoDistance(p, sun.anti)
        if (dAnti > 1.63) continue // day side
        const dView = geoDistance(p, viewCenter)
        if (dView > 1.5) continue
        const xy = projection(p)
        if (!xy) continue
        const nd = Math.min(1, Math.max(0, (Math.PI / 2 + 0.06 - dAnti) / 0.3))
        const a = nd * (rank === 0 ? 0.8 : 0.45) * Math.cos(Math.min(dView, 1.5))
        if (a < 0.02) continue
        ctx.globalAlpha = a
        const s = (rank === 0 ? 2.2 : 1.4) * lightSize
        ctx.fillRect(xy[0] - s / 2, xy[1] - s / 2, s, s)
      }
      ctx.globalAlpha = 1

      // limb (edge) shading for depth
      const limb = ctx.createRadialGradient(cx, cy, R * 0.85, cx, cy, R)
      limb.addColorStop(0, 'rgba(0,0,0,0)')
      limb.addColorStop(1, `rgba(2,6,16,${mixN(NIGHT.limbA, DAY.limbA, m).toFixed(3)})`)
      ctx.fillStyle = limb
      ctx.beginPath()
      ctx.arc(cx, cy, R, 0, Math.PI * 2)
      ctx.fill()

      // --- flights ---
      const geoms = geomsRef.current
      const selectedId = propsRef.current.selectedId
      const badges: Array<{ x: number; y: number; id: string }> = []
      const labels = new Map<string, { p: [number, number]; iata: string }>()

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

        const strokeRuns = (width: number, alpha: number, color?: string) => {
          if (alpha < 0.01) return
          ctx.globalAlpha = alpha
          for (let i = 1; i < pts.length; i++) {
            const a = pts[i - 1]
            const b = pts[i]
            if (!a || !b) continue
            ctx.beginPath()
            ctx.moveTo(a[0], a[1])
            ctx.lineTo(b[0], b[1])
            ctx.strokeStyle = color ?? ARC_COLORS[i]
            ctx.lineWidth = width
            ctx.stroke()
          }
          ctx.globalAlpha = 1
        }

        // night: colored glow · day: dark halo so the gradient reads on a bright globe
        strokeRuns(selected ? 8 : 5, (selected ? 0.28 : 0.15) * (1 - m))
        strokeRuns(selected ? 7 : 4.5, (selected ? 0.5 : 0.35) * m, 'rgb(12,28,56)')
        strokeRuns(selected ? 3 : 2, selected ? 1 : 0.85)

        // traveling comet — a faint pulse of motion along completed arcs
        if (!v.reducedMotion && progress >= 1 && !v.playback) {
          const t = ((now / 7000) + idx * 0.17) % 1
          const p = projectLifted(geom.interp(t), geom.lift * Math.sin(Math.PI * t), cx, cy)
          if (p) {
            ctx.globalAlpha = 0.9
            ctx.fillStyle = '#ffffff'
            ctx.beginPath()
            ctx.arc(p[0], p[1], selected ? 2.6 : 1.8, 0, Math.PI * 2)
            ctx.fill()
            ctx.globalAlpha = 1
          }
        }

        // endpoints
        const drawEndpoint = (t01: 0 | 1) => {
          const airport = t01 === 0 ? geom.flight.fromAirport : geom.flight.toAirport
          const p = projectLifted([airport.lon, airport.lat], 0, cx, cy)
          if (!p) return
          const color = t01 === 0 ? ARC_COLORS[0] : ARC_COLORS[ARC_SAMPLES]
          if (!v.reducedMotion) {
            const pulse = ((now / 1600) + idx * 0.31 + t01 * 0.5) % 1
            ctx.globalAlpha = (1 - pulse) * 0.45
            ctx.strokeStyle = color
            ctx.lineWidth = 1.4
            ctx.beginPath()
            ctx.arc(p[0], p[1], 3.5 + pulse * 10, 0, Math.PI * 2)
            ctx.stroke()
            ctx.globalAlpha = 1
          }
          ctx.fillStyle = color
          ctx.beginPath()
          ctx.arc(p[0], p[1], 3.2, 0, Math.PI * 2)
          ctx.fill()
          ctx.fillStyle = '#0b1526'
          ctx.beginPath()
          ctx.arc(p[0], p[1], 1.2, 0, Math.PI * 2)
          ctx.fill()
          labels.set(airport.iata, { p, iata: airport.iata })
        }
        if (progress > 0.05) drawEndpoint(0)
        if (progress >= 1) drawEndpoint(1)

        // numbered midpoint badge (matches the flight cards)
        if (geoms.length > 1 && progress >= 1) {
          const mid = projectLifted(geom.interp(0.5), geom.lift, cx, cy)
          if (mid) {
            badges.push({ x: mid[0], y: mid[1], id: geom.flight.id })
            ctx.beginPath()
            ctx.arc(mid[0], mid[1], 8.5, 0, Math.PI * 2)
            ctx.fillStyle = selected ? ARC_COLORS[Math.floor(ARC_SAMPLES / 2)] : LABEL_BG
            ctx.fill()
            ctx.strokeStyle = ARC_COLORS[Math.floor(ARC_SAMPLES / 2)]
            ctx.lineWidth = 1.2
            ctx.stroke()
            ctx.fillStyle = selected ? '#1a0a10' : LABEL_TEXT
            ctx.font = '700 10px system-ui, -apple-system, sans-serif'
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            ctx.fillText(String(idx + 1), mid[0], mid[1] + 0.5)
          }
        }
      })
      badgesRef.current = badges

      // airport labels (drawn last so they sit above arcs)
      ctx.font = '600 10.5px system-ui, -apple-system, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      for (const { p, iata } of labels.values()) {
        const tw = ctx.measureText(iata).width
        const bx = p[0]
        const by = p[1] - 14
        ctx.fillStyle = LABEL_BG
        ctx.beginPath()
        ctx.roundRect(bx - tw / 2 - 5, by - 8, tw + 10, 16, 8)
        ctx.fill()
        ctx.strokeStyle = 'rgba(255,255,255,0.12)'
        ctx.lineWidth = 1
        ctx.stroke()
        ctx.fillStyle = LABEL_TEXT
        ctx.fillText(iata, bx, by + 0.5)
      }

      // --- playback: fly the trip ---
      if (v.playback && geoms.length) {
        const pb = v.playback
        const geom = geoms[Math.min(pb.leg, geoms.length - 1)]
        if (pb.phase === 'fly') {
          const dur = v.reducedMotion ? 700 : 1800 + (geom.angular / Math.PI) * 3800
          const t = Math.min(1, (now - pb.start) / dur)
          const et = easeInOut(t)
          const pos = geom.interp(et)
          v.target = { rot: rotationFor(pos), zoom: 1.35 }
          const liftT = geom.lift * Math.sin(Math.PI * et)
          const p = projectLifted(pos, liftT, cx, cy)
          const p2 = projectLifted(geom.interp(Math.min(1, et + 0.01)), liftT, cx, cy)
          if (p && p2) drawPlane(p[0], p[1], Math.atan2(p2[1] - p[1], p2[0] - p[0]), 1.15)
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
          v.zoom = Math.max(0.7, Math.min(4, v.zoom * (d / pinchDist)))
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
          for (const bdg of badgesRef.current) {
            const d = Math.hypot(bdg.x - x, bdg.y - y)
            if (d < 16 && (!best || d < best.d)) best = { id: bdg.id, d }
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
      v.zoom = Math.max(0.7, Math.min(4, v.zoom * Math.exp(-e.deltaY * 0.0016)))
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

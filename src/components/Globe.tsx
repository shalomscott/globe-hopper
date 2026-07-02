import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { geoDistance, geoGraticule10, geoInterpolate, geoOrthographic, geoPath } from 'd3-geo'
import { feature, mesh } from 'topojson-client'
import worldData from 'world-atlas/countries-110m.json'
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

const OCEAN_CENTER = '#14264a'
const OCEAN_EDGE = '#0a1526'
const LAND_FILL = '#233450'
const BORDER_STROKE = 'rgba(148,163,184,0.16)'
const GRATICULE_STROKE = 'rgba(148,163,184,0.06)'
const LABEL_TEXT = '#e6edf7'
const LABEL_BG = 'rgba(9,16,31,0.78)'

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

    let w = container.clientWidth
    let h = container.clientHeight
    let raf = 0
    let lastFrame = performance.now()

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

      // --- background ---
      ctx.clearRect(0, 0, w, h)
      ctx.save()
      for (const s of starsRef.current) {
        const sx = s.x * w
        const sy = s.y * h
        if (Math.hypot(sx - cx, sy - cy) < R + 4) continue
        const tw = v.reducedMotion ? 0.55 : 0.45 + 0.35 * Math.sin((now / 1000) * s.speed + s.phase)
        ctx.globalAlpha = tw
        ctx.fillStyle = '#cdd9ee'
        ctx.beginPath()
        ctx.arc(sx, sy, s.r, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()

      // atmosphere glow
      const glow = ctx.createRadialGradient(cx, cy, R * 0.95, cx, cy, R * 1.18)
      glow.addColorStop(0, 'rgba(96,165,250,0.22)')
      glow.addColorStop(0.5, 'rgba(96,165,250,0.07)')
      glow.addColorStop(1, 'rgba(96,165,250,0)')
      ctx.fillStyle = glow
      ctx.beginPath()
      ctx.arc(cx, cy, R * 1.18, 0, Math.PI * 2)
      ctx.fill()

      // ocean
      const ocean = ctx.createRadialGradient(cx - R * 0.25, cy - R * 0.3, R * 0.1, cx, cy, R)
      ocean.addColorStop(0, OCEAN_CENTER)
      ocean.addColorStop(1, OCEAN_EDGE)
      ctx.fillStyle = ocean
      ctx.beginPath()
      ctx.arc(cx, cy, R, 0, Math.PI * 2)
      ctx.fill()

      // graticule, land, borders
      ctx.beginPath()
      path(graticule)
      ctx.strokeStyle = GRATICULE_STROKE
      ctx.lineWidth = 1
      ctx.stroke()

      ctx.beginPath()
      path(countries)
      ctx.fillStyle = LAND_FILL
      ctx.fill()

      ctx.beginPath()
      path(borders)
      ctx.strokeStyle = BORDER_STROKE
      ctx.lineWidth = 0.7
      ctx.stroke()

      // limb (edge) shading for depth
      const limb = ctx.createRadialGradient(cx, cy, R * 0.85, cx, cy, R)
      limb.addColorStop(0, 'rgba(0,0,0,0)')
      limb.addColorStop(1, 'rgba(2,6,16,0.42)')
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

        const strokeRuns = (width: number, alpha: number) => {
          ctx.globalAlpha = alpha
          for (let i = 1; i < pts.length; i++) {
            const a = pts[i - 1]
            const b = pts[i]
            if (!a || !b) continue
            ctx.beginPath()
            ctx.moveTo(a[0], a[1])
            ctx.lineTo(b[0], b[1])
            ctx.strokeStyle = ARC_COLORS[i]
            ctx.lineWidth = width
            ctx.stroke()
          }
          ctx.globalAlpha = 1
        }

        strokeRuns(selected ? 8 : 5, selected ? 0.28 : 0.15)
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

import { useEffect, useRef, useState } from 'react'
import { cityFaces } from '../data/cityModels'
import { cityTint, faceFill } from '../lib/cityKit'

// City workbench — a hidden dev page for authoring the miniature city
// dioramas in isolation, without driving the whole globe. Renders a model
// large through the same shading pipeline as the globe pass (shared
// cityTint/faceFill), with orbit, camera-tilt and sun controls.
//
// Open at /#citylab — or with preset state for screenshots:
//   /#citylab/ATH/35/210/55   →  model / sun-elevation° / sun-azimuth° / camera-tilt°

const MODELS = [
  { key: 'ATH', label: 'Athens' },
  { key: 'LIS', label: 'Lisbon' },
  { key: 'JFK', label: 'New York' },
  { key: 'TLV', label: 'TLV · procedural' },
  { key: 'ZRH', label: 'ZRH · procedural' },
]

// muted olive-tan, close to the shader's climate tint around the Mediterranean
const GROUND: [number, number, number] = [164, 178, 122]

interface LabParams {
  model: string
  sunEl: number // solar elevation, deg (negative = night)
  sunAz: number // solar azimuth, deg
  tilt: number // camera angle above the horizon, deg (90 = top-down)
  yaw: number // model rotation, deg
  zoom: number
  spin: boolean
}

function initialParams(): LabParams {
  const seg = window.location.hash.split('/')
  return {
    model: seg[1] && MODELS.some((m) => m.key === seg[1]) ? seg[1] : 'ATH',
    sunEl: seg[2] !== undefined ? Number(seg[2]) : 38,
    sunAz: seg[3] !== undefined ? Number(seg[3]) : 215,
    tilt: seg[4] !== undefined ? Number(seg[4]) : 52,
    yaw: 0,
    zoom: 1,
    spin: false,
  }
}

export default function CityLab() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const p = useRef<LabParams>(initialParams()).current
  // UI state mirrors the mutable params so sliders re-render; the rAF loop
  // reads the params object directly.
  const [, bump] = useState(0)
  const rerender = () => bump((n) => n + 1)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let raf = 0
    let w = 0
    let h = 0
    let dpr = 1
    let last = performance.now()

    const resize = () => {
      w = window.innerWidth
      h = window.innerHeight
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      canvas.style.width = `${w}px`
      canvas.style.height = `${h}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    const render = (now: number) => {
      raf = requestAnimationFrame(render)
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      if (p.spin) p.yaw = (p.yaw + dt * 24) % 360

      const cx = w / 2
      const cy = h / 2 + h * 0.06
      const s = (Math.min(w, h) / 4.6) * p.zoom
      const tiltR = (p.tilt * Math.PI) / 180
      const yawR = (p.yaw * Math.PI) / 180
      const sinT = Math.sin(tiltR)
      const cosT = Math.cos(tiltR)
      const cosY = Math.cos(yawR)
      const sinY = Math.sin(yawR)
      const elR = (p.sunEl * Math.PI) / 180
      const azR = (p.sunAz * Math.PI) / 180
      const sun = [Math.sin(azR) * Math.cos(elR), Math.cos(azR) * Math.cos(elR), Math.sin(elR)]
      const tint = cityTint(Math.sin(elR))

      // background: deep app navy, sinking toward black at night
      ctx.fillStyle = `rgb(${Math.round(10 + 8 * tint.dayF)},${Math.round(
        19 + 12 * tint.dayF,
      )},${Math.round(34 + 16 * tint.dayF)})`
      ctx.fillRect(0, 0, w, h)

      const project = (mx: number, my: number, mz: number): [number, number, number, number, number] => {
        const x2 = mx * cosY - my * sinY
        const y2 = mx * sinY + my * cosY
        return [cx + x2 * s, cy - (y2 * sinT + mz * cosT) * s, x2, y2, mz * sinT - y2 * cosT]
      }

      // ground disc so the model sits on terrain-colored land
      ctx.beginPath()
      for (let i = 0; i <= 48; i++) {
        const a = (i / 48) * Math.PI * 2
        const [X, Y] = project(Math.cos(a) * 1.7, Math.sin(a) * 1.7, 0)
        if (i === 0) ctx.moveTo(X, Y)
        else ctx.lineTo(X, Y)
      }
      ctx.closePath()
      ctx.fillStyle = faceFill({ pts: [], color: GROUND, flat: true }, 0, tint)
      ctx.fill()

      // the model, through the exact globe shading pipeline; ground plates
      // (flat faces) underlay everything, matching the globe pass
      const draws: Array<{ xs: number[]; ys: number[]; depth: number; fill: string }> = []
      const flats: typeof draws = []
      const model = cityFaces(p.model)
      for (const face of model) {
        const npts = face.pts.length
        const xs = new Array<number>(npts)
        const ys = new Array<number>(npts)
        const rx = new Array<number>(npts)
        const ry = new Array<number>(npts)
        const rz = new Array<number>(npts)
        let depth = 0
        for (let i = 0; i < npts; i++) {
          const [X, Y, x2, y2, d] = project(face.pts[i][0], face.pts[i][1], face.pts[i][2])
          xs[i] = X
          ys[i] = Y
          rx[i] = x2
          ry[i] = y2
          rz[i] = face.pts[i][2]
          depth += d
        }
        let area = 0
        for (let i = 0; i < npts; i++) {
          const j = (i + 1) % npts
          area += xs[i] * ys[j] - xs[j] * ys[i]
        }
        if (area >= -0.5) continue
        let lam = 0
        if (!face.flat && !face.win) {
          const ax = rx[1] - rx[0]
          const ay = ry[1] - ry[0]
          const az = rz[1] - rz[0]
          const bx = rx[2] - rx[0]
          const by = ry[2] - ry[0]
          const bz = rz[2] - rz[0]
          const nx = ay * bz - az * by
          const ny = az * bx - ax * bz
          const nz = ax * by - ay * bx
          const nlen = Math.hypot(nx, ny, nz) || 1
          lam = Math.max(0, (nx * sun[0] + ny * sun[1] + nz * sun[2]) / nlen)
        }
        ;(face.flat ? flats : draws).push({ xs, ys, depth: depth / npts, fill: faceFill(face, lam, tint) })
      }
      draws.sort((a, b) => a.depth - b.depth)
      for (const d of [...flats, ...draws]) {
        ctx.fillStyle = d.fill
        ctx.strokeStyle = d.fill
        ctx.lineWidth = 0.6
        ctx.beginPath()
        ctx.moveTo(d.xs[0], d.ys[0])
        for (let i = 1; i < d.xs.length; i++) ctx.lineTo(d.xs[i], d.ys[i])
        ctx.closePath()
        ctx.fill()
        ctx.stroke()
      }

      ctx.fillStyle = 'rgba(230,237,247,0.55)'
      ctx.font = '12px ui-monospace, monospace'
      ctx.textAlign = 'left'
      ctx.fillText(`${p.model} · ${model.length} faces`, 16, 24)
    }
    raf = requestAnimationFrame(render)

    // orbit with the pointer, zoom with the wheel
    let dragging = false
    let lastPt = { x: 0, y: 0 }
    const down = (e: PointerEvent) => {
      dragging = true
      lastPt = { x: e.clientX, y: e.clientY }
      canvas.setPointerCapture(e.pointerId)
    }
    const move = (e: PointerEvent) => {
      if (!dragging) return
      p.yaw = (p.yaw + (e.clientX - lastPt.x) * 0.4) % 360
      p.tilt = Math.max(15, Math.min(89, p.tilt + (e.clientY - lastPt.y) * 0.25))
      lastPt = { x: e.clientX, y: e.clientY }
    }
    const up = () => {
      dragging = false
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      p.zoom = Math.max(0.4, Math.min(4, p.zoom * Math.exp(-e.deltaY * 0.0016)))
    }
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('wheel', wheel, { passive: false })

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('wheel', wheel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const slider = (
    label: string,
    value: number,
    min: number,
    max: number,
    set: (v: number) => void,
  ) => (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#9fb0c8' }}>
      <span style={{ width: 74 }}>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => {
          set(Number(e.target.value))
          rerender()
        }}
        style={{ width: 130 }}
      />
      <span style={{ width: 34, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
        {Math.round(value)}°
      </span>
    </label>
  )

  return (
    <div style={{ position: 'fixed', inset: 0, overflow: 'hidden' }}>
      <canvas ref={canvasRef} style={{ display: 'block', cursor: 'grab', touchAction: 'none' }} />
      <div
        style={{
          position: 'fixed',
          left: '50%',
          bottom: 18,
          transform: 'translateX(-50%)',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '10px 22px',
          padding: '12px 18px',
          borderRadius: 14,
          background: 'rgba(9,16,31,0.85)',
          border: '1px solid rgba(176,214,255,0.18)',
          backdropFilter: 'blur(6px)',
        }}
      >
        <div style={{ display: 'flex', gap: 6 }}>
          {MODELS.map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => {
                p.model = m.key
                window.location.hash = `#citylab/${m.key}`
                rerender()
              }}
              style={{
                padding: '5px 10px',
                borderRadius: 8,
                fontSize: 12,
                cursor: 'pointer',
                border: '1px solid rgba(176,214,255,0.25)',
                background: p.model === m.key ? '#7dd3fc' : 'transparent',
                color: p.model === m.key ? '#08222e' : '#c9d7ea',
                fontWeight: 600,
              }}
            >
              {m.label}
            </button>
          ))}
        </div>
        {slider('Sun height', p.sunEl, -12, 78, (v) => (p.sunEl = v))}
        {slider('Sun az.', p.sunAz, 0, 360, (v) => (p.sunAz = v))}
        {slider('Camera', p.tilt, 15, 89, (v) => (p.tilt = v))}
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#9fb0c8' }}>
          <input
            type="checkbox"
            checked={p.spin}
            onChange={(e) => {
              p.spin = e.target.checked
              rerender()
            }}
          />
          spin
        </label>
      </div>
    </div>
  )
}

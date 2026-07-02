import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import {
  geoDistance,
  geoEquirectangular,
  geoGraticule10,
  geoInterpolate,
  geoOrthographic,
  geoPath,
} from 'd3-geo'
import { feature, mesh } from 'topojson-client'
import worldData from 'world-atlas/countries-110m.json'
import earthHeightUrl from '../assets/earth-height.webp'
import earthTintUrl from '../assets/earth-tint.webp'
import { AIRPORTS } from '../data/airports'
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

// One sun-lit planet: a blue-marble base, with the actual night side darkened
// per-pixel by the shading pass (no theme toggle — the sun decides).
const OCEAN_CENTER = 'rgb(64,152,222)'
const OCEAN_EDGE = 'rgb(24,82,150)'
const LAND_FILL = 'rgb(139,190,108)'
const COAST_STROKE = 'rgba(12,45,85,0.42)'
const BORDER_STROKE = 'rgba(255,255,255,0.3)'
const GRATICULE_STROKE = 'rgba(255,255,255,0.07)'
const ATMO = [125, 211, 252]
const ATMO_A = 0.36
const LIMB_A = 0.34
const STAR_DIM = 0.75
const ARC_HALO = 'rgb(12,28,56)'

// Stylized-atlas land: a climate tint (satellite imagery posterized to a
// small designed palette, then smoothed) plus a grayscale heightmap. The
// shader colors terrain from the tint, whitens peaks, and hillshades the
// relief — smooth designed color at any zoom, never photographic blur.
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
const heightImage = loadImage(earthHeightUrl)

const GLOBE_VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`

// The daylit planet surface: ocean gradient, stylized terrain (climate tint
// + altitude accents + hillshaded relief, gated by a land mask so the vector
// coastlines stay authoritative) and a day-side ocean glint. Night darkening
// happens in a 2D overlay above the vector strokes, so graticule and borders
// sink into the dark too.
const GLOBE_FRAG = `
precision highp float;
uniform vec2 uCenter;   // globe center, device px, GL orientation (y up)
uniform float uR;       // globe radius, device px
uniform float uDpr;     // device pixels per CSS pixel
uniform vec3 uEast;
uniform vec3 uNorth;
uniform vec3 uForward;
uniform vec3 uSun;
uniform sampler2D uTex;    // climate tint
uniform sampler2D uMask;   // land polygons
uniform sampler2D uHeight; // elevation

const float PI = 3.14159265358979;
const vec3 OCEAN_C = vec3(0.251, 0.596, 0.871);
const vec3 OCEAN_E = vec3(0.094, 0.322, 0.588);
const vec3 ROCK = vec3(0.60, 0.57, 0.52);
const vec3 SNOW = vec3(0.94, 0.96, 0.97);
const vec2 HTEXEL = vec2(1.0 / 2048.0, 1.0 / 1024.0);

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
  vec3 tE = normalize(vec3(-p.y, p.x, 0.0));
  vec3 tN = cross(p, tE);
  // --- parallax: look the terrain up where the VIEW RAY meets the
  // exaggerated elevation, so peaks genuinely shift as the globe turns.
  // Anchored at sea level (offset ~ height), which keeps coastlines
  // exactly where the vector layer draws them.
  float cosLat = max(cos(lat), 0.2);
  vec2 uvPerTangent = vec2(1.0 / (2.0 * PI * cosLat), -1.0 / PI);
  vec2 viewT = vec2(dot(uForward, tE), dot(uForward, tN));
  vec2 pdir = viewT / max(zz, 0.4) * 0.009 * uvPerTangent;
  float hp = texture2D(uHeight, tc).r;
  vec2 tcp = tc - pdir * hp;
  hp = texture2D(uHeight, tcp).r;
  tcp = tc - pdir * hp;
  hp = texture2D(uHeight, tcp).r;
  tcp = tc - pdir * hp;
  vec3 land = texture2D(uTex, tcp).rgb;
  // altitude accents: highlands go rocky, high peaks and ice sheets white
  float e = texture2D(uHeight, tcp).r;
  land = mix(land, ROCK, smoothstep(0.34, 0.70, e) * 0.45);
  land = mix(land, SNOW, smoothstep(0.60, 0.85, e));
  // hillshade: tilt the sphere normal by the height gradient and relight
  // from a fixed, mostly-frontal studio light; a wide gradient stencil and
  // gentle gain keep slopes in the midtones at every angle and zoom
  float hx = texture2D(uHeight, tcp + vec2(HTEXEL.x * 1.5, 0.0)).r
           - texture2D(uHeight, tcp - vec2(HTEXEL.x * 1.5, 0.0)).r;
  float hy = texture2D(uHeight, tcp + vec2(0.0, HTEXEL.y * 1.5)).r
           - texture2D(uHeight, tcp - vec2(0.0, HTEXEL.y * 1.5)).r;
  vec3 nrm = normalize(p - (tE * hx - tN * hy) * 4.5);
  vec3 lightDir = normalize(-0.3 * uEast + 0.4 * uNorth + 0.87 * uForward);
  float relief = dot(nrm, lightDir) - dot(p, lightDir);
  // fade relief as zoom outruns the heightmap's native resolution —
  // shading a magnified bilinear surface reads as puffy emboss, not rock
  float texelPx = uR / uDpr * (2.0 * PI / 2048.0); // CSS px per height texel
  float detail = clamp(1.6 / texelPx, 0.4, 1.0);
  land *= clamp(1.0 + relief * 1.9 * detail, 0.78, 1.18);
  // occlusion: valleys sink gently, ridgelines catch a little extra light
  // (unsharp mask of elevation via a blurred mip of the heightmap); its
  // halo width is fixed in texels, so it fades fastest with magnification
  float eBlur = texture2D(uHeight, tcp, 3.5).r;
  land *= 1.0 + clamp((e - eBlur) * 0.9, -0.10, 0.13) * detail * detail;
  float m = texture2D(uMask, tc).r;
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
        for (const name of ['uCenter', 'uR', 'uDpr', 'uEast', 'uNorth', 'uForward', 'uSun', 'uTex', 'uMask', 'uHeight']) {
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
        // land mask (unit 1): the countries rasterized once to equirect —
        // the shader shows texture inside it, styled ocean outside, so the
        // vector coastlines stay the single source of truth for shorelines
        const MW = 2048
        const MH = 1024
        const maskCanvas = document.createElement('canvas')
        maskCanvas.width = MW
        maskCanvas.height = MH
        const mg = maskCanvas.getContext('2d')!
        mg.fillStyle = '#000'
        mg.fillRect(0, 0, MW, MH)
        const eq = geoEquirectangular()
          .scale(MW / (2 * Math.PI))
          .translate([MW / 2, MH / 2])
        mg.fillStyle = '#fff'
        mg.beginPath()
        geoPath(eq, mg)(countries)
        mg.fill()
        makeTex(1)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskCanvas)
        gl.generateMipmap(gl.TEXTURE_2D)
        // climate tint (unit 0): flat land-green until the image arrives;
        // heightmap (unit 2): sea level, so no relief until it arrives
        const placeholder = (unit: number, rgba: [number, number, number, number]) => {
          makeTex(unit)
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA,
            1,
            1,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            new Uint8Array(rgba),
          )
          gl.generateMipmap(gl.TEXTURE_2D)
        }
        placeholder(0, [132, 182, 102, 255])
        placeholder(2, [0, 0, 0, 255])
        gl.uniform1i(glLoc.uTex, 0)
        gl.uniform1i(glLoc.uMask, 1)
        gl.uniform1i(glLoc.uHeight, 2)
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
          // night darkening: smoothstep across a ~18° twilight band,
          // deep enough that only the city lights sparkle through
          let t = (d + 0.02) / 0.32
          t = t < 0 ? 0 : t > 1 ? 1 : t
          const night = (1 - t * t * (3 - 2 * t)) * 0.9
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
          data[k] = (3 * night + 255 * warm) / a
          data[k + 1] = (7 * night + 132 * warm) / a
          data[k + 2] = (18 * night + 70 * warm) / a
          data[k + 3] = Math.min(255, a * 255)
        }
      }
      shadeCtx.putImageData(shadeImg, 0, 0)
    }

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

      // planet surface: GPU pass (stylized terrain, ocean, glint)
      if (gl && glProgram) {
        if (!texUploaded && tintImage.img && heightImage.img) {
          gl.activeTexture(gl.TEXTURE0)
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tintImage.img)
          gl.generateMipmap(gl.TEXTURE_2D)
          gl.activeTexture(gl.TEXTURE2)
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, heightImage.img)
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
        gl.uniform1f(glLoc.uDpr, dpr)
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

      ctx.beginPath()
      path(coastline)
      ctx.strokeStyle = COAST_STROKE
      ctx.lineWidth = 1
      ctx.stroke()

      ctx.beginPath()
      path(borders)
      ctx.strokeStyle = BORDER_STROKE
      ctx.lineWidth = 0.7
      ctx.stroke()

      // night falls over surface and vectors alike
      renderShade(sun.vec)
      ctx.save()
      ctx.beginPath()
      ctx.arc(cx, cy, R, 0, Math.PI * 2)
      ctx.clip()
      ctx.drawImage(shadeCanvas, cx - R - 2, cy - R - 2, R * 2 + 4, R * 2 + 4)
      ctx.restore()

      // city lights sparkle on the night side (from the airport DB),
      // each with its own slow twinkle
      ctx.fillStyle = 'rgb(255,214,140)'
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
          : 0.8 + 0.2 * Math.sin(now * 0.0011 * (1 + (li % 7) * 0.3) + li * 1.7)
        const a = nd * (rank === 0 ? 1 : 0.65) * twinkle * Math.cos(Math.min(dView, 1.5))
        if (a < 0.02) continue
        ctx.globalAlpha = a
        const s = (rank === 0 ? 2.2 : 1.4) * lightSize
        ctx.fillRect(xy[0] - s / 2, xy[1] - s / 2, s, s)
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

        // dark halo keeps the gradient readable on the bright day side
        strokeRuns(selected ? 7 : 4.5, selected ? 0.5 : 0.35, ARC_HALO)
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

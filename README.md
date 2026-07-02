# 🌍 Globe Hopper

Plot your flight itinerary on a beautiful interactive globe and share it with a single link. Fully client-side — no backend, no accounts, no tracking. Your entire trip is encoded in the URL.

## Features

- **Interactive globe** — custom canvas renderer (d3-geo orthographic): drag to spin with inertia, scroll/pinch to zoom, idle auto-rotation, animated great-circle arcs with altitude lift, glowing airport markers, twinkling starfield.
- **A living planet** — stylized-atlas terrain in the spirit of a premium board game: climate-true color zones (sandy Sahara, deep-green Amazon, white ice caps) drawn from a designed palette, with game-engine terrain tricks — parallax mapping (peaks shift against valleys as the globe turns), hillshading, and occlusion (valleys sink into shadow, ridgelines catch the light) — so mountain ranges visibly sculpt the continents in 3D. A tiny WebGL shader renders it at full device resolution from two small textures (a smoothed climate tint + a heightmap, ~80 KB total). Lit by the real sun: a smooth day/night terminator whose warm sunset band dissolves into a deep, dark night where city lights twinkle (derived from the airport database), plus a sun glint on the day-side ocean and crisp vector coastlines.
- **Effortless entry** — airport autocomplete over 5,300+ IATA airports (searchable by code, city, or name), chained legs (next origin prefills from last destination), automatic chronological ordering.
- **Fly the trip** — a playback mode that flies a little plane along each leg while the camera follows.
- **Trip stats** — total distance (km/mi toggle), time in the air, countries visited, plus "n nights in ..." stay chips between legs.
- **Share with a link** — the whole itinerary is compactly encoded in the URL hash. Shared links open in a clean **read-only presentation mode** (no editing chrome); recipients can tap the pencil to make the trip their own.
- **Mobile bottom sheet** — on phones the globe fills the screen and the itinerary lives in a draggable bottom sheet that snaps between a slim peek bar and a full panel.
- Crisp [Lucide](https://lucide.dev) icons; respects `prefers-reduced-motion`; trips also persist to localStorage.

## URL format

```
#1/<title>/<FROM>.<TO>.<YYYYMMDD>.<HHMM>.<MINUTES>,.../v
```

Time and duration are optional; a trailing `/v` marks a read-only share link.

## Development

```sh
npm install
npm run dev      # local dev server
npm run build    # type-check + production build (static, deploy the dist/ folder anywhere)
```

## Data

- Airports: generated from [OurAirports](https://ourairports.com/data/) (public domain), with traveler-friendly city names merged from [OpenFlights](https://openflights.org/data.html).
- World map: [world-atlas](https://github.com/topojson/world-atlas) 1:110m TopoJSON.
- Terrain: climate tint baked from [three-globe](https://github.com/vasturiano/three-globe)'s cloud-free day imagery (posterized to a designed palette, then smoothed) plus its elevation map for the hillshaded relief — ~80 KB of WebP in total.

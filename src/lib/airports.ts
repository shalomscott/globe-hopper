import { AIRPORTS } from '../data/airports'
import type { Airport } from '../types'

const all: Airport[] = AIRPORTS.map(([iata, name, city, country, lat, lon, rank]) => ({
  iata,
  name,
  city,
  country,
  lat,
  lon,
  rank,
}))

const byIata = new Map(all.map((a) => [a.iata, a]))

// Precomputed lowercase haystacks for search.
const index = all.map((a) => ({
  a,
  city: a.city.toLowerCase(),
  name: a.name.toLowerCase(),
}))

export function getAirport(iata: string): Airport | undefined {
  return byIata.get(iata.toUpperCase())
}

let regionNames: Intl.DisplayNames | null = null
try {
  regionNames = new Intl.DisplayNames(['en'], { type: 'region' })
} catch {
  regionNames = null
}

export function countryName(code: string): string {
  try {
    return regionNames?.of(code) ?? code
  } catch {
    return code
  }
}

export function searchAirports(query: string, limit = 8): Airport[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const qUpper = q.toUpperCase()
  const scored: Array<{ a: Airport; score: number }> = []
  for (const { a, city, name } of index) {
    let score: number
    if (a.iata === qUpper) score = 0
    else if (q.length <= 3 && a.iata.startsWith(qUpper)) score = 1
    else if (city.startsWith(q)) score = 2
    else if (name.startsWith(q)) score = 3
    else if (q.length >= 3 && (city.includes(q) || name.includes(q))) score = 4
    else continue
    scored.push({ a, score })
  }
  scored.sort(
    (x, y) =>
      x.score - y.score ||
      x.a.rank - y.a.rank ||
      x.a.city.length - y.a.city.length ||
      x.a.iata.localeCompare(y.a.iata),
  )
  return scored.slice(0, limit).map((s) => s.a)
}

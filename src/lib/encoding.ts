import type { Flight, Trip } from '../types'

// Hash format (version 1), kept short and human-skimmable:
//   #1/My%20Summer%20Trip/TLV.JFK.20260715.1030.750,JFK.SFO.20260722..
// Each leg: FROM.TO.YYYYMMDD.HHMM.MINUTES — time/minutes may be empty.
// A trailing "/v" marks a shared read-only (presentation) link.

const STORAGE_KEY = 'globe-hopper-trip'

export function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `id-${Math.random().toString(36).slice(2)}`
}

export function encodeTrip(trip: Trip, view = false): string {
  const legs = trip.flights
    .map((f) => {
      const date = f.date.replaceAll('-', '')
      const time = f.time.replace(':', '')
      const min = f.minutes ? String(f.minutes) : ''
      return [f.from, f.to, date, time, min].join('.')
    })
    .join(',')
  return `1/${encodeURIComponent(trip.title)}/${legs}${view ? '/v' : ''}`
}

export interface DecodedTrip {
  trip: Trip
  view: boolean
}

export function decodeTrip(hash: string): DecodedTrip | null {
  const raw = hash.replace(/^#/, '')
  if (!raw.startsWith('1/')) return null
  const rest = raw.slice(2)
  const slash = rest.indexOf('/')
  if (slash === -1) return null
  let title = ''
  try {
    title = decodeURIComponent(rest.slice(0, slash))
  } catch {
    title = rest.slice(0, slash)
  }
  let legsRaw = rest.slice(slash + 1)
  const view = legsRaw.endsWith('/v')
  if (view) legsRaw = legsRaw.slice(0, -2)
  const flights: Flight[] = []
  if (legsRaw) {
    for (const leg of legsRaw.split(',')) {
      const [from, to, date, time, min] = leg.split('.')
      if (!/^[A-Z]{3}$/i.test(from ?? '') || !/^[A-Z]{3}$/i.test(to ?? '')) continue
      if (!/^\d{8}$/.test(date ?? '')) continue
      flights.push({
        id: newId(),
        from: from.toUpperCase(),
        to: to.toUpperCase(),
        date: `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`,
        time: /^\d{4}$/.test(time ?? '') ? `${time.slice(0, 2)}:${time.slice(2, 4)}` : '',
        minutes: /^\d+$/.test(min ?? '') ? Math.min(parseInt(min, 10), 24 * 60 * 2) : 0,
      })
    }
  }
  return { trip: { title, flights }, view }
}

export function writeHash(trip: Trip, view = false): void {
  const hash = trip.flights.length || trip.title ? `#${encodeTrip(trip, view)}` : ''
  const url = window.location.pathname + window.location.search + hash
  window.history.replaceState(null, '', url)
}

export function saveLocal(trip: Trip): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trip))
  } catch {
    /* storage unavailable — URL hash still persists the trip */
  }
}

export function loadLocal(): Trip | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Trip
    if (!parsed || !Array.isArray(parsed.flights)) return null
    return {
      title: typeof parsed.title === 'string' ? parsed.title : '',
      flights: parsed.flights.filter(
        (f) => f && typeof f.from === 'string' && typeof f.to === 'string' && typeof f.date === 'string',
      ),
    }
  } catch {
    return null
  }
}

export function loadInitialTrip(): DecodedTrip {
  const fromHash = window.location.hash.length > 2 ? decodeTrip(window.location.hash) : null
  if (fromHash) return fromHash
  return { trip: loadLocal() ?? { title: '', flights: [] }, view: false }
}

export const EXAMPLE_TRIP: Trip = {
  title: 'Summer Adventure',
  flights: [
    { id: newId(), from: 'TLV', to: 'ATH', date: '2026-07-12', time: '08:45', minutes: 115 },
    { id: newId(), from: 'ATH', to: 'LIS', date: '2026-07-16', time: '11:20', minutes: 265 },
    { id: newId(), from: 'LIS', to: 'JFK', date: '2026-07-21', time: '09:55', minutes: 465 },
    { id: newId(), from: 'JFK', to: 'TLV', date: '2026-07-28', time: '23:30', minutes: 630 },
  ],
}

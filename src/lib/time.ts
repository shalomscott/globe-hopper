import tzLookup from '@photostructure/tz-lookup'
import type { Airport, ResolvedFlight } from '../types'

// All flight times in the app are wall-clock local to their airport; this
// module is the one place that converts between those and real instants
// (plus plain calendar-date arithmetic on YYYY-MM-DD strings).

/** Whole days between two YYYY-MM-DD calendar dates (b - a). */
export function daysBetween(a: string, b: string): number {
  const pa = a.split('-').map(Number)
  const pb = b.split('-').map(Number)
  const da = Date.UTC(pa[0], pa[1] - 1, pa[2])
  const db = Date.UTC(pb[0], pb[1] - 1, pb[2])
  return Math.round((db - da) / 86_400_000)
}

const zoneCache = new Map<string, string>()

export function airportZone(a: Airport): string {
  let zone = zoneCache.get(a.iata)
  if (!zone) {
    try {
      zone = tzLookup(a.lat, a.lon)
    } catch {
      zone = 'UTC'
    }
    zoneCache.set(a.iata, zone)
  }
  return zone
}

const dtfCache = new Map<string, Intl.DateTimeFormat>()

function formatter(zone: string): Intl.DateTimeFormat {
  let dtf = dtfCache.get(zone)
  if (!dtf) {
    dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    dtfCache.set(zone, dtf)
  }
  return dtf
}

/** Wall-clock date+time of a UTC instant in the given zone. */
export function utcToWall(zone: string, utcMs: number): { date: string; time: string } {
  const parts: Record<string, string> = {}
  for (const p of formatter(zone).formatToParts(utcMs)) parts[p.type] = p.value
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  }
}

/** UTC instant of a wall-clock date+time in the given zone. */
export function wallToUtc(date: string, time: string, zone: string): number {
  const [y, mo, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const asUtc = Date.UTC(y, mo - 1, d, hh || 0, mm || 0)
  // Guess the offset from the wall time read as UTC, then re-check once —
  // the second pass lands on the right side of any DST transition nearby.
  let ms = asUtc
  for (let i = 0; i < 2; i++) {
    const wall = utcToWall(zone, ms)
    const [wy, wmo, wd] = wall.date.split('-').map(Number)
    const [wh, wm] = wall.time.split(':').map(Number)
    ms += asUtc - Date.UTC(wy, wmo - 1, wd, wh, wm)
  }
  return ms
}

export interface Arrival {
  date: string // YYYY-MM-DD at the destination
  time: string // HH:MM at the destination
  dayOffset: number // calendar days later than the departure date (can be -1 westbound)
}

/** Landing date+time in the destination's timezone, or null if the flight
 *  is missing a departure time or duration. */
export function arrivalOf(f: ResolvedFlight): Arrival | null {
  if (!f.time || !f.minutes) return null
  const dep = wallToUtc(f.date, f.time, airportZone(f.fromAirport))
  const wall = utcToWall(airportZone(f.toAirport), dep + f.minutes * 60_000)
  return { ...wall, dayOffset: daysBetween(f.date, wall.date) }
}

/** Duration in minutes given a landing wall-clock time at the destination.
 *  A landing that reads earlier than the departure means the calendar rolled
 *  over mid-flight, so days are added until the instant is after takeoff. */
export function minutesFromLanding(
  date: string,
  depTime: string,
  landTime: string,
  fromAirport: Airport,
  toAirport: Airport,
): number | null {
  if (!date || !depTime || !landTime) return null
  const dep = wallToUtc(date, depTime, airportZone(fromAirport))
  let arr = wallToUtc(date, landTime, airportZone(toAirport))
  while (arr <= dep) arr += 86_400_000
  return Math.round((arr - dep) / 60_000)
}

import { geoDistance } from 'd3-geo'

export const EARTH_RADIUS_KM = 6371

export function distanceKm(a: [number, number], b: [number, number]): number {
  return geoDistance(a, b) * EARTH_RADIUS_KM
}

export function kmToMi(km: number): number {
  return km * 0.621371
}

export function fmtDistance(km: number, units: 'km' | 'mi'): string {
  const v = units === 'mi' ? kmToMi(km) : km
  return `${Math.round(v).toLocaleString('en-US')} ${units}`
}

export function fmtDuration(minutes: number): string {
  if (!minutes) return ''
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m}m`
  return m ? `${h}h ${m}m` : `${h}h`
}

/** "2026-07-15" → "Wed, Jul 15" (parsed as a plain calendar date, no TZ shifts). */
export function fmtDate(dateStr: string): string {
  const [y, mo, d] = dateStr.split('-').map(Number)
  if (!y || !mo || !d) return dateStr
  const date = new Date(y, mo - 1, d)
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

/** "13:05" → "1:05 PM" */
export function fmtTime(time: string): string {
  const [h, m] = time.split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return time
  const date = new Date(2000, 0, 1, h, m)
  return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

/** Whole days between two YYYY-MM-DD calendar dates (b - a). */
export function daysBetween(a: string, b: string): number {
  const pa = a.split('-').map(Number)
  const pb = b.split('-').map(Number)
  const da = Date.UTC(pa[0], pa[1] - 1, pa[2])
  const db = Date.UTC(pb[0], pb[1] - 1, pb[2])
  return Math.round((db - da) / 86_400_000)
}

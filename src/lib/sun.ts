/**
 * Approximate subsolar point (where the sun is directly overhead) for a given
 * moment. Low-precision solar position (well under 1°) — plenty for shading
 * a globe's day/night terminator.
 */
export function subsolarPoint(d: Date): [number, number] {
  const rad = Math.PI / 180
  const n = d.getTime() / 86400000 - 10957.5 // days since J2000.0
  const L = (((280.46 + 0.9856474 * n) % 360) + 360) % 360 // mean longitude
  const g = (357.528 + 0.9856003 * n) * rad // mean anomaly
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad // ecliptic longitude
  const eps = 23.439 * rad // obliquity
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda)) / rad // = subsolar latitude
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda)) / rad
  const eqt = ((L - ra + 540) % 360) - 180 // equation of time, degrees
  const utcH = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600
  const lon = ((-15 * (utcH - 12) + eqt + 540) % 360) - 180
  return [lon, dec]
}

/** The point opposite the sun — center of the night hemisphere. */
export function antisolarPoint(d: Date): [number, number] {
  const [lon, lat] = subsolarPoint(d)
  return [((lon + 180 + 540) % 360) - 180, -lat]
}

import { geoDistance } from 'd3-geo'

export const EARTH_RADIUS_KM = 6371

export function distanceKm(a: [number, number], b: [number, number]): number {
  return geoDistance(a, b) * EARTH_RADIUS_KM
}

export function kmToMi(km: number): number {
  return km * 0.621371
}

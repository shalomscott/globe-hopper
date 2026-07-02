export interface Airport {
  iata: string
  name: string
  city: string
  country: string
  lat: number
  lon: number
  rank: number
}

export interface Flight {
  id: string
  from: string // IATA
  to: string // IATA
  date: string // YYYY-MM-DD
  time: string // HH:MM local departure, may be ''
  minutes: number // duration, 0 = unknown
}

/** A flight whose airports resolved against the bundled database. */
export interface ResolvedFlight extends Flight {
  fromAirport: Airport
  toAirport: Airport
  distanceKm: number
}

export interface Trip {
  title: string
  flights: Flight[]
}

import { fmtDuration } from '../lib/format'
import { kmToMi } from '../lib/geo'
import type { ResolvedFlight } from '../types'

interface StatsBarProps {
  flights: ResolvedFlight[]
  units: 'km' | 'mi'
  onToggleUnits(): void
}

function compact(n: number): string {
  if (n >= 10000) return `${(n / 1000).toFixed(1)}K`
  return Math.round(n).toLocaleString('en-US')
}

export function StatsBar({ flights, units, onToggleUnits }: StatsBarProps) {
  const totalKm = flights.reduce((s, f) => s + f.distanceKm, 0)
  const totalMin = flights.reduce((s, f) => s + f.minutes, 0)
  const countries = new Set(flights.flatMap((f) => [f.fromAirport.country, f.toAirport.country]))
  const distance = units === 'mi' ? kmToMi(totalKm) : totalKm

  return (
    <div className="stats-bar" role="group" aria-label="Trip statistics">
      <div className="stat-tile">
        <span className="stat-label">Flights</span>
        <span className="stat-value">{flights.length}</span>
      </div>
      <button
        type="button"
        className="stat-tile stat-toggle"
        onClick={onToggleUnits}
        title="Switch between kilometers and miles"
      >
        <span className="stat-label">Distance ({units})</span>
        <span className="stat-value">{compact(distance)}</span>
      </button>
      {totalMin > 0 && (
        <div className="stat-tile">
          <span className="stat-label">In the air</span>
          <span className="stat-value">{fmtDuration(totalMin)}</span>
        </div>
      )}
      <div className="stat-tile">
        <span className="stat-label">Countries</span>
        <span className="stat-value">{countries.size}</span>
      </div>
    </div>
  )
}

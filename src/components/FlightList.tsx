import { Fragment } from 'react'
import { ArrowRight, MoonStar, Pencil, Trash2 } from 'lucide-react'
import { daysBetween, fmtDate, fmtDistance, fmtDuration, fmtTime } from '../lib/geo'
import type { ResolvedFlight } from '../types'

interface FlightListProps {
  flights: ResolvedFlight[]
  selectedId: string | null
  units: 'km' | 'mi'
  readOnly?: boolean
  onSelect(id: string | null): void
  onEdit(flight: ResolvedFlight): void
  onDelete(id: string): void
}

export function FlightList({
  flights,
  selectedId,
  units,
  readOnly = false,
  onSelect,
  onEdit,
  onDelete,
}: FlightListProps) {
  return (
    <ol className="flight-list">
      {flights.map((f, i) => {
        const next = flights[i + 1]
        const stayNights =
          next && next.from === f.to ? Math.max(0, daysBetween(f.date, next.date)) : null
        const selected = f.id === selectedId
        return (
          <Fragment key={f.id}>
            <li
              className={`flight-card${selected ? ' selected' : ''}`}
              onClick={() => onSelect(selected ? null : f.id)}
            >
              <span className="flight-num">{i + 1}</span>
              <div className="flight-main">
                <div className="flight-route">
                  <span className="route-code">{f.from}</span>
                  <span className="route-arrow" aria-hidden>
                    <ArrowRight size={14} strokeWidth={2.2} />
                  </span>
                  <span className="route-code">{f.to}</span>
                  <span className="route-cities">
                    {f.fromAirport.city} to {f.toAirport.city}
                  </span>
                </div>
                <div className="flight-meta">
                  <span>{fmtDate(f.date)}</span>
                  {f.time && <span>{fmtTime(f.time)}</span>}
                  {f.minutes > 0 && <span>{fmtDuration(f.minutes)}</span>}
                  <span>{fmtDistance(f.distanceKm, units)}</span>
                </div>
              </div>
              {!readOnly && (
              <div className="flight-actions">
                <button
                  type="button"
                  title="Edit flight"
                  aria-label={`Edit flight ${f.from} to ${f.to}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onEdit(f)
                  }}
                >
                  <Pencil size={13} />
                </button>
                <button
                  type="button"
                  title="Remove flight"
                  aria-label={`Remove flight ${f.from} to ${f.to}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onDelete(f.id)
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
              )}
            </li>
            {stayNights !== null && stayNights > 0 && (
              <li className="stay-chip" aria-label={`${stayNights} nights in ${f.toAirport.city}`}>
                <span className="stay-dots" aria-hidden />
                <MoonStar size={12} aria-hidden />
                {stayNights} {stayNights === 1 ? 'night' : 'nights'} in {f.toAirport.city}
                <span className="stay-dots" aria-hidden />
              </li>
            )}
          </Fragment>
        )
      })}
    </ol>
  )
}

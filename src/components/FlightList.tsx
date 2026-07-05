import { Fragment } from 'react'
import { MoonStar, Pencil, Plane, Trash2 } from 'lucide-react'
import { fmtDate, fmtDistance, fmtDuration, fmtTime } from '../lib/format'
import { arrivalOf, daysBetween } from '../lib/time'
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
        const arrival = arrivalOf(f)
        // Nights are counted from the day you actually land there — timezone
        // shifts and red-eyes included — not the day you took off.
        const stayNights =
          next && next.from === f.to
            ? Math.max(0, daysBetween(arrival?.date ?? f.date, next.date))
            : null
        const selected = f.id === selectedId
        return (
          <Fragment key={f.id}>
            <li
              className={`flight-card${selected ? ' selected' : ''}`}
              onClick={() => onSelect(selected ? null : f.id)}
            >
              <div className="ticket-row">
                <span className="ticket-route">
                  <span className="route-code">{f.from}</span>
                  <Plane size={14} className="route-plane" aria-hidden />
                  <span className="route-code">{f.to}</span>
                </span>
                <span className="ticket-date">{fmtDate(f.date)}</span>
              </div>
              <div className="ticket-row ticket-sub">
                <span className="ticket-cities">
                  {f.fromAirport.city} to {f.toAirport.city}
                </span>
                {f.time && (
                  <span className="ticket-time">
                    {fmtTime(f.time)}
                    {arrival && (
                      <>
                        {' – '}
                        {fmtTime(arrival.time)}
                        {arrival.dayOffset !== 0 && (
                          <sup className="day-offset">{arrival.dayOffset > 0 ? `+${arrival.dayOffset}` : arrival.dayOffset}</sup>
                        )}
                      </>
                    )}
                  </span>
                )}
              </div>
              <div className="ticket-perf" aria-hidden />
              <div className="ticket-row ticket-foot">
                <span className="ticket-stats">
                  {f.minutes > 0 && <span>{fmtDuration(f.minutes)}</span>}
                  <span>{fmtDistance(f.distanceKm, units)}</span>
                </span>
                <span className="ticket-end">
                  <span className="ticket-index">{String(i + 1).padStart(2, '0')}</span>
                  {!readOnly && (
                    <span className="flight-actions">
                      <button
                        type="button"
                        title="Edit flight"
                        aria-label={`Edit flight ${f.from} to ${f.to}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          onEdit(f)
                        }}
                      >
                        <Pencil size={14} />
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
                        <Trash2 size={14} />
                      </button>
                    </span>
                  )}
                </span>
              </div>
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

import { useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Pencil, Plane, Trash2, X } from 'lucide-react'
import { fmtDate, fmtDistance, fmtDuration, fmtTime } from '../lib/format'
import { arrivalOf } from '../lib/time'
import type { ResolvedFlight } from '../types'

interface FlightPeekProps {
  flights: ResolvedFlight[]
  selectedId: string
  units: 'km' | 'mi'
  onSelect(id: string | null): void
  onEdit?(flight: ResolvedFlight): void
  onDelete?(id: string): void
}

/**
 * Mobile-only floating card over the globe showing the selected flight.
 * Swipe it sideways (or use the chevrons) to step through the trip's legs —
 * the globe flies to each arc as the selection moves.
 */
export function FlightPeek({
  flights,
  selectedId,
  units,
  onSelect,
  onEdit,
  onDelete,
}: FlightPeekProps) {
  const index = flights.findIndex((f) => f.id === selectedId)
  const [dx, setDx] = useState(0)
  const drag = useRef<{ x: number } | null>(null)
  const flight = flights[index]
  if (!flight) return null

  const step = (dir: -1 | 1) => {
    const target = flights[index + dir]
    if (target) onSelect(target.id)
  }

  const down = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return
    drag.current = { x: e.clientX }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const move = (e: React.PointerEvent) => {
    if (drag.current) setDx(e.clientX - drag.current.x)
  }
  const up = () => {
    if (!drag.current) return
    const d = dx
    drag.current = null
    setDx(0)
    if (d < -48) step(1)
    else if (d > 48) step(-1)
  }

  const arrival = arrivalOf(flight)
  const stats = [
    flight.time
      ? arrival
        ? `${fmtTime(flight.time)} – ${fmtTime(arrival.time)}${arrival.dayOffset !== 0 ? ` ${arrival.dayOffset > 0 ? '+' : ''}${arrival.dayOffset}d` : ''}`
        : fmtTime(flight.time)
      : '',
    flight.minutes > 0 ? fmtDuration(flight.minutes) : '',
    fmtDistance(flight.distanceKm, units),
  ].filter(Boolean)

  return (
    <div
      className={`flight-peek${dx ? ' swiping' : ''}`}
      style={dx ? { transform: `translateX(calc(-50% + ${dx * 0.35}px))` } : undefined}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <div className="ticket-row">
        <span className="ticket-route">
          <span className="route-code">{flight.from}</span>
          <Plane size={14} className="route-plane" aria-hidden />
          <span className="route-code">{flight.to}</span>
        </span>
        <span className="peek-actions">
          {onEdit && (
            <button
              type="button"
              title="Edit flight"
              aria-label={`Edit flight ${flight.from} to ${flight.to}`}
              onClick={() => onEdit(flight)}
            >
              <Pencil size={14} />
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              title="Remove flight"
              aria-label={`Remove flight ${flight.from} to ${flight.to}`}
              onClick={() => onDelete(flight.id)}
            >
              <Trash2 size={14} />
            </button>
          )}
          <button
            type="button"
            title="Dismiss"
            aria-label="Dismiss flight details"
            onClick={() => onSelect(null)}
          >
            <X size={15} />
          </button>
        </span>
      </div>
      <div className="ticket-row ticket-sub">
        <span className="ticket-cities">
          {flight.fromAirport.city} to {flight.toAirport.city}
        </span>
        <span className="ticket-date">{fmtDate(flight.date)}</span>
      </div>
      <div className="ticket-row ticket-foot">
        <span className="ticket-stats">
          {stats.map((s) => (
            <span key={s}>{s}</span>
          ))}
        </span>
        <span className="peek-nav">
          <button
            type="button"
            aria-label="Previous flight"
            disabled={index === 0}
            onClick={() => step(-1)}
          >
            <ChevronLeft size={16} />
          </button>
          <span className="peek-count">
            {index + 1} / {flights.length}
          </span>
          <button
            type="button"
            aria-label="Next flight"
            disabled={index === flights.length - 1}
            onClick={() => step(1)}
          >
            <ChevronRight size={16} />
          </button>
        </span>
      </div>
    </div>
  )
}

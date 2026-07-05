import { useEffect, useState } from 'react'
import { ArrowLeftRight, Check, Plus } from 'lucide-react'
import { AirportInput } from './AirportInput'
import { getAirport } from '../lib/airports'
import { fmtDuration, fmtTime } from '../lib/format'
import { arrivalOf, minutesFromLanding } from '../lib/time'
import type { Flight, ResolvedFlight } from '../types'

interface FlightFormProps {
  flights: ResolvedFlight[]
  editing: Flight | null
  onSubmit(flight: Omit<Flight, 'id'>): void
  onCancelEdit(): void
}

function today(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function FlightForm({ flights, editing, onSubmit, onCancelEdit }: FlightFormProps) {
  const last = flights[flights.length - 1]
  const [from, setFrom] = useState(last?.to ?? '')
  const [to, setTo] = useState('')
  const [date, setDate] = useState(last?.date ?? today())
  const [time, setTime] = useState('')
  const [hours, setHours] = useState('')
  const [mins, setMins] = useState('')
  // The flight's length can be given either as a duration or as the landing
  // time on the destination's clock — both end up stored as minutes.
  const [lengthMode, setLengthMode] = useState<'duration' | 'lands'>('duration')
  const [lands, setLands] = useState('')
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    if (editing) {
      setFrom(editing.from)
      setTo(editing.to)
      setDate(editing.date)
      setTime(editing.time)
      setHours(editing.minutes ? String(Math.floor(editing.minutes / 60)) : '')
      setMins(editing.minutes % 60 ? String(editing.minutes % 60) : '')
      setLengthMode('duration')
      setLands('')
      setTouched(false)
    }
  }, [editing])

  const fromAirport = getAirport(from)
  const toAirport = getAirport(to)
  const durationMinutes =
    (parseInt(hours || '0', 10) || 0) * 60 + (parseInt(mins || '0', 10) || 0)
  const landingMinutes =
    fromAirport && toAirport && time && lands
      ? minutesFromLanding(date, time, lands, fromAirport, toAirport)
      : null

  const landsNeedsDeparture = lengthMode === 'lands' && Boolean(lands) && !time
  const valid = from && to && from !== to && date && !landsNeedsDeparture
  const sameAirport = Boolean(from && to && from === to)

  // Whichever way the length was given, preview the other side of it.
  const previewMinutes =
    lengthMode === 'lands' ? landingMinutes : durationMinutes > 0 ? durationMinutes : null
  const previewArrival =
    lengthMode === 'duration' && fromAirport && toAirport && time && previewMinutes
      ? arrivalOf({
          id: '',
          from,
          to,
          date,
          time,
          minutes: previewMinutes,
          fromAirport,
          toAirport,
          distanceKm: 0,
        })
      : null

  const switchMode = (mode: 'duration' | 'lands') => {
    if (mode === lengthMode) return
    // carry the value across so switching never loses what was entered
    if (mode === 'lands' && previewArrival) setLands(previewArrival.time)
    if (mode === 'duration' && landingMinutes != null) {
      setHours(String(Math.floor(landingMinutes / 60)))
      setMins(landingMinutes % 60 ? String(landingMinutes % 60) : '')
    }
    setLengthMode(mode)
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (!valid) return
    const minutes = lengthMode === 'lands' ? (landingMinutes ?? 0) : durationMinutes
    onSubmit({ from, to, date, time, minutes: Math.max(0, Math.min(minutes, 48 * 60)) })
    // chain the next leg: new origin = this destination
    setFrom(to)
    setTo('')
    setTime('')
    setHours('')
    setMins('')
    setLands('')
    setTouched(false)
  }

  const swap = () => {
    setFrom(to)
    setTo(from)
  }

  return (
    <form className="flight-form" onSubmit={submit}>
      <div className="form-route">
        <AirportInput label="From" value={from} onChange={setFrom} placeholder="TLV, Tel Aviv…" />
        <button type="button" className="swap-btn" onClick={swap} title="Swap airports" aria-label="Swap airports">
          <ArrowLeftRight size={14} />
        </button>
        <AirportInput label="To" value={to} onChange={setTo} placeholder="JFK, New York…" />
      </div>
      {sameAirport && <p className="form-error">Origin and destination are the same airport.</p>}
      {touched && !valid && !sameAirport && !landsNeedsDeparture && (
        <p className="form-error">Pick both airports and a date.</p>
      )}
      {landsNeedsDeparture && (
        <p className="form-error">A landing time needs a departure time to measure from.</p>
      )}
      <div className="form-when">
        <label className="field-label">
          Date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <label className="field-label">
          Departs
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
        {lengthMode === 'duration' ? (
          <label className="field-label duration-field">
            <span className="length-toggle" role="group" aria-label="How to enter the flight's length">
              <button type="button" className="length-mode active">
                Duration
              </button>
              <span aria-hidden>·</span>
              <button type="button" className="length-mode" onClick={() => switchMode('lands')}>
                Lands
              </button>
            </span>
            <span className="duration-inputs">
              <input
                type="number"
                min={0}
                max={30}
                placeholder="h"
                value={hours}
                onChange={(e) => setHours(e.target.value)}
                aria-label="Duration hours"
              />
              <input
                type="number"
                min={0}
                max={59}
                step={5}
                placeholder="m"
                value={mins}
                onChange={(e) => setMins(e.target.value)}
                aria-label="Duration minutes"
              />
            </span>
          </label>
        ) : (
          <label className="field-label">
            <span className="length-toggle" role="group" aria-label="How to enter the flight's length">
              <button type="button" className="length-mode" onClick={() => switchMode('duration')}>
                Duration
              </button>
              <span aria-hidden>·</span>
              <button type="button" className="length-mode active">
                Lands
              </button>
            </span>
            <input
              type="time"
              value={lands}
              onChange={(e) => setLands(e.target.value)}
              aria-label={`Landing time${toAirport ? ` in ${toAirport.city}` : ''}, local`}
            />
          </label>
        )}
      </div>
      {lengthMode === 'lands' && landingMinutes != null && (
        <p className="form-hint">
          {toAirport?.city ?? 'Destination'} time · {fmtDuration(landingMinutes)} in the air
        </p>
      )}
      {lengthMode === 'lands' && landingMinutes == null && !landsNeedsDeparture && (
        <p className="form-hint">Landing time on {toAirport ? `${toAirport.city}’s` : 'the destination’s'} clock</p>
      )}
      {previewArrival && (
        <p className="form-hint">
          Lands {fmtTime(previewArrival.time)}
          {previewArrival.dayOffset !== 0 &&
            ` ${previewArrival.dayOffset > 0 ? '+' : ''}${previewArrival.dayOffset}d`}{' '}
          · {toAirport?.city} time
        </p>
      )}
      <div className="form-actions">
        <button type="submit" className="btn btn-primary">
          {editing ? (
            <>
              <Check size={15} strokeWidth={2.6} /> Save changes
            </>
          ) : (
            <>
              <Plus size={15} strokeWidth={2.6} /> Add flight
            </>
          )}
        </button>
        {editing && (
          <button type="button" className="btn btn-ghost" onClick={onCancelEdit}>
            Cancel
          </button>
        )}
      </div>
    </form>
  )
}

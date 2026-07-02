import { useEffect, useState } from 'react'
import { ArrowLeftRight, Check, Plus } from 'lucide-react'
import { AirportInput } from './AirportInput'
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
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    if (editing) {
      setFrom(editing.from)
      setTo(editing.to)
      setDate(editing.date)
      setTime(editing.time)
      setHours(editing.minutes ? String(Math.floor(editing.minutes / 60)) : '')
      setMins(editing.minutes % 60 ? String(editing.minutes % 60) : '')
      setTouched(false)
    }
  }, [editing])

  const valid = from && to && from !== to && date
  const sameAirport = Boolean(from && to && from === to)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (!valid) return
    const minutes = (parseInt(hours || '0', 10) || 0) * 60 + (parseInt(mins || '0', 10) || 0)
    onSubmit({ from, to, date, time, minutes: Math.max(0, Math.min(minutes, 48 * 60)) })
    // chain the next leg: new origin = this destination
    setFrom(to)
    setTo('')
    setTime('')
    setHours('')
    setMins('')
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
      {touched && !valid && !sameAirport && (
        <p className="form-error">Pick both airports and a date.</p>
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
        <label className="field-label duration-field">
          Duration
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
      </div>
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

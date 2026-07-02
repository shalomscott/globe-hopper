import { useEffect, useRef, useState } from 'react'
import { countryName, getAirport, searchAirports } from '../lib/airports'
import type { Airport } from '../types'

interface AirportInputProps {
  label: string
  value: string // IATA code or ''
  onChange(iata: string): void
  placeholder?: string
}

function displayFor(iata: string): string {
  const a = getAirport(iata)
  return a ? `${a.iata} — ${a.city}` : ''
}

export function AirportInput({ label, value, onChange, placeholder }: AirportInputProps) {
  const [query, setQuery] = useState(() => displayFor(value))
  const [open, setOpen] = useState(false)
  const [results, setResults] = useState<Airport[]>([])
  const [highlight, setHighlight] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const lastValue = useRef(value)

  // Sync display when the value is changed from outside (swap, prefill, edit).
  useEffect(() => {
    if (value !== lastValue.current) {
      lastValue.current = value
      setQuery(displayFor(value))
      setOpen(false)
    }
  }, [value])

  const pick = (a: Airport) => {
    lastValue.current = a.iata
    onChange(a.iata)
    setQuery(`${a.iata} — ${a.city}`)
    setOpen(false)
  }

  const onInput = (text: string) => {
    setQuery(text)
    if (value) {
      lastValue.current = ''
      onChange('')
    }
    const found = searchAirports(text)
    setResults(found)
    setHighlight(0)
    setOpen(found.length > 0)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlight((h) => Math.min(h + 1, results.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlight((h) => Math.max(h - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (results[highlight]) pick(results[highlight])
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div className="airport-input">
      <label className="field-label">
        {label}
        <input
          ref={inputRef}
          type="text"
          value={query}
          placeholder={placeholder ?? 'City or airport code'}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => onInput(e.target.value)}
          onFocus={(e) => {
            e.target.select()
            if (results.length && !value) setOpen(true)
          }}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          aria-autocomplete="list"
          aria-expanded={open}
        />
      </label>
      {open && (
        <ul className="airport-dropdown" role="listbox">
          {results.map((a, i) => (
            <li
              key={a.iata}
              role="option"
              aria-selected={i === highlight}
              className={i === highlight ? 'highlighted' : ''}
              onMouseDown={(e) => {
                e.preventDefault()
                pick(a)
              }}
              onMouseEnter={() => setHighlight(i)}
            >
              <span className="iata-chip">{a.iata}</span>
              <span className="airport-city">{a.city}</span>
              <span className="airport-sub">
                {a.name} · {countryName(a.country)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

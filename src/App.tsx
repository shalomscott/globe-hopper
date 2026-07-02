import { useEffect, useMemo, useRef, useState } from 'react'
import { Globe, type GlobeHandle } from './components/Globe'
import { FlightForm } from './components/FlightForm'
import { FlightList } from './components/FlightList'
import { StatsBar } from './components/StatsBar'
import { getAirport } from './lib/airports'
import { distanceKm } from './lib/geo'
import { encodeTrip, EXAMPLE_TRIP, loadInitialTrip, newId, saveLocal, writeHash } from './lib/encoding'
import type { Flight, ResolvedFlight, Trip } from './types'

function resolve(flights: Flight[]): ResolvedFlight[] {
  const out: ResolvedFlight[] = []
  for (const f of flights) {
    const fromAirport = getAirport(f.from)
    const toAirport = getAirport(f.to)
    if (!fromAirport || !toAirport) continue
    out.push({
      ...f,
      fromAirport,
      toAirport,
      distanceKm: distanceKm([fromAirport.lon, fromAirport.lat], [toAirport.lon, toAirport.lat]),
    })
  }
  return out
}

function chronological(flights: Flight[]): Flight[] {
  return [...flights].sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))
}

const initial = loadInitialTrip()

export default function App() {
  const [trip, setTrip] = useState<Trip>(initial.trip)
  const [mode, setMode] = useState<'edit' | 'view'>(
    initial.view && initial.trip.flights.length ? 'view' : 'edit',
  )
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editing, setEditing] = useState<Flight | null>(null)
  const [units, setUnits] = useState<'km' | 'mi'>(() =>
    localStorage.getItem('globe-hopper-units') === 'mi' ? 'mi' : 'km',
  )
  const [toast, setToast] = useState('')
  const globeRef = useRef<GlobeHandle>(null)
  const toastTimer = useRef<number>(0)

  const flights = useMemo(() => resolve(trip.flights), [trip.flights])

  // In view mode the trip belongs to whoever shared it: keep the URL pristine
  // and leave this browser's own saved trip untouched.
  useEffect(() => {
    writeHash(trip, mode === 'view')
    if (mode === 'edit') saveLocal(trip)
  }, [trip, mode])

  useEffect(() => {
    localStorage.setItem('globe-hopper-units', units)
  }, [units])

  const showToast = (msg: string) => {
    setToast(msg)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 2600)
  }

  const addOrUpdate = (data: Omit<Flight, 'id'>) => {
    setTrip((t) => {
      const next = editing
        ? t.flights.map((f) => (f.id === editing.id ? { ...f, ...data } : f))
        : [...t.flights, { ...data, id: newId() }]
      return { ...t, flights: chronological(next) }
    })
    setEditing(null)
  }

  const deleteFlight = (id: string) => {
    setTrip((t) => ({ ...t, flights: t.flights.filter((f) => f.id !== id) }))
    if (selectedId === id) setSelectedId(null)
    if (editing?.id === id) setEditing(null)
  }

  const share = async () => {
    const url = `${window.location.origin}${window.location.pathname}${window.location.search}#${encodeTrip(trip, true)}`
    const title = trip.title || 'My trip'
    try {
      if (navigator.share && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
        await navigator.share({ title: `${title} · Globe Hopper`, url })
        return
      }
    } catch {
      /* user dismissed the share sheet — fall through to clipboard */
    }
    try {
      await navigator.clipboard.writeText(url)
      showToast('Link copied — send it to your crew ✈️')
    } catch {
      showToast('Copy this page’s URL to share your trip')
    }
  }

  const hasFlights = flights.length > 0
  const viewing = mode === 'view'

  const enterEdit = () => {
    setMode('edit')
    showToast('This trip is yours to edit now')
  }

  const enterView = () => {
    setEditing(null)
    setMode('view')
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <header className="sidebar-header">
          <div className="brand">
            <span className="brand-mark" aria-hidden>
              🌍
            </span>
            <span className="brand-name">Globe Hopper</span>
          </div>
          {viewing ? (
            <h1 className="trip-title-static">{trip.title || 'Trip itinerary'}</h1>
          ) : (
            <input
              className="trip-title"
              type="text"
              value={trip.title}
              placeholder="Name your trip…"
              maxLength={60}
              onChange={(e) => setTrip((t) => ({ ...t, title: e.target.value }))}
            />
          )}
        </header>

        {!viewing && (
          <FlightForm
            flights={flights}
            editing={editing}
            onSubmit={addOrUpdate}
            onCancelEdit={() => setEditing(null)}
          />
        )}

        {hasFlights ? (
          <>
            <div className="list-toolbar">
              <button type="button" className="btn btn-ghost" onClick={() => globeRef.current?.playTrip()}>
                ▶ Fly {viewing ? 'the' : 'my'} trip
              </button>
              <button type="button" className="btn btn-share" onClick={share}>
                Share trip
              </button>
              {viewing ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  onClick={enterEdit}
                  title="Edit this trip"
                  aria-label="Edit this trip"
                >
                  ✎
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  onClick={enterView}
                  title="Preview the clean read-only view"
                  aria-label="Preview the clean read-only view"
                >
                  👁
                </button>
              )}
            </div>
            <FlightList
              flights={flights}
              selectedId={selectedId}
              units={units}
              readOnly={viewing}
              onSelect={setSelectedId}
              onEdit={(f) => setEditing(f)}
              onDelete={deleteFlight}
            />
            <StatsBar
              flights={flights}
              units={units}
              onToggleUnits={() => setUnits((u) => (u === 'km' ? 'mi' : 'km'))}
            />
          </>
        ) : (
          <div className="empty-state">
            <p className="empty-title">Where to first?</p>
            <p className="empty-sub">
              Add your flights above and watch them arc across the globe. Everything lives in the
              URL — share the link and your trip travels with it.
            </p>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setTrip({ ...EXAMPLE_TRIP, flights: EXAMPLE_TRIP.flights.map((f) => ({ ...f })) })}
            >
              Load an example trip
            </button>
          </div>
        )}

        <footer className="sidebar-footer">
          {viewing
            ? 'Shared with Globe Hopper · drag the globe, scroll to zoom · tap ✎ to make this trip yours'
            : 'Fully client-side · your trip lives in the URL · drag the globe, scroll to zoom'}
        </footer>
      </aside>

      <main className="globe-wrap">
        <Globe ref={globeRef} flights={flights} selectedId={selectedId} onSelect={setSelectedId} />
        {trip.title && hasFlights && <div className="globe-title">{trip.title}</div>}
      </main>

      <div className={`toast${toast ? ' visible' : ''}`} role="status" aria-live="polite">
        {toast}
      </div>
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Earth, Eye, FilePlus2, List, Pencil, Play, PlaneTakeoff, Send } from 'lucide-react'
import { Globe, type GlobeHandle } from './components/Globe'
import { ConfirmDialog, type ConfirmRequest } from './components/ConfirmDialog'
import { FlightForm } from './components/FlightForm'
import { FlightList } from './components/FlightList'
import { FlightPeek } from './components/FlightPeek'
import { StatsBar } from './components/StatsBar'
import { getAirport } from './lib/airports'
import { fmtDistance } from './lib/format'
import { distanceKm } from './lib/geo'
import { encodeTrip, EXAMPLE_TRIP, loadInitialTrip, loadLocal, newId, saveLocal, writeHash } from './lib/encoding'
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

const isSmallScreen = () => window.matchMedia('(max-width: 800px)').matches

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
  // On small screens the app is binary: either the globe owns the screen or
  // the itinerary does. Trips with flights open on the globe.
  const [mobileView, setMobileView] = useState<'globe' | 'itinerary'>(() =>
    initial.trip.flights.length ? 'globe' : 'itinerary',
  )
  const [showHint, setShowHint] = useState(
    () => !localStorage.getItem('globe-hopper-hint-seen'),
  )
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null)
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

  const dismissHint = () => {
    if (!showHint) return
    setShowHint(false)
    localStorage.setItem('globe-hopper-hint-seen', '1')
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
  const totalKm = useMemo(() => flights.reduce((s, f) => s + f.distanceKm, 0), [flights])

  const hasContent = (t: Trip | null): t is Trip =>
    !!t && (t.flights.length > 0 || !!t.title.trim())

  const enterEdit = () => {
    const adopt = () => {
      setMode('edit')
      setMobileView('itinerary')
      showToast('This trip is yours now — edit away')
    }
    // Adopting a shared trip overwrites whatever this browser was planning.
    const saved = loadLocal()
    if (hasContent(saved) && encodeTrip(saved) !== encodeTrip(trip)) {
      setConfirm({
        title: 'Make this trip yours?',
        body: `Editing it will replace “${saved.title || 'your saved trip'}” on this device.`,
        confirmLabel: 'Replace mine',
        action: adopt,
      })
    } else {
      adopt()
    }
  }

  const startNewTrip = () => {
    const lost = viewing ? loadLocal() : trip
    const fresh = () => {
      setTrip({ title: '', flights: [] })
      setEditing(null)
      setSelectedId(null)
      setMode('edit')
      setMobileView('itinerary')
      showToast('Fresh start — where to first?')
    }
    if (hasContent(lost)) {
      setConfirm({
        title: 'Start a new trip?',
        body: `“${lost.title || 'Your current trip'}” will be cleared from this device. A shared link is the only thing that still remembers it.`,
        confirmLabel: 'Start fresh',
        action: fresh,
      })
    } else {
      fresh()
    }
  }

  const enterView = () => {
    setEditing(null)
    setMode('view')
  }

  const playTrip = () => {
    globeRef.current?.playTrip()
    setMobileView('globe') // give the globe the whole screen on mobile
    dismissHint()
  }

  // Picking a flight from the list on a phone means "show me it on the globe".
  const selectFromList = (id: string | null) => {
    setSelectedId(id)
    if (id && isSmallScreen()) setMobileView('globe')
  }

  const editFlight = (f: Flight) => {
    setEditing(f)
    setMobileView('itinerary')
  }

  return (
    <div className="app">
      <aside className={`sidebar${mobileView === 'itinerary' ? ' itinerary-open' : ''}`}>
        <button
          type="button"
          className="itin-close"
          onClick={() => setMobileView('globe')}
          aria-label="Show the globe"
        >
          <ChevronDown size={19} />
        </button>
        <header className="sidebar-header">
          <div className="brand">
            <span className="brand-mark" aria-hidden>
              <Earth size={19} strokeWidth={2.1} />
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
              <button type="button" className="btn btn-ghost" onClick={playTrip}>
                <Play size={14} strokeWidth={2.4} /> Fly {viewing ? 'the' : 'my'} trip
              </button>
              <button type="button" className="btn btn-share" onClick={share}>
                <Send size={14} strokeWidth={2.4} /> Share trip
              </button>
              {viewing ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  onClick={enterEdit}
                  title="Make this trip yours to edit"
                  aria-label="Make this trip yours to edit"
                >
                  <Pencil size={15} />
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  onClick={enterView}
                  title="See it the way your friends will"
                  aria-label="See it the way your friends will"
                >
                  <Eye size={16} />
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={startNewTrip}
                title="Start a new trip"
                aria-label="Start a new trip"
              >
                <FilePlus2 size={15} />
              </button>
            </div>
            <FlightList
              flights={flights}
              selectedId={selectedId}
              units={units}
              readOnly={viewing}
              onSelect={selectFromList}
              onEdit={editFlight}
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
            <PlaneTakeoff size={28} className="empty-icon" aria-hidden />
            <p className="empty-title">Where to first?</p>
            <p className="empty-sub">
              Add your first flight above and watch it arc across the globe.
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
            ? 'Someone mapped this trip for you — tap the pencil to edit it, or the plus to start your own.'
            : 'Your whole trip fits in the link — share it and it travels with you.'}
        </footer>
      </aside>

      <main className="globe-wrap" onPointerDownCapture={dismissHint}>
        <Globe ref={globeRef} flights={flights} selectedId={selectedId} onSelect={setSelectedId} />
        {trip.title && hasFlights && <div className="globe-title">{trip.title}</div>}
        {showHint && <div className="globe-hint">Drag to spin · pinch or scroll to zoom</div>}
        {selectedId && (
          <FlightPeek
            flights={flights}
            selectedId={selectedId}
            units={units}
            onSelect={setSelectedId}
            onEdit={viewing ? undefined : editFlight}
            onDelete={viewing ? undefined : deleteFlight}
          />
        )}
        <div className="trip-peek">
          <span className="trip-peek-info">
            <strong>{trip.title || (hasFlights ? 'Trip itinerary' : 'Globe Hopper')}</strong>
            <span>
              {hasFlights
                ? `${flights.length} flight${flights.length === 1 ? '' : 's'} · ${fmtDistance(totalKm, units)}`
                : 'The world awaits'}
            </span>
          </span>
          {hasFlights && (
            <button
              type="button"
              className="btn btn-ghost trip-peek-play"
              onClick={playTrip}
              title="Fly the trip"
              aria-label="Fly the trip"
            >
              <Play size={15} strokeWidth={2.4} />
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost trip-peek-btn"
            onClick={() => setMobileView('itinerary')}
          >
            <List size={14} strokeWidth={2.4} /> {hasFlights ? 'Itinerary' : 'Plan a trip'}
          </button>
        </div>
      </main>

      {confirm && <ConfirmDialog req={confirm} onClose={() => setConfirm(null)} />}

      <div className={`toast${toast ? ' visible' : ''}`} role="status" aria-live="polite">
        {toast}
      </div>
    </div>
  )
}

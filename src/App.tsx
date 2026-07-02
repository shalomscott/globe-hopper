import { useEffect, useMemo, useRef, useState } from 'react'
import { Earth, Eye, Moon, Pencil, Play, PlaneTakeoff, Send, Sun } from 'lucide-react'
import { Globe, type GlobeHandle } from './components/Globe'
import { FlightForm } from './components/FlightForm'
import { FlightList } from './components/FlightList'
import { StatsBar } from './components/StatsBar'
import { getAirport } from './lib/airports'
import { distanceKm, fmtDistance } from './lib/geo'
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
  // Globe theme: saved choice wins, otherwise follow the local time of day.
  const [globeTheme, setGlobeTheme] = useState<'day' | 'night'>(() => {
    const saved = localStorage.getItem('globe-hopper-theme')
    if (saved === 'day' || saved === 'night') return saved
    const hour = new Date().getHours()
    return hour >= 7 && hour < 19 ? 'day' : 'night'
  })
  const [toast, setToast] = useState('')
  // Mobile bottom sheet: shared trips open with the globe front and center.
  const [sheetOpen, setSheetOpen] = useState(
    () => !(initial.view && initial.trip.flights.length),
  )
  const globeRef = useRef<GlobeHandle>(null)
  const toastTimer = useRef<number>(0)
  const sheetRef = useRef<HTMLElement>(null)
  const grabRef = useRef<HTMLButtonElement>(null)
  const drag = useRef({ y: 0, t: 0, dy: 0, active: false, moved: false })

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
  const totalKm = useMemo(() => flights.reduce((s, f) => s + f.distanceKm, 0), [flights])

  const enterEdit = () => {
    setMode('edit')
    setSheetOpen(true)
    showToast('This trip is yours to edit now')
  }

  const enterView = () => {
    setEditing(null)
    setMode('view')
  }

  const playTrip = () => {
    globeRef.current?.playTrip()
    setSheetOpen(false) // give the globe the whole screen on mobile
  }

  // Bottom sheet drag (the grab handle only exists on small screens).
  const grabDown = (e: React.PointerEvent) => {
    drag.current = { y: e.clientY, t: performance.now(), dy: 0, active: true, moved: false }
    grabRef.current?.setPointerCapture(e.pointerId)
  }
  const grabMove = (e: React.PointerEvent) => {
    const d = drag.current
    const sheet = sheetRef.current
    if (!d.active || !sheet) return
    d.dy = e.clientY - d.y
    if (!d.moved && Math.abs(d.dy) < 7) return
    d.moved = true
    const closed = sheet.offsetHeight - (grabRef.current?.offsetHeight ?? 78)
    const base = sheetOpen ? 0 : closed
    const y = Math.min(closed, Math.max(0, base + d.dy))
    sheet.classList.add('dragging')
    sheet.style.transform = `translateY(${y}px)`
  }
  const grabUp = () => {
    const d = drag.current
    const sheet = sheetRef.current
    if (!d.active) return
    d.active = false
    if (sheet) {
      sheet.classList.remove('dragging')
      sheet.style.transform = ''
    }
    if (!d.moved) {
      setSheetOpen((o) => !o) // a tap toggles
      return
    }
    const v = d.dy / Math.max(1, performance.now() - d.t) // px per ms
    if (sheetOpen) setSheetOpen(!(d.dy > 70 || v > 0.45))
    else setSheetOpen(d.dy < -60 || v < -0.45)
  }

  return (
    <div className="app">
      <aside className={`sidebar${sheetOpen ? ' sheet-open' : ''}`} ref={sheetRef}>
        <button
          type="button"
          className="sheet-grab"
          ref={grabRef}
          aria-expanded={sheetOpen}
          aria-label={sheetOpen ? 'Collapse itinerary panel' : 'Expand itinerary panel'}
          onPointerDown={grabDown}
          onPointerMove={grabMove}
          onPointerUp={grabUp}
          onPointerCancel={grabUp}
        >
          <span className="grab-bar" aria-hidden />
          <span className="sheet-peek-info">
            <strong>{trip.title || (hasFlights ? 'Trip itinerary' : 'Globe Hopper')}</strong>
            <span>
              {hasFlights
                ? `${flights.length} flight${flights.length === 1 ? '' : 's'} · ${fmtDistance(totalKm, units)}`
                : 'Tap to plan your trip'}
            </span>
          </span>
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
                  title="Edit this trip"
                  aria-label="Edit this trip"
                >
                  <Pencil size={15} />
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  onClick={enterView}
                  title="Preview the clean read-only view"
                  aria-label="Preview the clean read-only view"
                >
                  <Eye size={16} />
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
            <PlaneTakeoff size={28} className="empty-icon" aria-hidden />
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
            ? 'Shared with Globe Hopper · drag the globe, scroll to zoom · tap the pencil to make this trip yours'
            : 'Fully client-side · your trip lives in the URL · drag the globe, scroll to zoom'}
        </footer>
      </aside>

      <main className="globe-wrap">
        <Globe
          ref={globeRef}
          flights={flights}
          selectedId={selectedId}
          theme={globeTheme}
          onSelect={setSelectedId}
        />
        {trip.title && hasFlights && <div className="globe-title">{trip.title}</div>}
        <button
          type="button"
          className="globe-theme-toggle"
          onClick={() =>
            setGlobeTheme((t) => {
              const next = t === 'day' ? 'night' : 'day'
              localStorage.setItem('globe-hopper-theme', next)
              return next
            })
          }
          title={globeTheme === 'day' ? 'Switch to night' : 'Switch to day'}
          aria-label={globeTheme === 'day' ? 'Switch the globe to night' : 'Switch the globe to day'}
        >
          {globeTheme === 'day' ? <Moon size={16} /> : <Sun size={16} />}
        </button>
      </main>

      <div className={`toast${toast ? ' visible' : ''}`} role="status" aria-live="polite">
        {toast}
      </div>
    </div>
  )
}

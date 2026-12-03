import { useEffect, useMemo, useRef, useState } from 'react'
import { MapContainer, TileLayer, GeoJSON, Polyline, Marker, Pane, ZoomControl, useMap, useMapEvents } from 'react-leaflet'
import L from 'leaflet'
import RoutePanel from './RoutePanel.jsx'
import RoomCard from './RoomCard.jsx'
import FloorOccupancy from './FloorOccupancy.jsx'
import { mapLocation } from './roomLinks'
import { OCCUPANCY_STYLES, useFloorOccupancy } from './useFloorOccupancy'

const API = import.meta.env.VITE_API_URL || 'http://localhost:3000'

const ACCENT = '#c8441b'
const ISU_ACCENT = '#ee3644'
const START = '#2f6f4f'

const LAYER_COLORS = {
  пол:                    { color: '#cfc8b8', fillColor: '#efebe2', fillOpacity: 1 },
  коридоры:               { color: '#e2dccd', fillColor: '#f9f7f2', fillOpacity: 1, weight: 0.5 },
  аудитории:              { color: '#9a9384', fillColor: '#ffffff', fillOpacity: 1 },
  лестница:               { color: '#9a9384', fillColor: '#e3ddcf', fillOpacity: 1 },
  стены_внутренние:       { color: '#55524b', fillColor: '#55524b', fillOpacity: 1 },
  стены_наружные:         { color: '#24231f', fillColor: '#24231f', fillOpacity: 1 },
  окна:                   { color: '#6f9bb3', fillColor: '#bcd6e3', fillOpacity: 1 },
  двери:                  { color: '#9a9384', fillColor: '#efebe2', fillOpacity: 1 },
  потолок:                { color: '#b9a77c', fillColor: '#ece3cb', fillOpacity: 0.4 },
  фундамент:              { color: '#8c8576', fillColor: '#d6d0c2', fillOpacity: 0.5 },
  водопровод:             { color: '#2f6f9f', fillColor: '#2f6f9f', fillOpacity: 0.8 },
  отопление_и_вентиляция: { color: '#b3402a', fillColor: '#b3402a', fillOpacity: 0.7 },
  трубы_отопления:        { color: '#8f2d1d', fillColor: '#8f2d1d', fillOpacity: 0.7 },
  кабель:                 { color: '#6a4c93', fillColor: '#6a4c93', fillOpacity: 0.7 },
}

const LAYER_ORDER = ['фундамент', 'пол', 'коридоры', 'потолок', 'аудитории', 'лестница', 'стены_внутренние', 'стены_наружные', 'окна', 'двери']
const PLAN_LAYERS = ['пол', 'коридоры', 'аудитории', 'лестница', 'стены_внутренние', 'стены_наружные', 'окна', 'двери']

function layerZ(layer) {
  const i = LAYER_ORDER.indexOf(layer)
  return 410 + (i >= 0 ? i : LAYER_ORDER.length) * 2
}

function styleFor(layer) {
  return { weight: 1, ...(LAYER_COLORS[layer] || { color: '#77736a', fillColor: '#77736a', fillOpacity: 0.6 }) }
}

function sortLayers(list) {
  return [...list].sort((a, b) => layerZ(a) - layerZ(b) || a.localeCompare(b))
}

function layerTitle(l) {
  const s = l.replace(/_/g, ' ')
  return s[0].toUpperCase() + s.slice(1)
}

function FitOnce({ geojson, skip }) {
  const map = useMap()
  const done = useRef(false)
  useEffect(() => {
    if (skip) done.current = true
    if (done.current || !geojson?.features?.length) return
    const b = L.geoJSON(geojson).getBounds()
    if (b.isValid()) { map.fitBounds(b, { padding: [20, 20] }); done.current = true }
  }, [geojson, map, skip])
  return null
}

function FitRoute({ route }) {
  const map = useMap()
  useEffect(() => {
    const pts = route?.legs?.flatMap(l => l.coordinates.map(([lng, lat]) => [lat, lng])) || []
    if (pts.length < 2) return
    const b = L.latLngBounds(pts)
    if (b.isValid()) map.fitBounds(b, { padding: [40, 40], maxZoom: 21 })
  }, [route, map])
  return null
}

function FlyTo({ target }) {
  const map = useMap()
  useEffect(() => {
    if (target) map.setView([target.lat, target.lng], Math.max(map.getZoom(), 20))
  }, [target, map])
  return null
}

function ZoomClass() {
  const map = useMapEvents({
    zoomend: () => map.getContainer().classList.toggle('labels-on', map.getZoom() >= 20),
  })
  useEffect(() => { map.getContainer().classList.toggle('labels-on', map.getZoom() >= 20) }, [map])
  return null
}

function pinIcon(color, letter) {
  return L.divIcon({
    className: '',
    html: `<div class="pin" style="--pin:${color}">${letter}</div>`,
    iconSize:   [24, 24],
    iconAnchor: [12, 12],
  })
}

function stairIcon(up, floor) {
  return L.divIcon({
    className: '',
    html: `<div class="stair-marker">${up ? '↑' : '↓'} ${floor} этаж</div>`,
    iconSize:   [70, 22],
    iconAnchor: [35, 11],
  })
}

const ICON_A = pinIcon(START, 'А')
const ICON_B = pinIcon(ACCENT, 'Б')
const ICON_B_ISU = pinIcon(ISU_ACCENT, 'Б')

function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

const roomId = (floor, number) => `room_${floor}_${number}`

async function fetchRooms() {
  const response = await fetch(`${API}/api/route/rooms`)
  if (!response.ok) throw new Error('Не удалось загрузить список аудиторий')
  return response.json()
}

export default function App() {
  const CENTER = [54.7244, 55.9406]
  const [{ basePath, room: initialRoom }] = useState(() => mapLocation(window.location.pathname))
  const isIsu = Boolean(basePath)
  const accent = isIsu ? ISU_ACCENT : ACCENT
  const [registry, setRegistry]   = useState([])
  const [rooms, setRooms]         = useState([])
  const [visible, setVisible]     = useState(PLAN_LAYERS)
  const [activeFloor, setActiveFloor] = useState(initialRoom?.floor ?? 1)
  const [cache, setCache]         = useState({})
  const [selected, setSelected]   = useState(initialRoom)
  const [flyTarget, setFlyTarget] = useState(null)
  const [query, setQuery]         = useState('')
  const [stops, setStops]         = useState(['', ''])
  const [routeResult, setRouteResult] = useState(null)
  const [tab, setTab]             = useState('plan')
  const pending = useRef(new Set())
  const occupancy = useFloorOccupancy(activeFloor, cache[`аудитории|${activeFloor}`]?.revision ?? 0)

  useEffect(() => {
    fetch(`${API}/api/layers`).then(r => r.json()).then(setRegistry).catch(console.error)
    fetchRooms().then(setRooms).catch(console.error)
  }, [])

  const counts = useMemo(() => {
    const m = {}
    for (const r of registry) if (r.floor === activeFloor) m[r.layer] = Number(r.features)
    return m
  }, [registry, activeFloor])

  const groups = useMemo(() => {
    const g = {}
    for (const r of registry) (g[r.layer_group] ||= new Set()).add(r.layer)
    return Object.entries(g).map(([group, set]) => [group, sortLayers(set)])
  }, [registry])

  const allFloors = useMemo(
    () => [...new Set(registry.map(r => r.floor).filter(f => f != null))].sort((a, b) => a - b),
    [registry]
  )

  const shownLayers = tab === 'route' ? PLAN_LAYERS : sortLayers(visible)
  const shownKey    = shownLayers.join(',')

  useEffect(() => {
    for (const layer of shownKey.split(',').filter(Boolean)) {
      const key = `${layer}|${activeFloor}`
      if (cache[key] || pending.current.has(key)) continue
      pending.current.add(key)
      fetch(`${API}/api/layers/${encodeURIComponent(layer)}?floor=${activeFloor}`)
        .then(r => r.json())
        .then(d => setCache(c => ({ ...c, [key]: d })))
        .catch(console.error)
        .finally(() => pending.current.delete(key))
    }
  }, [shownKey, activeFloor, cache])

  const found = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    return rooms.filter(r =>
      [r.room_number, r.display_name, r.room_type, r.department].some(v => v && String(v).toLowerCase().includes(q))
    ).slice(0, 8)
  }, [rooms, query])

  function toggleLayer(layer) {
    setVisible(v => v.includes(layer) ? v.filter(x => x !== layer) : [...v, layer])
  }

  function selectFromSearch(r) {
    setQuery('')
    setActiveFloor(r.floor)
    setFlyTarget({ lat: r.lat, lng: r.lng })
    setVisible(layers => layers.includes('аудитории') ? layers : [...layers, 'аудитории'])
    setSelected({ floor: r.floor, id: r.room_id, number: r.room_number })
  }

  const roomsLayer = selected && cache[`аудитории|${selected.floor}`]
  const selectedRoom = useMemo(() => {
    if (!selected) return null
    const feature = roomsLayer?.features?.find(({ properties }) => selected.id != null
      ? properties.room_id === selected.id
      : properties.number === selected.number)
    const props = feature?.properties ?? selected.props
    return props ? { floor: selected.floor, props } : null
  }, [selected, roomsLayer])

  function applyRoomEdit(room, properties) {
    const key = `аудитории|${room.floor}`
    const renumbered = room.props.number !== properties.number
    setCache(current => {
      const layer = current[key]
      return {
        ...current,
        [key]: {
          ...layer,
          revision: (layer.revision ?? 0) + Number(renumbered),
          features: layer.features.map(feature => feature.properties.room_id === properties.room_id
            ? { ...feature, properties }
            : feature),
        },
      }
    })
    setSelected({ floor: room.floor, id: properties.room_id })
    if (renumbered || room.props.name !== properties.name) setRouteResult(null)
    const previousNumberStillExists = cache[key].features.some(({ properties: feature }) =>
      feature.room_id !== properties.room_id && feature.number === room.props.number)
    if (renumbered && room.props.number && !previousNumberStillExists) {
      const previousStop = roomId(room.floor, room.props.number)
      const nextStop = properties.number ? roomId(room.floor, properties.number) : ''
      setStops(current => current.map(stop => stop === previousStop ? nextStop : stop))
    }
    fetchRooms().then(setRooms).catch(console.error)
  }

  function setRouteStop(which) {
    const id = roomId(selectedRoom.floor, selectedRoom.props.number)
    setStops(s => {
      const next = [...s]
      if (which === 'from') next[0] = id
      else next[next.length - 1] = id
      return next
    })
    setRouteResult(null)
    setTab('route')
  }

  function handleRoute(d) {
    setRouteResult(d)
    if (d?.stops?.[0]) setActiveFloor(d.stops[0].floor)
  }

  const routeLegs   = (routeResult?.legs || []).filter(l => l.floor === activeFloor)
  const routeFloors = routeResult?.floors || []
  const routeStops  = routeResult?.stops || []
  const stopRooms   = new Map(routeStops.map((s, i) => [`${s.floor}|${s.room_number}`, i]))
  const transitions = []
  const legs = routeResult?.legs || []
  for (let i = 0; i < legs.length; i++) {
    const cur = legs[i], next = legs[i + 1]
    if (!next || next.segment !== cur.segment || next.floor === cur.floor) continue
    const up = next.floor > cur.floor
    if (cur.floor === activeFloor) transitions.push({ at: cur.coordinates.at(-1), up, target: next.floor })
    if (next.floor === activeFloor) transitions.push({ at: next.coordinates[0], up: !up, target: cur.floor })
  }

  const selKey = selectedRoom?.floor === activeFloor
    ? selectedRoom.props.room_id ?? selectedRoom.props.number
    : null

  function planStyle(layer) {
    return feature => {
      const base = styleFor(layer)
      if (layer !== 'аудитории') return base
      const num = feature.properties?.number
      const state = num && occupancy.statuses ? occupancy.statuses.get(num) ?? 'unknown' : null
      const occupancyStyle = state && OCCUPANCY_STYLES[state]
      const roomStyle = occupancyStyle
        ? { ...base, color: occupancyStyle.color, fillColor: occupancyStyle.fillColor, fillOpacity: 0.76 }
        : base
      let highlight
      if (tab === 'route' && routeResult) {
        const idx = stopRooms.get(`${activeFloor}|${num}`)
        if (idx !== undefined) highlight = idx === 0 ? START : accent
      }
      if (tab === 'plan' && selKey != null && (feature.properties.room_id ?? num) === selKey) {
        highlight = accent
      }
      if (!highlight) return roomStyle
      if (occupancyStyle) return { ...roomStyle, color: highlight, weight: 3 }
      return { ...roomStyle, color: highlight, fillColor: highlight, fillOpacity: tab === 'route' ? 0.18 : 0.15, weight: 2 }
    }
  }

  const floorButtons = tab === 'route' && routeFloors.length ? allFloors.filter(f => routeFloors.includes(f)) : allFloors
  const firstPlan = cache[`пол|${activeFloor}`]
  const roomsOnFloor = rooms.filter(r => r.floor === activeFloor).length

  const navigation = (
    <div className={isIsu ? 'flex flex-[0_0_154px] flex-col bg-nav text-white isu-compact:flex-row isu-compact:items-center isu-compact:justify-between' : 'contents'}>
      <header className={isIsu ? 'mx-3.5 mt-[22px] mb-5 border-l-[3px] border-violet pl-2.5 isu-compact:mx-3 isu-compact:my-2' : undefined}>
        <a className="font-narrow text-[26px]/none font-bold tracking-[.01em] text-inherit no-underline" href={basePath ? `${basePath}/` : '/'}>Корпус 6</a>
        <div className={isIsu ? 'mt-1 text-[13px] text-[#bec9e5] isu-compact:hidden' : 'hint mt-1'}>УУНиТ · поэтажный план</div>
      </header>
      <nav className={isIsu ? 'flex flex-col border-t border-[#303a61] isu-compact:flex-row isu-compact:border-0' : 'flex gap-5 border-b border-line'} aria-label="Разделы карты">
        <button className="tab" aria-pressed={tab === 'plan'} onClick={() => setTab('plan')}>План</button>
        <button className="tab" aria-pressed={tab === 'route'} onClick={() => setTab('route')}>Маршрут</button>
      </nav>
    </div>
  )

  return (
    <div className={isIsu
      ? 'app-isu flex h-dvh isu-compact:grid isu-compact:grid-rows-[auto_minmax(0,1fr)_minmax(0,45dvh)]'
      : 'flex h-dvh compact:grid compact:grid-rows-[minmax(0,55dvh)_minmax(0,1fr)]'}>
      {isIsu && navigation}
      <aside className={`flex shrink-0 flex-col gap-[18px] overflow-y-auto border-r border-line bg-paper pt-5 ${isIsu
        ? 'w-[344px] px-4 pb-6 isu-compact:w-full isu-compact:border-r-0 isu-compact:border-b'
        : 'w-80 px-5 pb-7 compact:w-full compact:border-r-0 compact:border-b'}`}>
        {!isIsu && navigation}
        <section className="stack">
          <div className="label">Этаж</div>
          <div className={`flex w-max rounded-(--floor-radius) border border-(--floor-border) ${isIsu ? 'overflow-hidden' : ''}`}>
            {floorButtons.map(f => (
              <button key={f} className="floor" aria-pressed={f === activeFloor} onClick={() => setActiveFloor(f)}>{f}</button>
            ))}
          </div>
          {tab === 'route' && routeFloors.length > 0 && <div className="hint">Показаны этажи, через которые идёт маршрут</div>}
        </section>

        {tab === 'plan' && <>
          <section className="stack">
            <input className="input" placeholder="Номер, тип или кафедра" value={query} onChange={e => setQuery(e.target.value)} />
            {found.length > 0 && (
              <ul className="list-none divide-y divide-line border border-line bg-white">
                {found.map(r => (
                  <li key={r.node_id}>
                    <button className="flex w-full cursor-pointer items-baseline gap-2.5 border-0 bg-transparent px-2.5 py-[7px] text-left hover:bg-(--search-hover)" onClick={() => selectFromSearch(r)}>
                      <span className="min-w-[42px] font-bold">{r.room_number}</span>
                      <span className="hint flex-1 truncate">{r.room_type || r.department || '—'}</span>
                      <span className="label">{r.floor} эт.</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {query.trim() && !found.length && <div className="hint">Ничего не найдено</div>}
          </section>

          {selectedRoom
            ? <RoomCard room={selectedRoom} basePath={basePath} onClose={() => setSelected(null)}
                onRouteFrom={() => setRouteStop('from')} onRouteTo={() => setRouteStop('to')} onSave={applyRoomEdit} />
            : selected
              ? <p className="hint" role="status">{roomsLayer ? 'Аудитория не найдена.' : 'Загружаю карточку аудитории…'}</p>
              : <p className="hint">Нажмите на аудиторию на плане, чтобы увидеть информацию о ней. На этаже {roomsOnFloor} {plural(roomsOnFloor, 'аудитория', 'аудитории', 'аудиторий')} с номерами.</p>}

          <details className="group border-t border-line pt-3">
            <summary className="cursor-pointer text-[14px] text-muted hover:text-ink group-open:mb-2.5 group-open:text-ink">Слои карты</summary>
            {groups.map(([group, layers]) => (
              <div key={group} className="mb-3 flex flex-col gap-0.5">
                <div className="label mb-1">{group === 'architecture' ? 'Архитектура' : group === 'communications' ? 'Инженерные сети' : group}</div>
                {layers.map(l => (
                  <label key={l} className={`flex cursor-pointer items-center gap-2 py-0.5 text-[14px] ${counts[l] ? '' : 'text-[#aaa498]'}`}>
                    <input className="accent-ink" type="checkbox" checked={visible.includes(l)} onChange={() => toggleLayer(l)} />
                    <span className="swatch" style={{ background: styleFor(l).fillColor, borderColor: styleFor(l).color }} />
                    <span className="flex-1">{layerTitle(l)}</span>
                    <span className="label tabular-nums">{counts[l] || ''}</span>
                  </label>
                ))}
              </div>
            ))}
          </details>
        </>}

        <div className={tab === 'route' ? 'contents' : 'hidden'}>
          <RoutePanel rooms={rooms} stops={stops} setStops={setStops} result={routeResult}
            onRoute={handleRoute} onClear={() => setRouteResult(null)} onFloor={setActiveFloor} activeFloor={activeFloor} />
        </div>
      </aside>

      <main className="relative min-h-0 flex-1">
        {isIsu && <FloorOccupancy occupancy={occupancy} />}
        <MapContainer center={CENTER} zoom={19} maxZoom={24} className="map" zoomControl={false}>
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            maxNativeZoom={19}
            maxZoom={24}
            className="tiles"
          />
          <ZoomClass />
          <ZoomControl position="bottomright" />

          {shownLayers.map(layer => {
            const data = cache[`${layer}|${activeFloor}`]
            if (!data) return null
            const isRooms = layer === 'аудитории'
            return (
              <Pane key={layer} name={`layer-${layer}`} style={{ zIndex: layerZ(layer) }}>
                <GeoJSON
                  key={`${layer}-${activeFloor}-${tab}-${selKey}-${data.revision ?? 0}-${routeStops.map(s => s.node_id).join()}`}
                  data={data}
                  style={planStyle(layer)}
                  interactive={isRooms}
                  onEachFeature={(feat, l) => {
                    if (!isRooms) return
                    const props = feat.properties || {}
                    if (props.number) {
                      const label = document.createElement('span')
                      label.textContent = props.number
                      l.bindTooltip(label, { permanent: true, direction: 'center', className: 'room-label' })
                    }
                    if (tab === 'plan') l.on('click', () => setSelected({
                      floor: activeFloor, id: props.room_id, number: props.number, props,
                    }))
                  }}
                />
              </Pane>
            )
          })}
          <FitOnce geojson={firstPlan} skip={!!flyTarget} />
          <FlyTo target={flyTarget} />

          {tab === 'route' && routeResult && (
            <Pane name="route" style={{ zIndex: 650 }}>
              {routeLegs.map((leg, i) => (
                <Polyline key={`${leg.segment}-${i}-${leg.floor}`}
                  positions={leg.coordinates.map(([lng, lat]) => [lat, lng])}
                  pathOptions={{ color: accent, weight: 4, opacity: 1, lineCap: 'round', lineJoin: 'round' }} />
              ))}
              {transitions.map((t, i) => (
                <Marker key={`t${i}`} position={[t.at[1], t.at[0]]} icon={stairIcon(t.up, t.target)}
                  eventHandlers={{ click: () => setActiveFloor(t.target) }} />
              ))}
              {routeStops.map((stop, i) => stop.floor === activeFloor && (
                <Marker key={`${stop.node_id}-${i}`} position={[stop.lat, stop.lng]}
                  icon={i === 0 ? ICON_A : i === routeStops.length - 1 ? (isIsu ? ICON_B_ISU : ICON_B) : pinIcon('#55524b', String(i + 1))} />
              ))}
            </Pane>
          )}
          {tab === 'route' && <FitRoute route={routeResult} />}
        </MapContainer>
      </main>
    </div>
  )
}

import { useState } from 'react'

const API = import.meta.env.VITE_API_URL || 'http://localhost:3000'

function RoomSelect({ value, onChange, rooms }) {
  const byFloor = rooms.reduce((acc, r) => {
    const f = r.floor ?? '?'
    if (!acc[f]) acc[f] = []
    acc[f].push(r)
    return acc
  }, {})

  return (
    <select className="input" value={value} onChange={e => onChange(e.target.value)}>
      <option value="">Выберите аудиторию</option>
      {Object.keys(byFloor).sort((a, b) => Number(a) - Number(b)).map(floor => (
        <optgroup key={floor} label={`${floor} этаж`}>
          {byFloor[floor].map(r => (
            <option key={r.node_id} value={r.node_id}>
              {r.room_number}{r.room_type ? ' — ' + r.room_type : ''}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}

export default function RoutePanel({ rooms, stops, setStops, result, onRoute, onClear, onFloor, activeFloor }) {
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState(null)

  function update(next) {
    setStops(next)
    setError(null)
    onClear()
  }

  function setStop(i, val) {
    const next = [...stops]
    next[i] = val
    update(next)
  }

  function swap() { update([...stops].reverse()) }

  async function buildRoute() {
    const filled = stops.filter(Boolean)
    if (filled.length < 2) return
    setLoading(true); setError(null)
    try {
      const r = await fetch(`${API}/api/route?stops=${encodeURIComponent(filled.join(','))}`)
      const d = await r.json()
      if (d.error) { setError(d.error); onClear() }
      else onRoute(d)
    } catch {
      setError('Сервер не отвечает')
      onClear()
    } finally { setLoading(false) }
  }

  const canBuild = stops.filter(Boolean).length >= 2
  const mark = i => i === 0 ? 'А' : i === stops.length - 1 ? 'Б' : String(i)

  return (
    <div className="flex flex-col gap-3.5">
      <section className="stack">
        <div className="flex flex-col gap-1.5">
          {stops.map((s, i) => (
            <div key={i} className="flex items-center gap-2">
              <span className={`stop-mark${i === 0 ? ' from' : i === stops.length - 1 ? ' to' : ''}`}>{mark(i)}</span>
              <RoomSelect value={s} onChange={val => setStop(i, val)} rooms={rooms} />
              {stops.length > 2 && (
                <button className="icon-btn" onClick={() => update(stops.filter((_, idx) => idx !== i))} aria-label="Убрать">×</button>
              )}
            </div>
          ))}
        </div>
        <div className="flex justify-between pl-8">
          <button className="link-btn" onClick={() => update([...stops.slice(0, -1), '', stops.at(-1)])}>+ добавить точку</button>
          {stops.length === 2 && <button className="link-btn" onClick={swap}>⇅ поменять</button>}
        </div>
      </section>

      <div className="flex gap-2">
        <button className="btn btn-primary flex-1" disabled={!canBuild || loading} onClick={buildRoute}>
          {loading ? 'Строю маршрут…' : 'Построить маршрут'}
        </button>
        {(result || error || stops.some(Boolean)) && (
          <button className="btn" onClick={() => update(['', ''])}>Сброс</button>
        )}
      </div>

      {error && <p className="error">{error}</p>}

      {result && (
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline gap-2.5 border-t border-line pt-1">
            <span className="font-narrow text-[32px]/[1.1] font-bold">{result.total_distance_m} м</span>
            <span className="hint">примерно {result.total_time_label} пешком</span>
          </div>
          {result.segments.map((seg, si) => (
            <div key={si} className="flex flex-col gap-1.5">
              {result.segments.length > 1 && (
                <div className="label">Участок {si + 1} · {seg.distance_m} м</div>
              )}
              <ol className="list-none [counter-reset:step]">
                {seg.steps.map((s, i) => (
                  <li key={i} className={`step step-${s.type}${s.floor === activeFloor ? ' current' : ''}`}
                    onClick={() => onFloor?.(s.floor)} title="Показать этаж на карте">
                    <span className="step-label flex-1 text-[14px]">{s.label}</span>
                    <span className="step-floor label whitespace-nowrap">{s.floor} эт.</span>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}

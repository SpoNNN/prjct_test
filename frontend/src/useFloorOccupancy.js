import { useEffect, useState } from 'react'
import { todayInUfa } from './occupancyDate'

const API = import.meta.env.VITE_API_URL || 'http://localhost:3000'

export const OCCUPANCY_STYLES = {
  busy: { label: 'Занята весь интервал', fillColor: '#f36164', color: '#b82635' },
  partial: { label: 'Занята часть интервала', fillColor: '#f4c54b', color: '#9b6507' },
  free: { label: 'Свободна весь интервал', fillColor: '#64c98a', color: '#277a49' },
  unknown: { label: 'Нет данных', fillColor: '#c7ccd5', color: '#717b8b' },
}

export function useFloorOccupancy(floor, revision) {
  const [settings, setSettings] = useState(() => ({ enabled: false, date: todayInUfa(), from: 1, to: 6 }))
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const { enabled, date, from, to } = settings
  const key = `${floor}|${date}|${from}|${to}|${revision}|${attempt}`

  useEffect(() => {
    if (!enabled || !date) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const query = new URLSearchParams({ date, from, to })
        const response = await fetch(`${API}/api/room-occupancy/floor/${floor}?${query}`, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]),
        })
        const data = await response.json()
        if (!response.ok) {
          if (!controller.signal.aborted) setResult({ key, error: data.error || 'Расписание недоступно.' })
          return
        }
        if (!controller.signal.aborted) {
          setResult({
            key,
            statuses: new Map(data.rooms.map(room => [room.number, room.status])),
            failed: data.failed,
          })
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult({ key, error: error.name === 'TimeoutError' ? 'Расписание не ответило вовремя.' : 'Не удалось загрузить расписание.' })
        }
      }
    }, 250)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [enabled, date, from, to, floor, key])

  const current = enabled && date && result?.key === key ? result : null
  function update(patch) {
    setSettings(previous => ({ ...previous, ...patch }))
    setResult(null)
  }

  return {
    settings,
    update,
    loading: enabled && Boolean(date) && !current,
    statuses: current?.statuses,
    failed: current?.failed,
    error: current?.error,
    retry: () => setAttempt(previous => previous + 1),
  }
}

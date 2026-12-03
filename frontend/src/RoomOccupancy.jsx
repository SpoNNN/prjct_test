import { useId, useState } from 'react'
import PairRange from './PairRange.jsx'
import { todayInUfa } from './occupancyDate'

const API = import.meta.env.VITE_API_URL || 'http://localhost:3000'

export default function RoomOccupancy({ number }) {
  const panelId = useId()
  const [open, setOpen] = useState(false)
  const [date, setDate] = useState(todayInUfa)
  const [from, setFrom] = useState(1)
  const [to, setTo] = useState(6)
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  function change(setter, value) {
    setter(value)
    setResult(null)
    setError('')
  }

  async function check(event) {
    event.preventDefault()
    setLoading(true)
    setResult(null)
    setError('')
    try {
      const query = new URLSearchParams({ room: number, date, from, to })
      const response = await fetch(`${API}/api/room-occupancy?${query}`, {
        signal: AbortSignal.timeout(25000),
      })
      const data = await response.json()
      if (!response.ok) setError(data.error || 'Не удалось проверить занятость')
      else setResult(data.pairs)
    } catch {
      setError('Не удалось загрузить занятость. Попробуйте ещё раз.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <section className="stack border-t border-line px-3.5 pt-3 pb-3.5">
      <button type="button" className="btn" aria-expanded={open} aria-controls={panelId}
        onClick={() => setOpen(value => !value)}>
        Занятость аудитории
      </button>
      <div id={panelId} hidden={!open}>
        <form className="stack" onSubmit={check}>
          <fieldset className="grid min-w-0 grid-cols-[1fr_1fr] gap-2 border-0" disabled={loading}>
            <label className="label col-span-full">
              Дата
              <input className="input" type="date" required value={date}
                onChange={event => change(setDate, event.target.value)} />
            </label>
            <PairRange from={from} to={to} onFromChange={value => change(setFrom, value)}
              onToChange={value => change(setTo, value)} />
          </fieldset>
          <button className="btn btn-primary" disabled={loading || !date}>
            {loading ? 'Проверяю расписание…' : 'Проверить'}
          </button>
        </form>
        <div aria-live="polite">
          {error && <p className="error mt-2.5 text-[13px]">{error}</p>}
          {result && <ul className="mt-2.5 list-none text-[13px]">
            {result.map(({ pair, occupied }) => (
              <li key={pair} className="flex justify-between gap-2 border-t border-line py-1.5">
                <span>{pair}-я пара</span>
                <strong className={occupied ? 'text-accent' : 'text-positive'}>
                  {occupied ? 'Занята' : 'Свободна по расписанию'}
                </strong>
              </li>
            ))}
          </ul>}
        </div>
      </div>
    </section>
  )
}

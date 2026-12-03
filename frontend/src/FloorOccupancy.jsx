import { useId } from 'react'
import PairRange from './PairRange.jsx'
import { OCCUPANCY_STYLES } from './useFloorOccupancy'

export default function FloorOccupancy({ occupancy }) {
  const panelId = useId()
  const { settings, update, loading, statuses, failed, error, retry } = occupancy
  const { enabled, date, from, to } = settings

  return (
    <section className="absolute top-3 right-3 z-1000 grid max-h-[calc(100%-24px)] max-w-[calc(100%-24px)] justify-items-end gap-1.5" aria-label="Занятость на карте">
      <button type="button" className={`btn shadow-[0_2px_6px_rgb(5_15_54/.16)] ${enabled ? 'btn-primary' : ''}`} aria-expanded={enabled}
        aria-controls={panelId} onClick={() => update({ enabled: !enabled })}>Занятость аудиторий</button>
      <div className="w-[246px] max-w-full min-h-0 overflow-y-auto rounded-[5px] border border-line bg-white p-3 shadow-[0_4px_14px_rgb(5_15_54/.18)]" id={panelId} hidden={!enabled}>
        <div className="grid grid-cols-2 gap-2">
          <label className="label col-span-full">
            Дата
            <input className="input" type="date" value={date} onChange={event => update({ date: event.target.value })} />
          </label>
          <PairRange from={from} to={to} onFromChange={value => update({ from: value })}
            onToChange={value => update({ to: value })} />
        </div>
        <ul className="mt-2.5 grid list-none gap-[5px] border-t border-line pt-[9px] text-[13px]" aria-label="Обозначения">
          {Object.entries(OCCUPANCY_STYLES).map(([status, style]) => (
            <li key={status} className="flex items-center gap-[7px]">
              <span className="swatch rounded-[2px]" style={{ backgroundColor: style.fillColor, borderColor: style.color }} />
              {style.label}
            </li>
          ))}
        </ul>
        <div role="status" className="not-empty:mt-2">
          {!date && <p className="hint">Выберите дату.</p>}
          {loading && <p className="hint">Загружаю расписание этажа…</p>}
          {error && <p className="error">{error}</p>}
          {statuses && failed > 0 && <p className="hint">Часть расписания УУНиТ недоступна.</p>}
        </div>
        {(error || failed > 0) && <button className="link-btn" type="button" onClick={retry}>Повторить</button>}
      </div>
    </section>
  )
}

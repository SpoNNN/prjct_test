import RoomOccupancy from './RoomOccupancy.jsx'
import RoomEditDialog from './RoomEditDialog.jsx'
import { roomImageUrl, roomPath } from './roomLinks'

function parseInfo(info) {
  if (!info) return []
  return info.split(';').map(part => {
    const i = part.indexOf(':')
    if (i < 0) return [null, part.trim()]
    return [part.slice(0, i).trim(), part.slice(i + 1).trim()]
  }).filter(([, v]) => v)
}

function capitalize(s) {
  return s ? s[0].toUpperCase() + s.slice(1) : s
}

export default function RoomCard({ room, basePath, onClose, onRouteFrom, onRouteTo, onSave }) {
  const p = room.props
  const image = roomImageUrl(room.floor, p)
  const info = parseInfo(p.info)
  const title = info.find(([k]) => k === 'название')?.[1]
  const chair = info.find(([k]) => k === 'кафедра')?.[1]
  const rest  = info.filter(([k]) => k !== 'название' && k !== 'кафедра')
  const [kind, ...units] = (p.category || '').split(/[,;]/).map(s => s.trim()).filter(Boolean)
  const name = p.name === `${p.corp}-${p.number}` ? null : p.name

  const rows = [
    ['Этаж', room.floor],
    ['Площадь', p.square != null ? `${p.square} м²` : null],
    ['Мест', p.vmest],
    ['Компьютеров', p.pc],
    ['Проекторов', p.projector],
    ['Ответственный', p.responsible],
    ['Кафедра', chair ? capitalize(chair) +(p.department ? ` (${p.department})` : '') : p.department],
    ['Подразделение', units.join(', ')],
    ['Назначение', kind && capitalize(kind)],
    ['Название', title && name !== title ? name : null],
    ...rest.map(([k, v]) => [k ? capitalize(k) : 'Примечание', v]),
  ].filter(([, v]) => v != null && v !== '')

  return (
    <article className="rounded-(--room-radius) border border-line border-t-[3px] border-t-(--card-accent) bg-white">
      <header className="flex justify-between gap-2 px-3.5 pt-3.5 pb-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1.5">
            <div className="font-narrow text-[28px]/none font-bold wrap-anywhere">{p.number ? `Ауд. ${p.number}` : 'Помещение без номера'}</div>
            {p.room_id && <RoomEditDialog key={`${room.floor}|${p.room_id}`} room={room} onSave={onSave} />}
          </div>
          {(title || name || p.type) && <div className="mt-1.5 font-bold">{title || name || p.type}</div>}
          {(title || name) && p.type && p.type !== (title || name) && <div className="hint">{p.type}</div>}
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Закрыть">×</button>
      </header>

      <div className="grid gap-2 px-3.5 pb-3">
        {image
          ? <a href={image} target="_blank" rel="noreferrer" aria-label="Открыть фото аудитории в полном размере">
              <img className="room-image max-h-60" src={image} alt={p.number ? `Фото аудитории ${p.number}` : 'Фото помещения'} />
            </a>
          : <p className="room-photo-empty">Пока изображения нет</p>}
        {p.room_id && <a className="w-fit text-[13px] text-link underline-offset-3" href={basePath + roomPath(room.floor, p.room_id)}>Ссылка на аудиторию</a>}
      </div>

      {rows.length > 0 && (
        <dl className="divide-y divide-line border-t border-line">
          {rows.map(([k, v]) => (
            <div key={k} className="grid grid-cols-[100px_1fr] gap-2.5 px-3.5 py-[7px]">
              <dt className="hint">{k}</dt>
              <dd className="hyphens-auto text-[14px] wrap-break-word">{v}</dd>
            </div>
          ))}
        </dl>
      )}

      {p.number && (
        <>
          <div className="flex gap-2 border-t border-line px-3.5 pt-3 pb-3.5">
            <button className="btn flex-1 px-2" onClick={onRouteFrom}>Маршрут отсюда</button>
            <button className="btn btn-primary flex-1 px-2" onClick={onRouteTo}>Маршрут сюда</button>
          </div>
          <RoomOccupancy key={`${room.floor}|${p.number}`} number={p.number} />
        </>
      )}
    </article>
  )
}

import { useEffect, useId, useRef, useState } from 'react'
import { roomImageUrl, roomPath } from './roomLinks'

const API = import.meta.env.VITE_API_URL || 'http://localhost:3000'
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const FIELDS = [
  { key: 'number', label: 'Номер', maxLength: 80 },
  { key: 'name', label: 'Название', maxLength: 240 },
  { key: 'type', label: 'Тип помещения', maxLength: 240 },
  { key: 'department', label: 'Кафедра', maxLength: 240 },
  { key: 'vmest', label: 'Мест', step: 1 },
  { key: 'square', label: 'Площадь, м²', step: 'any' },
  { key: 'pc', label: 'Компьютеров', step: 1 },
  { key: 'projector', label: 'Проекторов', step: 1 },
  { key: 'category', label: 'Назначение и подразделение', maxLength: 500, wide: true },
  { key: 'responsible', label: 'Ответственный', maxLength: 240, wide: true },
  { key: 'info', label: 'Дополнительная информация', maxLength: 4000, wide: true, multiline: true },
]

function formValues(properties) {
  return Object.fromEntries(FIELDS.map(({ key }) => [key, String(properties[key] ?? '')]))
}

function readImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export default function RoomEditDialog({ room, onSave }) {
  const dialog = useRef(null)
  const trigger = useRef(null)
  const titleId = useId()
  const [values, setValues] = useState(() => formValues(room.props))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [imageChange, setImageChange] = useState(undefined)
  const preview = imageChange === undefined ? roomImageUrl(room.floor, room.props) : imageChange?.url
  const objectUrl = imageChange?.url

  useEffect(() => {
    if (objectUrl) return () => URL.revokeObjectURL(objectUrl)
  }, [objectUrl])

  function open() {
    setValues(formValues(room.props))
    setError('')
    dialog.current.showModal()
  }

  function chooseImage(event) {
    const file = event.target.files?.[0]
    if (!file) return
    event.target.value = ''
    if (!IMAGE_TYPES.includes(file.type) || !file.size || file.size > MAX_IMAGE_BYTES) {
      setError('Выберите изображение JPG, PNG или WebP размером до 5 МБ.')
      return
    }
    setError('')
    setImageChange({ file, url: URL.createObjectURL(file) })
  }

  async function save(event) {
    event.preventDefault()
    if (saving) return
    const original = formValues(room.props)
    const changes = Object.fromEntries(FIELDS
      .filter(({ key }) => values[key] !== original[key])
      .map(({ key, step }) => {
        const value = values[key].trim()
        return [key, value === '' ? null : step === undefined ? value : Number(value)]
      }))
    if (!Object.keys(changes).length && imageChange === undefined) {
      dialog.current.close()
      return
    }

    setSaving(true)
    setError('')
    try {
      if (imageChange === null) changes.image = null
      if (imageChange) {
        try {
          const bitmap = await createImageBitmap(imageChange.file)
          bitmap.close()
          changes.image = await readImage(imageChange.file)
        } catch {
          setError('Не удалось прочитать изображение. Выберите другой файл.')
          return
        }
      }
      const response = await fetch(`${API}/api${roomPath(room.floor, room.props.room_id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(changes),
        signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) {
        const data = await response.json()
        setError(data.error || 'Не удалось сохранить атрибуты.')
        return
      }
      onSave(room, await response.json())
      dialog.current.close()
    } catch {
      setError('Не удалось сохранить атрибуты. Проверьте соединение и попробуйте ещё раз.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <button ref={trigger} type="button" className="link-btn" onClick={open}>Редактировать</button>
      <dialog ref={dialog} className="room-edit-dialog" aria-labelledby={titleId}
        onCancel={event => { if (saving) event.preventDefault() }}
        onClose={() => {
          setImageChange(undefined)
          trigger.current?.focus()
        }}>
        <form className="grid gap-4 p-[18px]" onSubmit={save}>
          <header className="flex items-center justify-between gap-2">
            <h2 id={titleId} className="font-narrow text-[24px]/[1.1] font-bold wrap-anywhere">Атрибуты {room.props.number ? `ауд. ${room.props.number}` : 'помещения'}</h2>
            <button type="button" className="icon-btn" aria-label="Закрыть редактирование"
              disabled={saving} onClick={() => dialog.current.close()}>×</button>
          </header>
          <fieldset className="grid grid-cols-2 gap-x-3 gap-y-2.5 border-0 dialog-compact:grid-cols-1" disabled={saving}>
            <div className="col-span-full grid gap-2 border-b border-line pb-3">
              <label className="hint" htmlFor={`${titleId}-image`}>Изображение аудитории</label>
              {preview
                ? <img className="room-image max-h-45" src={preview} alt="Предпросмотр изображения аудитории" />
                : <p className="room-photo-empty">Пока изображения нет</p>}
              <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
                <input className="max-w-full text-[13px] file:cursor-pointer file:rounded-[4px] file:border file:border-line file:bg-hover file:px-2.5 file:py-[5px] file:text-ink"
                  id={`${titleId}-image`} type="file" accept={IMAGE_TYPES.join(',')} onChange={chooseImage} />
                {preview && <button type="button" className="link-btn" onClick={() => {
                  setImageChange(null)
                  setError('')
                }}>Убрать изображение</button>}
              </div>
              <p className="hint">JPG, PNG или WebP до 5 МБ</p>
            </div>
            {FIELDS.map(({ key, label, step, maxLength, wide, multiline }) => {
              const control = {
                className: 'input',
                value: values[key],
                onChange: event => setValues({ ...values, [key]: event.target.value }),
              }
              return (
                <label key={key} className={`hint grid gap-1 ${wide ? 'col-span-full' : ''}`}>
                  {label}
                  {multiline
                    ? <textarea {...control} className="input h-auto resize-y py-1.5 text-ink" maxLength={maxLength} rows={3} />
                    : <input {...control} type={step === undefined ? 'text' : 'number'} maxLength={maxLength}
                        min={step === undefined ? undefined : 0} step={step} />}
                </label>
              )
            })}
          </fieldset>
          {error && <p className="error" role="alert">{error}</p>}
          <footer className="flex items-center justify-end gap-2">
            <button type="button" className="btn" disabled={saving} onClick={() => dialog.current.close()}>Отмена</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Сохраняю…' : 'Сохранить'}</button>
          </footer>
        </form>
      </dialog>
    </>
  )
}

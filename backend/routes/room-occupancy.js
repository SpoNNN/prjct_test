const express = require('express')
const pool = require('../db')

const router = express.Router()
const SCHEDULE_API = 'https://dev.uust-time.ru/api/v/852972'
const BUILDING_ID = 6
const SEMESTER_ID = 241
const ACADEMIC_YEAR = 2026
const DAY_MS = 86_400_000
const WEEK_MS = 7 * DAY_MS
const SCHEDULE_TTL_MS = 5 * 60 * 1000
const MAX_SCHEDULE_REQUESTS = 6
const PAIR_TIMES = [
  '08:00-09:20', '09:35-10:55', '11:35-12:55',
  '13:10-14:30', '15:10-16:30', '16:45-18:05',
  '18:20-19:40', '19:55-21:15', '21:25-22:45',
]

function firstWeekMonday(year) {
  const september = new Date(Date.UTC(year, 8, 1))
  return september.getTime() - (september.getUTCDay() + 6) % 7 * DAY_MS
}

const firstMonday = firstWeekMonday(ACADEMIC_YEAR)
const nextFirstMonday = firstWeekMonday(ACADEMIC_YEAR + 1)

function normalizeRoom(number) {
  return number.normalize('NFKC').toLowerCase().replace(/\s+/g, '').replace(/^6[-–—]/, '')
}

async function fetchSchedule(path) {
  const response = await fetch(`${SCHEDULE_API}/${path}?site=schedule`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw new Error(`УУНиТ HTTP ${response.status}`)
  return response.json()
}

let directory
let directoryExpires = 0

async function getRoomDirectory() {
  if (!directory || Date.now() >= directoryExpires) {
    directoryExpires = Date.now() + 60 * 60 * 1000
    directory = fetchSchedule(`audiences/${BUILDING_ID}`).then(data => {
      const rooms = Object.values(data)
      if (!rooms.length || !rooms.every(room => typeof room?.room_title === 'string' && Number.isInteger(room.room_id))) {
        throw new Error('Некорректный справочник аудиторий УУНиТ')
      }
      return rooms
    }).catch(error => {
      directory = undefined
      throw error
    })
  }
  return directory
}

const schedules = new Map()
const waitingSchedules = []
let activeSchedules = 0

async function loadRoomSchedule(roomId) {
  if (activeSchedules >= MAX_SCHEDULE_REQUESTS) {
    await new Promise(resolve => waitingSchedules.push(resolve))
  } else {
    activeSchedules++
  }
  try {
    const schedule = await fetchSchedule(`schedule/2/${roomId}/semester/${SEMESTER_ID}`)
    if (!Array.isArray(schedule) || !schedule.every(lesson =>
      Array.isArray(lesson?.schedule_weeks) && Number.isInteger(lesson.schedule_weekday_id)
    )) {
      throw new Error('Некорректный формат расписания УУНиТ')
    }
    return schedule
  } finally {
    const next = waitingSchedules.shift()
    if (next) next()
    else activeSchedules--
  }
}

function getRoomSchedule(roomId) {
  const cached = schedules.get(roomId)
  if (cached && Date.now() < cached.expires) return cached.promise

  const entry = { expires: Infinity, promise: null }
  entry.promise = loadRoomSchedule(roomId).then(schedule => {
    entry.expires = Date.now() + SCHEDULE_TTL_MS
    return schedule
  }).catch(error => {
    schedules.delete(roomId)
    throw error
  })
  schedules.set(roomId, entry)
  return entry.promise
}

function resolveRoom(rooms, number) {
  const normalized = normalizeRoom(number)
  const matches = rooms.filter(room => normalizeRoom(room.room_title) === normalized)
  return matches.length === 1 ? matches[0].room_id : null
}

function occupiedPairs(schedule, week, weekday) {
  const occupied = new Set()
  for (const lesson of schedule) {
    if (lesson.schedule_weekday_id !== weekday || !lesson.schedule_weeks.some(value => Number(value) === week)) continue
    const number = Number(lesson.schedule_time_num)
    const pair = Number.isInteger(number) && number >= 1 && number <= PAIR_TIMES.length
      ? number
      : PAIR_TIMES.indexOf(lesson.schedule_time_title) + 1
    if (!pair) throw new Error('В расписании УУНиТ есть занятие без номера пары')
    occupied.add(pair)
  }
  return occupied
}

function parsePeriod({ date, from, to }) {
  if (typeof from !== 'string' || typeof to !== 'string' || !/^[1-6]$/.test(from) || !/^[1-6]$/.test(to) || +from > +to) {
    return { status: 400, error: 'Выберите диапазон от 1-й до 6-й пары.' }
  }
  const day = new Date(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : NaN)
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) {
    return { status: 400, error: 'Укажите корректную дату.' }
  }
  if (day.getTime() < firstMonday || day.getTime() >= nextFirstMonday) {
    return { status: 422, error: `Доступно расписание на ${ACADEMIC_YEAR}/${ACADEMIC_YEAR + 1} учебный год.` }
  }
  return {
    date,
    week: Math.floor((day.getTime() - firstMonday) / WEEK_MS) + 1,
    weekday: day.getUTCDay() || 7,
    pairs: Array.from({ length: Number(to) - Number(from) + 1 }, (_, index) => Number(from) + index),
  }
}

async function getPeriodOccupancy(roomId, period) {
  const schedule = await getRoomSchedule(roomId)
  const occupied = occupiedPairs(schedule, period.week, period.weekday)
  return period.pairs.map(pair => ({ pair, occupied: occupied.has(pair) }))
}

const unavailable = 'Не удалось определить занятость по расписанию УУНиТ. Попробуйте позже.'

router.get('/', async (req, res) => {
  const { room } = req.query
  if (typeof room !== 'string' || room.length > 80 || !normalizeRoom(room)) {
    return res.status(400).json({ error: 'Укажите номер аудитории.' })
  }
  const period = parsePeriod(req.query)
  if (period.error) return res.status(period.status).json({ error: period.error })

  try {
    const roomId = resolveRoom(await getRoomDirectory(), room)
    if (roomId == null) {
      return res.status(404).json({ error: 'Для этой аудитории не найдено расписание УУНиТ.' })
    }

    return res.json({ date: period.date, pairs: await getPeriodOccupancy(roomId, period) })
  } catch (error) {
    console.error('Не удалось загрузить расписание УУНиТ:', error.message)
    return res.status(502).json({ error: unavailable })
  }
})

router.get('/floor/:floor', async (req, res) => {
  const { floor } = req.params
  if (!/^[1-6]$/.test(floor)) return res.status(400).json({ error: 'Выберите этаж с 1-го по 6-й.' })
  const period = parsePeriod(req.query)
  if (period.error) return res.status(period.status).json({ error: period.error })
  const { rows } = await pool.query(
    'SELECT room_number FROM info_schema_2.v_rooms_search WHERE floor = $1',
    [floor],
  )

  try {
    const directory = await getRoomDirectory()
    const rooms = await Promise.all(rows.map(async ({ room_number: number }) => {
      const roomId = resolveRoom(directory, number)
      if (roomId == null) return { number, status: 'unknown' }
      try {
        const pairs = await getPeriodOccupancy(roomId, period)
        const busy = pairs.filter(pair => pair.occupied).length
        const status = busy === 0 ? 'free' : busy === pairs.length ? 'busy' : 'partial'
        return { number, status }
      } catch {
        return { number, status: 'unknown', failed: true }
      }
    }))
    const failed = rooms.filter(room => room.failed).length
    if (failed && !rooms.some(room => room.status !== 'unknown')) return res.status(502).json({ error: unavailable })
    res.json({
      date: period.date,
      failed,
      rooms: rooms.map(({ number, status }) => ({ number, status })),
    })
  } catch (error) {
    console.error('Не удалось загрузить занятость этажа:', error.message)
    res.status(502).json({ error: unavailable })
  }
})

module.exports = router

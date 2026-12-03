const express = require('express')
const pool = require('../db')
const { invalidateNav } = require('./navgrid')

const router = express.Router()
const integerMax = 2_147_483_647
const maxImageBytes = 5 * 1024 * 1024
const textLimits = { number: 80, name: 240, type: 240, department: 240, category: 500, responsible: 240, info: 4000 }
const integerFields = ['vmest', 'pc', 'projector']

function isValidValue(field, value) {
  if (Object.hasOwn(textLimits, field)) {
    if (value === null) return true
    return typeof value === 'string' && value.length <= textLimits[field]
      && !value.includes('\0') && (field !== 'number' || !/[,\r\n]/.test(value))
  }
  if (integerFields.includes(field)) return value === null || (Number.isInteger(value) && value >= 0 && value <= integerMax)
  return field === 'square' && (value === null || (Number.isFinite(value) && value >= 0 && value <= integerMax))
}

function validRoomAddress(floor, id) {
  return /^[1-6]$/.test(floor) && /^[1-9]\d{0,9}$/.test(id) && Number(id) <= integerMax
}

function decodeImage(value) {
  if (typeof value !== 'string' || value.length > Math.ceil(maxImageBytes / 3) * 4) return null
  const content = Buffer.from(value, 'base64')
  if (content.length > maxImageBytes || content.toString('base64') !== value) return null
  if (content.subarray(0, 3).toString('hex') === 'ffd8ff') return { content, type: 'image/jpeg' }
  if (content.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return { content, type: 'image/png' }
  if (content.toString('ascii', 0, 4) === 'RIFF' && content.toString('ascii', 8, 12) === 'WEBP') {
    return { content, type: 'image/webp' }
  }
  return null
}

router.get('/:floor/:id/image', async (req, res) => {
  const { floor, id } = req.params
  if (!validRoomAddress(floor, id)) return res.sendStatus(404)
  const { rows } = await pool.query(
    'SELECT content_type, content FROM info_schema_2.room_images WHERE floor = $1 AND room_id = $2',
    [floor, id],
  )
  if (!rows.length) return res.sendStatus(404)
  return res.type(rows[0].content_type).set({
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-cache',
  }).send(rows[0].content)
})

router.patch('/:floor/:id', express.json({ limit: '7mb' }), async (req, res, next) => {
  const { floor, id } = req.params
  if (!validRoomAddress(floor, id)) {
    return res.status(400).json({ error: 'Некорректный этаж или идентификатор аудитории.' })
  }

  const { image, ...attributes } = req.body ?? {}
  const fields = Object.entries(attributes)
  if ((image === undefined && !fields.length) || !fields.every(([field, value]) => isValidValue(field, value))) {
    return res.status(400).json({ error: 'Проверьте значения атрибутов аудитории.' })
  }
  const uploaded = image == null ? null : decodeImage(image)
  if (image != null && !uploaded) {
    return res.status(400).json({ error: 'Выберите изображение JPG, PNG или WebP размером до 5 МБ.' })
  }
  const changes = fields.map(([field, value]) => [field, typeof value === 'string' ? value.trim() || null : value])
  const table = `info_schema_2."6к${floor}э аудитории"`
  const newNumber = changes.find(([field]) => field === 'number')
  const client = await pool.connect()

  try {
    await client.query('BEGIN')
    if (newNumber) await client.query(`LOCK TABLE ${table} IN SHARE ROW EXCLUSIVE MODE`)

    const current = await client.query(
      `SELECT to_jsonb(room) - 'geom' AS properties FROM ${table} AS room WHERE room_id = $1 FOR UPDATE`, [id],
    )
    if (!current.rowCount) {
      await client.query('ROLLBACK')
      return res.status(404).json({ error: 'Аудитория не найдена.' })
    }
    const previous = current.rows[0].properties
    if (newNumber?.[1] && newNumber[1] !== previous.number) {
      const existing = await client.query(`SELECT 1 FROM ${table} WHERE number = $1 LIMIT 1`, [newNumber[1]])
      if (existing.rowCount) {
        await client.query('ROLLBACK')
        return res.status(409).json({ error: 'Аудитория с этим номером уже есть на этаже.' })
      }
    }

    let properties = previous
    if (changes.length) {
      const assignments = changes.map(([field], index) => `"${field}" = $${index + 2}`).join(', ')
      const { rows } = await client.query(
        `UPDATE ${table} AS room SET ${assignments} WHERE room_id = $1
         RETURNING to_jsonb(room) - 'geom' AS properties`,
        [id, ...changes.map(([, value]) => value)],
      )
      properties = rows[0].properties
    }

    if (uploaded) {
      await client.query(
        `INSERT INTO info_schema_2.room_images (floor, room_id, content_type, content) VALUES ($1, $2, $3, $4)
         ON CONFLICT (floor, room_id) DO UPDATE SET
           content_type = EXCLUDED.content_type, content = EXCLUDED.content, version = EXCLUDED.version`,
        [floor, id, uploaded.type, uploaded.content],
      )
    } else if (image === null) {
      await client.query('DELETE FROM info_schema_2.room_images WHERE floor = $1 AND room_id = $2', [floor, id])
    }
    const { rows: images } = await client.query(
      'SELECT version FROM info_schema_2.room_images WHERE floor = $1 AND room_id = $2', [floor, id],
    )
    await client.query('COMMIT')

    if (properties.number !== previous.number || properties.name !== previous.name) invalidateNav()
    res.json({ ...properties, image_version: images[0]?.version ?? null, floor: Number(floor), corp: 6 })
  } catch (error) {
    await client.query('ROLLBACK')
    next(error)
  } finally {
    client.release()
  }
})

module.exports = router

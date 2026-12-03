var express = require('express')
var router  = express.Router()
var pool    = require('../db')
var { getNav, findRoom, routePair } = require('./navgrid')

var WALK_SPEED = 1.4

function timeLabel(distM) {
  var sec = Math.round(distM / WALK_SPEED)
  var min = Math.floor(sec / 60)
  return min > 0 ? `${min} мин ${sec % 60} сек` : `${sec} сек`
}

router.get('/rooms', async function (req, res, next) {
  try {
    var r = await pool.query(
      'SELECT * FROM info_schema_2.v_rooms_search ORDER BY floor, room_number'
    )
    res.json(r.rows)
  } catch (err) { next(err) }
})

router.get('/', async function (req, res, next) {
  try {
    var stops = (req.query.stops || '').split(',').map(s => s.trim()).filter(Boolean)
    if (stops.length < 2) return res.status(400).json({ error: 'Нужно минимум 2 остановки' })

    var nav = await getNav()
    var rooms = []
    for (var id of stops) {
      var room = findRoom(nav, id)
      if (!room) return res.status(404).json({ error: 'Аудитория не найдена на плане: ' + id })
      rooms.push(room)
    }

    var segments = [], legs = [], totalDist = 0
    for (var i = 0; i < rooms.length - 1; i++) {
      var a = rooms[i], b = rooms[i + 1]
      if (a.nodeId === b.nodeId) return res.status(400).json({ error: 'Соседние остановки совпадают: ' + a.nodeId })
      var r = routePair(nav, a, b)
      if (!r) return res.status(404).json({ error: `Маршрут не найден: ${a.nodeId} → ${b.nodeId}` })
      segments.push({
        from: a.nodeId, to: b.nodeId,
        distance_m: r.distance_m, time_label: timeLabel(r.distance_m),
        steps: r.steps, entry: r.entry, exit: r.exit,
      })
      for (var leg of r.legs) legs.push(Object.assign({ segment: i }, leg))
      totalDist += r.distance_m
    }

    var stopInfo = rooms.map((room, i) => {
      var pt = i < segments.length ? segments[i].entry : segments[i - 1].exit
      return {
        node_id: room.nodeId, room_number: room.room.number, room_name: room.room.name,
        floor: room.floor, lng: pt[0], lat: pt[1],
      }
    })

    res.json({
      total_distance_m: totalDist,
      total_time_label: timeLabel(totalDist),
      stops: stopInfo,
      segments,
      legs,
      floors: [...new Set(legs.map(l => l.floor).concat(rooms.map(r => r.floor)))],
      geojson: {
        type: 'Feature',
        geometry: { type: 'MultiLineString', coordinates: legs.map(l => l.coordinates) },
      },
    })
  } catch (err) { next(err) }
})

module.exports = router

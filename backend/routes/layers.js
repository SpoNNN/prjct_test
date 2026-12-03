var express = require('express')
var router  = express.Router()
var pool    = require('../db')

router.get('/', async function (req, res, next) {
  try {
    var r = await pool.query(
      'SELECT layer, layer_group, floor, features FROM info_schema_2.v_layers_registry ORDER BY layer_group, layer, floor'
    )
    res.json(r.rows)
  } catch (err) { next(err) }
})

router.get('/:layer', async function (req, res, next) {
  try {
    var layer  = req.params.layer
    var floor  = req.query.floor
    var sql = layer === 'аудитории'
      ? `SELECT ST_AsGeoJSON(v.geom_4326) AS geom_4326,
                v.properties || jsonb_build_object('image_version', i.version) AS properties, v.corp, v.floor
         FROM info_schema_2.v_all_layers v
         LEFT JOIN info_schema_2.room_images i ON i.floor = v.floor AND i.room_id = (v.properties->>'room_id')::integer
         WHERE v.layer = $1`
      : 'SELECT ST_AsGeoJSON(v.geom_4326) AS geom_4326, v.properties, v.corp, v.floor FROM info_schema_2.v_all_layers v WHERE v.layer = $1'
    var params = [layer]
    if (floor !== undefined) { sql += ' AND v.floor = $2'; params.push(parseInt(floor, 10)) }
    var r = await pool.query(sql, params)
    res.json({
      type: 'FeatureCollection',
      features: r.rows.map(row => ({
        type: 'Feature',
        geometry: row.geom_4326 ? JSON.parse(row.geom_4326) : null,
        properties: Object.assign({}, row.properties, { corp: row.corp, floor: row.floor }),
      })),
    })
  } catch (err) { next(err) }
})

module.exports = router

var pool = require('../db')

var R          = 6378137
var CELL       = 0.4
var WALL_BUF   = 0.2
var DOOR_BUF   = 0.7
var STAIR_EPS  = 1.5
var STAIR_OVERLAP = 0.5

var FLOOR_COST_M      = 12
var FLOOR_DIST_M      = 7
var FOREIGN_ROOM_MULT = 4
var NO_DOOR_PENALTY_M = 25
var WALL_HUG_MULT     = 0.6
var OPEN_FLOOR_MULT   = 2.5
var CLEAR_MAX         = 4

var BLOCK = -1, CORRIDOR = 0, DOOR = 1, STAIR = 2, OPEN = 3, ROOM0 = 4

var SQRT2 = Math.SQRT2
var DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]

function polygonsOf(geom, out) {
  out = out || []
  if (!geom) return out
  if (geom.type === 'Polygon') out.push(geom.coordinates)
  else if (geom.type === 'MultiPolygon') for (var p of geom.coordinates) out.push(p)
  else if (geom.type === 'GeometryCollection') for (var g of geom.geometries) polygonsOf(g, out)
  return out
}

function bboxOf(geom, bb) {
  for (var poly of polygonsOf(geom)) for (var ring of poly) for (var [x, y] of ring) {
    if (x < bb[0]) bb[0] = x
    if (y < bb[1]) bb[1] = y
    if (x > bb[2]) bb[2] = x
    if (y > bb[3]) bb[3] = y
  }
  return bb
}

function toLngLat(x, y) {
  return [x / R * 180 / Math.PI, Math.atan(Math.sinh(y / R)) * 180 / Math.PI]
}

function Grid(bb) {
  this.x0 = bb[0] - 2
  this.y1 = bb[3] + 2
  this.W  = Math.ceil((bb[2] - bb[0] + 4) / CELL)
  this.H  = Math.ceil((bb[3] - bb[1] + 4) / CELL)
  this.N  = this.W * this.H
  var lat = Math.atan(Math.sinh((bb[1] + bb[3]) / 2 / R))
  this.k  = Math.cos(lat)
}

Grid.prototype.cx = function (c) { return this.x0 + ((c % this.W) + 0.5) * CELL }
Grid.prototype.cy = function (c) { return this.y1 - (Math.floor(c / this.W) + 0.5) * CELL }

Grid.prototype.cellAt = function (x, y) {
  var i = Math.floor((x - this.x0) / CELL), j = Math.floor((this.y1 - y) / CELL)
  if (i < 0 || j < 0 || i >= this.W || j >= this.H) return -1
  return j * this.W + i
}

Grid.prototype.rasterize = function (geom, cb) {
  for (var poly of polygonsOf(geom)) {
    var edges = [], ymin = Infinity, ymax = -Infinity
    for (var ring of poly) {
      for (var n = 0; n < ring.length - 1; n++) {
        var a = ring[n], b = ring[n + 1]
        if (a[1] === b[1]) continue
        edges.push([a[0], a[1], b[0], b[1]])
        ymin = Math.min(ymin, a[1], b[1]); ymax = Math.max(ymax, a[1], b[1])
      }
    }
    if (!edges.length) continue
    var j0 = Math.max(0, Math.floor((this.y1 - ymax) / CELL))
    var j1 = Math.min(this.H - 1, Math.ceil((this.y1 - ymin) / CELL))
    for (var j = j0; j <= j1; j++) {
      var yc = this.y1 - (j + 0.5) * CELL
      var xs = []
      for (var e of edges) {
        if ((e[1] <= yc && e[3] > yc) || (e[3] <= yc && e[1] > yc)) {
          xs.push(e[0] + (yc - e[1]) * (e[2] - e[0]) / (e[3] - e[1]))
        }
      }
      xs.sort((p, q) => p - q)
      for (var t = 0; t + 1 < xs.length; t += 2) {
        var i0 = Math.max(0, Math.ceil((xs[t] - this.x0) / CELL - 0.5))
        var i1 = Math.min(this.W - 1, Math.floor((xs[t + 1] - this.x0) / CELL - 0.5))
        for (var i = i0; i <= i1; i++) cb(j * this.W + i)
      }
    }
  }
}

async function loadData() {
  var q = (sql, p) => pool.query(sql, p).then(r => r.rows)
  var V = 'info_schema_2.v_all_layers'
  var [domain, corridors, walls, doors, rooms, stairs] = await Promise.all([
    q(`SELECT floor, ST_AsGeoJSON(ST_Union(ST_MakeValid(geom))) AS g FROM ${V}
       WHERE layer IN ('пол', 'аудитории', 'лестница', 'коридоры') GROUP BY floor`),
    q(`SELECT floor, ST_AsGeoJSON(ST_Union(ST_MakeValid(geom))) AS g FROM ${V}
       WHERE layer = 'коридоры' GROUP BY floor`),
    q(`SELECT floor, ST_AsGeoJSON(ST_Buffer(ST_Union(ST_MakeValid(geom)), $1)) AS g FROM ${V}
       WHERE layer IN ('стены_внутренние', 'стены_наружные') GROUP BY floor`, [WALL_BUF]),
    q(`SELECT floor, ST_AsGeoJSON(ST_Buffer(ST_MakeValid(geom), $1)) AS g FROM ${V}
       WHERE layer = 'двери'`, [DOOR_BUF]),
    q(`SELECT floor, NULLIF(properties->>'number', '') AS number, NULLIF(properties->>'name', '') AS name,
         ST_AsGeoJSON(ST_MakeValid(geom)) AS g FROM ${V}
       WHERE layer = 'аудитории' ORDER BY ST_Area(geom) DESC`),
    q(`WITH s AS (
         SELECT floor, geom, ST_ClusterDBSCAN(geom, eps := $1, minpoints := 1) OVER (PARTITION BY floor) AS cid
         FROM ${V} WHERE layer = 'лестница'
       ), c AS (
         SELECT floor, floor || '_' || cid AS id, ST_Union(ST_MakeValid(geom)) AS g FROM s GROUP BY floor, cid
       )
       SELECT a.floor, a.id, ST_AsGeoJSON(a.g) AS g, ST_X(ST_Centroid(a.g)) AS cx, ST_Y(ST_Centroid(a.g)) AS cy,
         ST_Area(a.g) AS area,
         (SELECT array_agg(b.id) FROM c b
           WHERE b.floor > a.floor AND b.floor <= a.floor + 2 AND ST_DWithin(a.g, b.g, $2)) AS above
       FROM c a`, [STAIR_EPS, STAIR_OVERLAP]),
  ])
  var parse = rows => rows.map(r => Object.assign({}, r, { g: r.g ? JSON.parse(r.g) : null }))
  return { domain: parse(domain), corridors: parse(corridors), walls: parse(walls), doors: parse(doors), rooms: parse(rooms), stairs: parse(stairs) }
}

function groupStairwells(stairs) {
  var parent = {}
  var find = x => parent[x] === x ? x : (parent[x] = find(parent[x]))
  for (var s of stairs) parent[s.id] = s.id
  for (var s of stairs) for (var b of s.above || []) parent[find(s.id)] = find(b)
  var wells = {}
  for (var s of stairs) (wells[find(s.id)] = wells[find(s.id)] || []).push(s)
  return Object.values(wells).filter(list => new Set(list.map(s => s.floor)).size >= 2)
}

function computeClearance(grid, cls) {
  var clear = new Uint8Array(grid.N).fill(CLEAR_MAX)
  var queue = new Int32Array(grid.N), qh = 0, qt = 0
  for (var c = 0; c < grid.N; c++) if (cls[c] === BLOCK) { clear[c] = 0; queue[qt++] = c }
  while (qh < qt) {
    var cur = queue[qh++], d = clear[cur] + 1
    if (d >= CLEAR_MAX) continue
    var i = cur % grid.W, j = (cur - i) / grid.W
    for (var [dx, dy] of DIRS) {
      var ni = i + dx, nj = j + dy
      if (ni < 0 || nj < 0 || ni >= grid.W || nj >= grid.H) continue
      var n = nj * grid.W + ni
      if (clear[n] > d) { clear[n] = d; queue[qt++] = n }
    }
  }
  return clear
}

function computeComponents(grid, cls) {
  var comp = new Int32Array(grid.N).fill(-1), sizes = []
  var stack = []
  for (var s = 0; s < grid.N; s++) {
    if (cls[s] === BLOCK || comp[s] !== -1) continue
    var id = sizes.length, size = 0
    comp[s] = id; stack.push(s)
    while (stack.length) {
      var cur = stack.pop(); size++
      var i = cur % grid.W, j = (cur - i) / grid.W
      for (var [dx, dy] of DIRS) {
        var ni = i + dx, nj = j + dy
        if (ni < 0 || nj < 0 || ni >= grid.W || nj >= grid.H) continue
        var n = nj * grid.W + ni
        if (cls[n] !== BLOCK && comp[n] === -1) { comp[n] = id; stack.push(n) }
      }
    }
    sizes.push(size)
  }
  return { comp, sizes }
}

async function buildNav() {
  var data = await loadData()

  var floorsSet = new Set(data.domain.filter(r => r.floor != null && r.g).map(r => r.floor))
  var floorNums = [...floorsSet].sort((a, b) => a - b)
  var bb = [Infinity, Infinity, -Infinity, -Infinity]
  for (var r of data.domain) if (floorsSet.has(r.floor)) bboxOf(r.g, bb)
  var grid = new Grid(bb)

  var floors = floorNums.map(f => ({
    floor: f,
    cls:   new Int16Array(grid.N).fill(BLOCK),
    rooms: [],
    roomByNumber: {},
  }))
  var fiOf = {}
  floorNums.forEach((f, i) => { fiOf[f] = i })
  var byFloor = (rows, fn) => { for (var r of rows) if (fiOf[r.floor] !== undefined && r.g) fn(floors[fiOf[r.floor]], r) }

  var inDomain = floors.map(() => new Uint8Array(grid.N))
  byFloor(data.domain, (F, r) => {
    var dom = inDomain[fiOf[F.floor]]
    grid.rasterize(r.g, c => { F.cls[c] = OPEN; dom[c] = 1 })
  })
  var hasCorridors = new Set(data.corridors.filter(r => r.g).map(r => r.floor))
  for (var F of floors) if (!hasCorridors.has(F.floor)) for (var c = 0; c < grid.N; c++) if (F.cls[c] === OPEN) F.cls[c] = CORRIDOR
  byFloor(data.corridors, (F, r) => grid.rasterize(r.g, c => { F.cls[c] = CORRIDOR }))

  byFloor(data.rooms, (F, r) => {
    var idx
    if (r.number && F.roomByNumber[r.number] !== undefined) idx = F.roomByNumber[r.number]
    else {
      idx = F.rooms.length
      F.rooms.push({ number: r.number, name: r.name, floor: F.floor, cells: 0, sx: 0, sy: 0 })
      if (r.number) F.roomByNumber[r.number] = idx
    }
    grid.rasterize(r.g, c => { F.cls[c] = ROOM0 + idx })
  })

  var shafts = groupStairwells(data.stairs.filter(r => fiOf[r.floor] !== undefined && r.g))
  var shaftStairs = shafts.flat()
  byFloor(shaftStairs, (F, r) => grid.rasterize(r.g, c => { F.cls[c] = STAIR }))

  var isWall = floors.map(() => new Uint8Array(grid.N))
  byFloor(data.walls, (F, r) => {
    var w = isWall[fiOf[F.floor]]
    grid.rasterize(r.g, c => { F.cls[c] = BLOCK; w[c] = 1 })
  })

  byFloor(data.doors, (F, r) => {
    var fi = fiOf[F.floor], dom = inDomain[fi], w = isWall[fi]
    grid.rasterize(r.g, c => { if (dom[c] || w[c]) F.cls[c] = DOOR })
  })

  for (var F of floors) {
    F.clear = computeClearance(grid, F.cls)
    var cc  = computeComponents(grid, F.cls)
    F.comp = cc.comp; F.compSizes = cc.sizes
    for (var c = 0; c < grid.N; c++) {
      var k = F.cls[c] - ROOM0
      if (k >= 0) { var rm = F.rooms[k]; rm.cells++; rm.sx += grid.cx(c); rm.sy += grid.cy(c) }
    }
    for (var rm of F.rooms) if (rm.cells) { rm.cx = rm.sx / rm.cells; rm.cy = rm.sy / rm.cells }
  }

  byFloor(shaftStairs, (F, r) => {
    var cells = []
    grid.rasterize(r.g, c => cells.push(c))
    var center = grid.cellAt(r.cx, r.cy)
    if (center >= 0) cells.push(center)
    var best = -1, bestScore = Infinity
    var consider = c => {
      if (c < 0 || F.cls[c] === BLOCK) return
      var dx = grid.cx(c) - r.cx, dy = grid.cy(c) - r.cy
      var score = Math.hypot(dx, dy) - F.compSizes[F.comp[c]] * 1e-3
      if (score < bestScore) { bestScore = score; best = c }
    }
    cells.forEach(consider)
    if (best < 0 && center >= 0) {
      var rad = Math.ceil(4 / CELL), ci = center % grid.W, cj = (center - ci) / grid.W
      for (var dj = -rad; dj <= rad; dj++) for (var di = -rad; di <= rad; di++) {
        var ni = ci + di, nj = cj + dj
        if (ni >= 0 && nj >= 0 && ni < grid.W && nj < grid.H) consider(nj * grid.W + ni)
      }
    }
    if (best >= 0) r.anchor = { fi: fiOf[F.floor], floor: F.floor, cell: best }
  })

  var vertical = new Map()
  var addV = (a, b, cost) => {
    if (!vertical.has(a)) vertical.set(a, [])
    vertical.get(a).push([b, cost])
  }
  var stairwells = []
  for (var shaft of shafts) {
    var perFloor = {}
    for (var r of shaft) if (r.anchor && (!perFloor[r.floor] || r.area > perFloor[r.floor].area)) perFloor[r.floor] = r
    var list = Object.values(perFloor).map(r => r.anchor).sort((a, b) => a.floor - b.floor)
    if (list.length < 2) continue
    stairwells.push({ floors: list.map(a => a.floor) })
    for (var t = 0; t + 1 < list.length; t++) {
      var A = list[t], B = list[t + 1]
      var cost = (B.floor - A.floor) * FLOOR_COST_M
      addV(A.fi * grid.N + A.cell, B.fi * grid.N + B.cell, cost)
      addV(B.fi * grid.N + B.cell, A.fi * grid.N + A.cell, cost)
    }
  }

  return { grid, floors, fiOf, vertical, stairwells }
}

function Heap() { this.k = []; this.v = [] }
Heap.prototype.push = function (key, val) {
  var k = this.k, v = this.v, i = k.length
  k.push(key); v.push(val)
  while (i > 0) {
    var p = (i - 1) >> 1
    if (k[p] <= key) break
    k[i] = k[p]; v[i] = v[p]; i = p
  }
  k[i] = key; v[i] = val
}
Heap.prototype.pop = function () {
  var k = this.k, v = this.v, top = v[0]
  var lk = k.pop(), lv = v.pop(), n = k.length
  if (n) {
    var i = 0
    while (true) {
      var l = 2 * i + 1, r = l + 1, m = i, mk = lk
      if (l < n && k[l] < mk) { m = l; mk = k[l] }
      if (r < n && k[r] < mk) { m = r; mk = k[r] }
      if (m === i) break
      k[i] = k[m]; v[i] = v[m]; i = m
    }
    k[i] = lk; v[i] = lv
  }
  return top
}
Object.defineProperty(Heap.prototype, 'size', { get() { return this.k.length } })

function findRoom(nav, nodeId) {
  var m = /^room_(-?\d+)_(.+)$/.exec(nodeId || '')
  if (!m) return null
  var fi = nav.fiOf[Number(m[1])]
  if (fi === undefined) return null
  var F = nav.floors[fi], idx = F.roomByNumber[m[2]]
  if (idx === undefined || !F.rooms[idx].cells) return null
  return { nodeId, fi, floor: F.floor, cls: ROOM0 + idx, room: F.rooms[idx] }
}

function search(nav, src, dst) {
  var { grid, floors, vertical } = nav
  var N = grid.N, W = grid.W, total = floors.length * N
  var step = CELL * grid.k
  var g = new Float32Array(total).fill(Infinity)
  var prev = new Int32Array(total).fill(-1)
  var closed = new Uint8Array(total)
  var heap = new Heap()

  var dstR = Math.sqrt(dst.room.cells) * CELL / 2
  var h = s => {
    var fi = (s / N) | 0, c = s - fi * N
    var d = Math.hypot(grid.cx(c) - dst.room.cx, grid.cy(c) - dst.room.cy) * grid.k - dstR * grid.k
    return Math.max(0, d) + Math.abs(fi - dst.fi) * FLOOR_COST_M
  }

  var Fs = floors[src.fi]
  for (var c = 0; c < N; c++) {
    if (Fs.cls[c] === src.cls) {
      var s0 = src.fi * N + c
      g[s0] = 0
      heap.push(h(s0), s0)
    }
  }

  var cellCost = (cls, clear) => {
    if (cls >= ROOM0) return (cls === src.cls || cls === dst.cls) ? 1 : FOREIGN_ROOM_MULT
    return (cls === OPEN ? OPEN_FLOOR_MULT : 1) + WALL_HUG_MULT * Math.max(0, 3 - clear) / 3
  }
  var transPenalty = (a, b) => {
    if (a === b || a === DOOR || b === DOOR) return 0
    if (a >= ROOM0 || b >= ROOM0) return NO_DOOR_PENALTY_M
    return 0
  }

  var found = -1
  while (heap.size) {
    var s = heap.pop()
    if (closed[s]) continue
    closed[s] = 1
    var fi = (s / N) | 0, cur = s - fi * N, F = floors[fi], ccls = F.cls[cur]
    if (fi === dst.fi && ccls === dst.cls) { found = s; break }

    var i = cur % W, j = (cur - i) / W
    for (var d = 0; d < 8; d++) {
      var dx = DIRS[d][0], dy = DIRS[d][1]
      var ni = i + dx, nj = j + dy
      if (ni < 0 || nj < 0 || ni >= W || nj >= grid.H) continue
      var n = nj * W + ni, ncls = F.cls[n]
      if (ncls === BLOCK) continue
      if (dx && dy && (F.cls[j * W + ni] === BLOCK || F.cls[nj * W + i] === BLOCK)) continue
      var ns = fi * N + n
      if (closed[ns]) continue
      var ng = g[s] + (dx && dy ? SQRT2 : 1) * step * cellCost(ncls, F.clear[n]) + transPenalty(ccls, ncls)
      if (ng < g[ns]) { g[ns] = ng; prev[ns] = s; heap.push(ng + h(ns), ns) }
    }

    var vs = vertical.get(s)
    if (vs) for (var [vs2, vc] of vs) {
      if (closed[vs2]) continue
      var vg = g[s] + vc
      if (vg < g[vs2]) { g[vs2] = vg; prev[vs2] = s; heap.push(vg + h(vs2), vs2) }
    }
  }
  if (found < 0) return null

  var states = []
  for (var p = found; p !== -1; p = prev[p]) states.push(p)
  return states.reverse()
}

function lineOfSight(nav, F, a, b) {
  var { grid } = nav
  var W = grid.W
  var ai = a % W, aj = (a - ai) / W, bi = b % W, bj = (b - bi) / W
  var ca = F.cls[a], cb = F.cls[b]
  var minClear = Math.min(2, F.clear[a], F.clear[b])
  var n = Math.ceil(Math.max(Math.abs(bi - ai), Math.abs(bj - aj)) * 3)
  for (var t = 1; t < n; t++) {
    var i = Math.round(ai + (bi - ai) * t / n), j = Math.round(aj + (bj - aj) * t / n)
    var c = j * W + i, cls = F.cls[c]
    if (cls === BLOCK) return false
    if (cls >= ROOM0 && cls !== ca && cls !== cb) return false
    if (cls === OPEN && ca !== OPEN && cb !== OPEN) return false
    if ((ca >= ROOM0 || cb >= ROOM0) && cls !== ca && cls !== cb && cls !== DOOR) return false
    if (F.clear[c] < minClear) return false
  }
  return true
}

function smooth(nav, F, cells) {
  if (cells.length <= 2) return cells
  var out = [cells[0]], i = 0
  while (i < cells.length - 1) {
    var k = i + 1
    while (k + 1 < cells.length && lineOfSight(nav, F, cells[i], cells[k + 1])) k++
    out.push(cells[k])
    i = k
  }
  return out
}

function routePair(nav, src, dst) {
  var states = search(nav, src, dst)
  if (!states) return null
  var { grid, floors } = nav
  var N = grid.N

  var legs = []
  for (var s of states) {
    var fi = (s / N) | 0, c = s - fi * N
    var last = legs[legs.length - 1]
    if (!last || last.fi !== fi) legs.push(last = { fi, floor: floors[fi].floor, cells: [] })
    last.cells.push(c)
  }

  var first = legs[0], lastLeg = legs[legs.length - 1]
  var Ffirst = floors[first.fi], Flast = floors[lastLeg.fi]
  while (first.cells.length > 1 && Ffirst.cls[first.cells[0]] === src.cls) first.cells.shift()
  while (lastLeg.cells.length > 1 && Flast.cls[lastLeg.cells[lastLeg.cells.length - 1]] === dst.cls) lastLeg.cells.pop()

  var walkM = 0
  for (var leg of legs) {
    var F = floors[leg.fi]
    var pts = smooth(nav, F, leg.cells)
    leg.length_m = 0
    for (var t = 1; t < pts.length; t++) {
      leg.length_m += Math.hypot(grid.cx(pts[t]) - grid.cx(pts[t - 1]), grid.cy(pts[t]) - grid.cy(pts[t - 1])) * grid.k
    }
    walkM += leg.length_m
    leg.coordinates = pts.map(c => toLngLat(grid.cx(c), grid.cy(c)))
  }

  var floorsClimbed = 0
  for (var t = 1; t < legs.length; t++) floorsClimbed += Math.abs(legs[t].floor - legs[t - 1].floor)
  var distance = walkM + floorsClimbed * FLOOR_DIST_M

  var roomLabel = x => 'ауд. ' + x.room.number
  var steps = [{ type: 'start', label: 'Выйдите из ' + roomLabel(src), floor: src.floor }]
  var t = 0
  while (t < legs.length) {
    var leg = legs[t]
    if (leg.length_m >= 1) {
      steps.push({
        type: 'walk', floor: leg.floor, distance_m: Math.round(leg.length_m),
        label: (t === legs.length - 1 && t > 0 ? 'Пройдите по коридору к ' + roomLabel(dst) : 'Идите по коридору') +
          ' · ' + Math.round(leg.length_m) + ' м',
      })
    }
    var u = t + 1
    while (u < legs.length - 1 && legs[u].length_m < 1) u++
    if (u < legs.length) {
      var up = legs[u].floor > leg.floor
      steps.push({
        type: 'stair', direction: up ? 'up' : 'down', floor: legs[u].floor, from_floor: leg.floor,
        label: (up ? 'Поднимитесь' : 'Спуститесь') + ' по лестнице на ' + legs[u].floor + ' этаж',
      })
    }
    t = u
  }
  steps.push({ type: 'end', label: 'Войдите в ' + roomLabel(dst), floor: dst.floor })

  var a = first.coordinates[0], b = lastLeg.coordinates[lastLeg.coordinates.length - 1]
  return {
    distance_m: Math.round(distance),
    steps,
    entry: a, exit: b,
    legs: legs.filter(l => l.coordinates.length > 1).map(l => ({ floor: l.floor, coordinates: l.coordinates, length_m: Math.round(l.length_m) })),
  }
}

var navPromise = null
function getNav() {
  if (!navPromise) {
    var t0 = Date.now()
    const building = buildNav().then(nav => {
      console.log(`navgrid: ${nav.grid.W}×${nav.grid.H} ячеек × ${nav.floors.length} этажей, ` +
        `лестничные клетки ${JSON.stringify(nav.stairwells.map(s => s.floors))}, ${Date.now() - t0} мс`)
      return nav
    }).catch(err => {
      if (navPromise === building) navPromise = null
      throw err
    })
    navPromise = building
  }
  return navPromise
}

function invalidateNav() {
  navPromise = null
}

module.exports = { getNav, findRoom, routePair, invalidateNav }

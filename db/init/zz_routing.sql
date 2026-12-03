DROP MATERIALIZED VIEW IF EXISTS info_schema_2.mv_routing_edges CASCADE;
DROP MATERIALIZED VIEW IF EXISTS info_schema_2.mv_routing_nodes CASCADE;

CREATE OR REPLACE VIEW info_schema_2.v_rooms_search AS
WITH room_dedup AS (
  SELECT
    properties->>'number'           AS room_number,
    properties->>'name'             AS room_name,
    properties->>'department'       AS department,
    properties->>'type'             AS room_type,
    (properties->>'vmest')::integer AS capacity,
    (properties->>'room_id')::integer AS room_id,
    floor, geom_4326,
    ROW_NUMBER() OVER (
      PARTITION BY floor, properties->>'number'
      ORDER BY ST_Area(geom) DESC, (properties->>'room_id')::integer
    ) AS rn
  FROM info_schema_2.v_all_layers
  WHERE layer = 'аудитории'
    AND properties->>'number' IS NOT NULL AND properties->>'number' != ''
)
SELECT
  'room_' || floor || '_' || room_number AS node_id, room_number,
  COALESCE(NULLIF(room_name, ''), 'ауд. ' || room_number) AS display_name,
  department, room_type, capacity, floor,
  ST_Y(ST_PointOnSurface(geom_4326)) AS lat, ST_X(ST_PointOnSurface(geom_4326)) AS lng,
  room_id
FROM room_dedup
WHERE rn = 1
ORDER BY floor, room_number;

GRANT SELECT ON info_schema_2.v_rooms_search TO gis;

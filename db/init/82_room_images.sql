CREATE TABLE IF NOT EXISTS info_schema_2.room_images (
  floor integer NOT NULL CHECK (floor BETWEEN 1 AND 6),
  room_id integer NOT NULL CHECK (room_id > 0),
  version uuid NOT NULL DEFAULT gen_random_uuid(),
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 5242880),
  PRIMARY KEY (floor, room_id)
);

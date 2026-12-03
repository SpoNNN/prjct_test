DO $$
DECLARE
  floor_number integer;
BEGIN
  FOR floor_number IN 1..6 LOOP
    EXECUTE format(
      'ALTER TABLE info_schema_2.%I ADD COLUMN IF NOT EXISTS room_id integer GENERATED ALWAYS AS IDENTITY UNIQUE',
      format('6к%sэ аудитории', floor_number)
    );
  END LOOP;
END $$;

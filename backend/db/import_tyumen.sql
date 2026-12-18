BEGIN;

INSERT INTO cities (slug, name, time_zone)
VALUES ('tyumen', 'Тюмень', 'Asia/Yekaterinburg')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO categories (slug, name) VALUES
    ('architecture', 'Архитектура'),
    ('history', 'История'),
    ('museums', 'Музеи'),
    ('parks', 'Парки и природа'),
    ('monuments', 'Памятники'),
    ('unusual', 'Необычные места'),
    ('culture', 'Театры и культура')
ON CONFLICT (slug) DO NOTHING;

CREATE TEMP TABLE imported_places (
    source_no integer NOT NULL UNIQUE,
    id uuid PRIMARY KEY,
    category_slug text NOT NULL,
    name text NOT NULL,
    summary text NOT NULL,
    address text,
    image_key text,
    latitude double precision NOT NULL,
    longitude double precision NOT NULL,
    avg_visit_duration_s integer,
    min_gps_dwell_s integer,
    coordinates_approximate boolean NOT NULL,
    is_open_24h boolean NOT NULL,
    opens_at time(0),
    closes_at time(0),
    open_weekdays smallint[] NOT NULL,
    opening_hours_note text,
    requires_booking boolean NOT NULL,
    is_published boolean NOT NULL
) ON COMMIT DROP;

\copy imported_places FROM 'db/tyumen_places.csv' WITH (FORMAT csv, HEADER true, ENCODING 'UTF8')

INSERT INTO places (
    id, city_id, category_id, name, summary, address, image_key,
    latitude, longitude, avg_visit_duration_s, min_gps_dwell_s,
    coordinates_approximate, is_open_24h, opens_at, closes_at,
    open_weekdays, opening_hours_note, requires_booking, is_published
)
SELECT source.id,
       (SELECT id FROM cities WHERE slug = 'tyumen'),
       (SELECT id FROM categories WHERE slug = source.category_slug),
       source.name, source.summary, source.address, source.image_key,
       source.latitude, source.longitude, source.avg_visit_duration_s, source.min_gps_dwell_s,
       source.coordinates_approximate, source.is_open_24h, source.opens_at, source.closes_at,
       source.open_weekdays, source.opening_hours_note, source.requires_booking, source.is_published
FROM imported_places AS source
ON CONFLICT (id) DO UPDATE SET
    category_id = EXCLUDED.category_id,
    name = EXCLUDED.name,
    summary = EXCLUDED.summary,
    address = COALESCE(EXCLUDED.address, places.address),
    image_key = COALESCE(EXCLUDED.image_key, places.image_key),
    latitude = EXCLUDED.latitude,
    longitude = EXCLUDED.longitude,
    avg_visit_duration_s = EXCLUDED.avg_visit_duration_s,
    min_gps_dwell_s = EXCLUDED.min_gps_dwell_s,
    coordinates_approximate = EXCLUDED.coordinates_approximate,
    is_open_24h = EXCLUDED.is_open_24h,
    opens_at = EXCLUDED.opens_at,
    closes_at = EXCLUDED.closes_at,
    open_weekdays = EXCLUDED.open_weekdays,
    opening_hours_note = EXCLUDED.opening_hours_note,
    requires_booking = EXCLUDED.requires_booking,
    is_published = EXCLUDED.is_published;

COMMIT;

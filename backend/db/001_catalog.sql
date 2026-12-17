BEGIN;

CREATE TABLE cities (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE,
    name text NOT NULL,
    time_zone text NOT NULL
);

CREATE TABLE categories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE,
    name text NOT NULL UNIQUE
);

CREATE TABLE places (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    city_id uuid NOT NULL REFERENCES cities(id),
    category_id uuid NOT NULL REFERENCES categories(id),
    name text NOT NULL,
    summary text NOT NULL,
    address text,
    image_key text,
    latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    is_published boolean NOT NULL DEFAULT false
);

CREATE INDEX places_published_city_category_idx
    ON places (city_id, category_id)
    WHERE is_published;

COMMIT;

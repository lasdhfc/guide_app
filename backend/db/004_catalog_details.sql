BEGIN;

ALTER TABLE places
    ADD COLUMN min_gps_dwell_s integer CHECK (min_gps_dwell_s >= 0),
    ADD COLUMN coordinates_approximate boolean NOT NULL DEFAULT false,
    ADD COLUMN open_weekdays smallint[] NOT NULL DEFAULT ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[],
    ADD COLUMN opening_hours_note text,
    ADD COLUMN requires_booking boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT places_open_weekdays_check CHECK (
        cardinality(open_weekdays) BETWEEN 1 AND 7
        AND open_weekdays <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[]
        AND array_position(open_weekdays, NULL) IS NULL
        AND (NOT is_open_24h OR open_weekdays @> ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[])
    );

COMMIT;

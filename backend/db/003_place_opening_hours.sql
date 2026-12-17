BEGIN;

ALTER TABLE places
    ADD COLUMN opens_at time(0) without time zone,
    ADD COLUMN closes_at time(0) without time zone,
    ADD COLUMN is_open_24h boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT places_opening_hours_check CHECK (
        (opens_at IS NULL AND closes_at IS NULL)
        OR (
            NOT is_open_24h
            AND opens_at IS NOT NULL AND closes_at IS NOT NULL
            AND opens_at < TIME '24:00' AND closes_at < TIME '24:00'
            AND opens_at <> closes_at
        )
    );

COMMIT;

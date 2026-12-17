BEGIN;

ALTER TABLE places
    ADD COLUMN avg_visit_duration_s integer CHECK (avg_visit_duration_s >= 0);

COMMIT;

-- Only retire these IDs. Custom places outside the CSV must survive a catalog update.
DO $$
DECLARE
    retired_id uuid;
BEGIN
    FOR retired_id IN
        SELECT id FROM places WHERE id IN (
            'd9559b4f-1769-528a-86b9-9c34268e826f',
            '5bfd5c90-dd5d-57aa-b566-7db60c63a1dd',
            'fb3ded5e-b6aa-5507-892f-f7413679b5f4'
        ) ORDER BY id FOR UPDATE
    LOOP
        UPDATE walks AS w
        SET route = w.route || (
            SELECT jsonb_object_agg(k, (w.route -> k) - retired_id::text)
            FROM unnest(ARRAY['orderedPlaceIds', 'placeIdsWithoutVisitTime',
                              'placeIdsWithoutOpeningHours', 'placeIdsRequiringBooking']) AS keys(k)
            WHERE jsonb_typeof(w.route -> k) = 'array'
        ), plan_version = plan_version + 1, updated_at = now()
        WHERE (w.route -> 'orderedPlaceIds') ? retired_id::text;

        DELETE FROM walk_stops WHERE place_id = retired_id;
        DELETE FROM places WHERE id = retired_id;
    END LOOP;
END $$;

import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { ApiError } from './api-error.js';
import { inTransaction } from './db.js';
import type { GraphHopper, Point } from './graphhopper.js';
import { photoUrl } from './photos.js';
import { previewSelectedRoute, type SavedRoute, type SelectedRoute } from './route-service.js';

type WalkStatus = 'draft' | 'active' | 'completed';
export type WalkPlan = SelectedRoute & {
  startSource: 'gps' | 'map';
  timeBudgetMinutes?: number;
};

type WalkStop = {
  placeId: string;
  position: number;
  visitedAt: Date | string | null;
  visitVersion: number;
};

type Walk = {
  id: string;
  status: WalkStatus;
  start: Point;
  startSource: WalkPlan['startSource'];
  timeBudgetMinutes: number | null;
  planVersion: number;
  route: SavedRoute;
  createdAt: Date;
  updatedAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  stops: WalkStop[];
};

type Queryable = Pick<Pool, 'query'>;
type WalkState = Pick<Walk, 'status' | 'planVersion'>;

const walkQuery = `
  SELECT w.id, w.status, w.plan_version AS "planVersion",
         json_build_object('latitude', w.start_lat, 'longitude', w.start_lng) AS start,
         w.start_source AS "startSource", w.time_budget_min AS "timeBudgetMinutes",
         w.route, w.created_at AS "createdAt", w.updated_at AS "updatedAt",
         w.started_at AS "startedAt", w.completed_at AS "completedAt",
         COALESCE((
           SELECT json_agg(json_build_object(
             'placeId', s.place_id, 'position', s.position,
             'visitedAt', s.visited_at, 'visitVersion', s.visit_version
           ) ORDER BY s.position)
           FROM walk_stops AS s WHERE s.walk_id = w.id
         ), '[]'::json) AS stops
  FROM walks AS w WHERE w.user_id = $1 AND w.id = $2
`;

async function findWalk(db: Queryable, userId: string, id: string) {
  const result = await db.query<Walk>(walkQuery, [userId, id]);
  const walk = result.rows[0];
  if (!walk) return undefined;
  return {
    ...walk,
    visitedCount: walk.stops.filter(stop => stop.visitedAt !== null).length,
    totalStops: walk.stops.length,
    elapsedSeconds: walk.startedAt && walk.completedAt
      ? Math.floor((walk.completedAt.getTime() - walk.startedAt.getTime()) / 1000)
      : null,
  };
}

export async function getWalk(db: Queryable, userId: string, id: string) {
  const walk = await findWalk(db, userId, id);
  if (!walk) throw new ApiError(404, 'Walk not found');
  return walk;
}

export async function currentWalk(db: Pool, userId: string) {
  const result = await db.query<{ id: string }>(`
    SELECT id FROM walks WHERE user_id = $1 AND status IN ('draft', 'active')
    ORDER BY (status = 'active') DESC, updated_at DESC LIMIT 1
  `, [userId]);
  return result.rows[0] ? getWalk(db, userId, result.rows[0].id) : null;
}

async function lockWalk(client: PoolClient, userId: string, id: string): Promise<WalkState> {
  const result = await client.query<WalkState>(`
    SELECT status, plan_version AS "planVersion"
    FROM walks WHERE user_id = $1 AND id = $2 FOR UPDATE
  `, [userId, id]);
  if (!result.rows[0]) throw new ApiError(404, 'Walk not found');
  return result.rows[0];
}

async function addStops(client: PoolClient, id: string, route: SavedRoute) {
  await client.query(`
    INSERT INTO walk_stops (walk_id, place_id, position)
    SELECT $1, stop_id, position FROM unnest($2::uuid[]) WITH ORDINALITY AS stops(stop_id, position)
  `, [id, route.orderedPlaceIds]);
}

export async function createWalk(db: Pool, router: GraphHopper, userId: string, input: WalkPlan & { id?: string }) {
  const id = input.id ?? randomUUID();
  const existing = await findWalk(db, userId, id);
  if (existing) return existing;

  const route = await previewSelectedRoute(db, router, input);
  return inTransaction(db, async client => {
    const inserted = await client.query(`
      INSERT INTO walks (id, user_id, city_id, start_lat, start_lng, start_source, time_budget_min, route)
      VALUES ($1, $2, (SELECT id FROM cities WHERE slug = 'tyumen'), $3, $4, $5, $6, $7)
      ON CONFLICT (id) DO NOTHING RETURNING id
    `, [id, userId, input.start.latitude, input.start.longitude, input.startSource, input.timeBudgetMinutes ?? null, JSON.stringify(route)]);
    if (inserted.rowCount) await addStops(client, id, route);
    return getWalk(client, userId, id);
  });
}

function requireDraft(walk: WalkState, planVersion: number) {
  if (walk.status !== 'draft') throw new ApiError(409, 'Walk is no longer a draft');
  if (walk.planVersion !== planVersion) throw new ApiError(409, 'Walk plan has changed');
}

export async function updateWalk(db: Pool, router: GraphHopper, userId: string, id: string, input: WalkPlan & { planVersion: number }) {
  requireDraft(await getWalk(db, userId, id), input.planVersion);
  const route = await previewSelectedRoute(db, router, input);
  return inTransaction(db, async client => {
    requireDraft(await lockWalk(client, userId, id), input.planVersion);
    await client.query(`
      UPDATE walks SET
        start_lat = $2, start_lng = $3, start_source = $4, time_budget_min = $5,
        route = $6, plan_version = plan_version + 1, updated_at = clock_timestamp()
      WHERE id = $1
    `, [id, input.start.latitude, input.start.longitude, input.startSource, input.timeBudgetMinutes ?? null, JSON.stringify(route)]);
    await client.query('DELETE FROM walk_stops WHERE walk_id = $1', [id]);
    await addStops(client, id, route);
    return getWalk(client, userId, id);
  });
}

export async function startWalk(db: Pool, userId: string, id: string, planVersion: number) {
  try {
    return await inTransaction(db, async client => {
      const walk = await lockWalk(client, userId, id);
      if (walk.planVersion !== planVersion) throw new ApiError(409, 'Walk plan has changed');
      if (walk.status === 'completed') throw new ApiError(409, 'Walk is already completed');
      if (walk.status === 'draft') {
        await client.query("UPDATE walks SET status = 'active', started_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = $1", [id]);
      }
      return getWalk(client, userId, id);
    });
  } catch (error) {
    if ((error as { constraint?: string }).constraint === 'walks_one_active_per_user') {
      throw new ApiError(409, 'Another walk is already active');
    }
    throw error;
  }
}

export async function updateVisit(db: Pool, userId: string, walkId: string, placeId: string, visited: boolean, version: number) {
  return inTransaction(db, async client => {
    const walk = await lockWalk(client, userId, walkId);
    if (walk.status !== 'active') throw new ApiError(409, 'Walk is not active');
    const result = await client.query<WalkStop>(`
      SELECT place_id AS "placeId", position, visited_at AS "visitedAt", visit_version AS "visitVersion"
      FROM walk_stops WHERE walk_id = $1 AND place_id = $2
    `, [walkId, placeId]);
    const stop = result.rows[0];
    if (!stop) throw new ApiError(404, 'Place is not in this walk');

    if ((stop.visitedAt !== null) === visited && version <= stop.visitVersion) {
      return { stop, conflict: false };
    }
    if (version !== stop.visitVersion) return { stop, conflict: true };

    const updated = await client.query<WalkStop>(`
      UPDATE walk_stops SET visited_at = CASE WHEN $3::boolean THEN clock_timestamp() ELSE NULL END,
        visit_version = visit_version + 1
      WHERE walk_id = $1 AND place_id = $2
      RETURNING place_id AS "placeId", position, visited_at AS "visitedAt", visit_version AS "visitVersion"
    `, [walkId, placeId, visited]);
    await client.query('UPDATE walks SET updated_at = clock_timestamp() WHERE id = $1', [walkId]);
    return { stop: updated.rows[0], conflict: false };
  });
}

export async function finishWalk(db: Pool, userId: string, id: string) {
  return inTransaction(db, async client => {
    const walk = await lockWalk(client, userId, id);
    if (walk.status === 'draft') throw new ApiError(409, 'Walk has not started');
    if (walk.status === 'active') {
      await client.query("UPDATE walks SET status = 'completed', completed_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = $1", [id]);
    }
    return getWalk(client, userId, id);
  });
}

type PassportPlace = {
  placeId: string;
  name: string;
  summary: string;
  imageKey: string | null;
  firstVisitedAt: Date;
  timeZone: string;
};

export async function getPassport(db: Pool, userId: string) {
  const result = await db.query<PassportPlace>(`
    SELECT p.id AS "placeId", p.name, p.summary, p.image_key AS "imageKey",
           min(s.visited_at) AS "firstVisitedAt", c.time_zone AS "timeZone"
    FROM walks AS w
    JOIN walk_stops AS s ON s.walk_id = w.id
    JOIN places AS p ON p.id = s.place_id
    JOIN cities AS c ON c.id = p.city_id
    WHERE w.user_id = $1 AND w.status IN ('active', 'completed') AND s.visited_at IS NOT NULL
    GROUP BY p.id, c.time_zone
    ORDER BY min(s.visited_at) DESC, p.id
  `, [userId]);
  return result.rows.map(place => ({ ...place, imageUrl: photoUrl(place.imageKey) }));
}

// History needs totals and stops, not the full GeoJSON of every completed walk.
export async function walkHistory(db: Pool, userId: string) {
  const result = await db.query(`
    SELECT w.id, w.completed_at AS "completedAt",
           (w.route->>'distanceMeters')::integer AS "distanceMeters",
           (w.route->>'walkingTimeSeconds')::integer AS "walkingTimeSeconds",
           array_agg(s.place_id ORDER BY s.position) AS stops,
           COALESCE(array_agg(s.place_id ORDER BY s.position)
             FILTER (WHERE s.visited_at IS NOT NULL), '{}') AS visited
    FROM walks w JOIN walk_stops s ON s.walk_id = w.id
    WHERE w.user_id = $1 AND w.status = 'completed'
    GROUP BY w.id ORDER BY w.completed_at DESC
  `, [userId]);
  return result.rows;
}

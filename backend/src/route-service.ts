import type { Pool } from 'pg';
import { ApiError } from './api-error.js';
import { findPlaces } from './catalog.js';
import type { GraphHopper, Point } from './graphhopper.js';
import { planWalk } from './walk.js';

export type SelectedRoute = {
  start: Point;
  placeIds: string[];
  startAt?: string;
};

export async function previewSelectedRoute(db: Pool, router: GraphHopper, input: SelectedRoute) {
  const startAt = input.startAt === undefined ? new Date() : new Date(input.startAt);
  if (!Number.isFinite(startAt.getTime())) throw new ApiError(400, 'Invalid startAt');
  const ids = input.placeIds.map(id => id.toLowerCase());
  if (new Set(ids).size < ids.length) throw new ApiError(400, 'Place ids must be unique');

  const byId = new Map((await findPlaces(db, ids)).map(place => [place.id, place]));
  const places = ids.map(id => {
    const place = byId.get(id);
    if (!place) throw new ApiError(404, 'One or more places were not found');
    return place;
  });
  const route = await planWalk(router, input.start, places, startAt);
  if (!route) throw new ApiError(422, 'No walking route through the selected places');
  return route;
}

export type SavedRoute = Awaited<ReturnType<typeof previewSelectedRoute>>;

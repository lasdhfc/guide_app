import type { GraphHopper, Point } from './graphhopper.js';
import { localWeekClockMs, visitStartsAt, visitWindow, type OpeningHours } from './opening-hours.js';

const exactStopLimit = 10;
const legBatchSize = 8;
type FinishVisit = (stop: number, arrivalMs: number) => number;
type Leg = { stop: number; walkMs: number };

// Every directed cost has index 0 for the start and indexes 1..n for the places.
async function makeTimeMatrix(router: GraphHopper, points: Point[], signal: AbortSignal) {
  const tasks: [number, number][] = [];
  for (let from = 0; from < points.length; from++) {
    for (let to = 1; to < points.length; to++) {
      if (from !== to) tasks.push([from, to]);
    }
  }

  const matrix = points.map(() => Array<number>(points.length).fill(Infinity));
  for (let offset = 0; offset < tasks.length; offset += legBatchSize) {
    await Promise.all(tasks.slice(offset, offset + legBatchSize).map(async ([from, to]) => {
      matrix[from][to] = await router.legTime(points[from], points[to], signal);
    }));
  }
  return matrix;
}

function exactOrder(matrix: number[][], departureMs: number, finishVisit: FinishVisit): Leg[] {
  const count = matrix.length - 1;
  const allVisited = (1 << count) - 1;
  // An earlier finish at the same stop dominates because the traveler can wait for any next opening.
  const costs = new Float64Array((allVisited + 1) * count).fill(Infinity);
  const predecessors = new Int16Array(costs.length).fill(-1);

  for (let stop = 0; stop < count; stop++) {
    costs[(1 << stop) * count + stop] = finishVisit(stop + 1, departureMs + matrix[0][stop + 1]);
  }

  for (let visited = 1; visited <= allVisited; visited++) {
    for (let last = 0; last < count; last++) {
      const currentCost = costs[visited * count + last];
      if (!Number.isFinite(currentCost)) continue;

      for (let next = 0; next < count; next++) {
        const bit = 1 << next;
        if (visited & bit) continue;

        const newState = (visited | bit) * count + next;
        const candidate = finishVisit(next + 1, currentCost + matrix[last + 1][next + 1]);
        if (candidate < costs[newState]) {
          costs[newState] = candidate;
          predecessors[newState] = last;
        }
      }
    }
  }

  let best = -1;
  let bestCost = Infinity;
  for (let stop = 0; stop < count; stop++) {
    const cost = costs[allVisited * count + stop];
    if (cost < bestCost) {
      bestCost = cost;
      best = stop;
    }
  }

  const order: number[] = [];
  let visited = allVisited;
  while (best >= 0) {
    order.push(best + 1);
    const previous = predecessors[visited * count + best];
    visited ^= 1 << best;
    best = previous;
  }
  order.reverse();
  return order.map((stop, index) => ({ stop, walkMs: matrix[order[index - 1] ?? 0][stop] }));
}

async function nearestOrder(
  router: GraphHopper, points: Point[], departureMs: number, finishVisit: FinishVisit, signal: AbortSignal,
  deadlineMs = Infinity,
): Promise<Leg[]> {
  const pending = new Set(points.slice(1).map((_, index) => index + 1));
  const legs: Leg[] = [];
  let from = 0;
  let timeMs = departureMs;

  while (pending.size) {
    const candidates = [...pending];
    let best: Leg | undefined;
    let earliestFinish = Infinity;
    for (let offset = 0; offset < candidates.length; offset += legBatchSize) {
      const batch = candidates.slice(offset, offset + legBatchSize);
      const times = await Promise.all(batch.map(to => router.legTime(points[from], points[to], signal)));
      for (const [index, walkMs] of times.entries()) {
        const stop = batch[index];
        const finish = finishVisit(stop, timeMs + walkMs);
        if (finish < earliestFinish) {
          earliestFinish = finish;
          best = { stop, walkMs };
        }
      }
    }

    if (!best || earliestFinish > deadlineMs) break;
    legs.push(best);
    pending.delete(best.stop);
    from = best.stop;
    timeMs = earliestFinish;
  }
  return legs;
}

type WalkPlace = Point & OpeningHours & {
  id: string;
  avgVisitDurationSeconds: number | null;
  timeZone: string;
  requiresBooking?: boolean;
};

export async function planWalk(
  router: GraphHopper, start: Point, places: WalkPlace[], startAt = new Date(), timeBudgetSeconds?: number,
) {
  if (!places.length) return null;
  const signal = AbortSignal.timeout(15000);
  const points = [start, ...places];
  const departureMs = localWeekClockMs(startAt, places[0].timeZone);
  const windows = places.map(visitWindow);
  const finishVisit: FinishVisit = (stop, arrivalMs) => {
    const visit = windows[stop - 1];
    return visitStartsAt(arrivalMs, visit) + visit.durationMs;
  };
  const deadlineMs = timeBudgetSeconds === undefined ? Infinity : departureMs + timeBudgetSeconds * 1000;
  const legs = timeBudgetSeconds !== undefined || places.length > exactStopLimit
    ? await nearestOrder(router, points, departureMs, finishVisit, signal, deadlineMs)
    : exactOrder(await makeTimeMatrix(router, points, signal), departureMs, finishVisit);
  if (timeBudgetSeconds === undefined && legs.length !== places.length) return null;

  // A multi-stop route can have slightly different metrics than its separate legs.
  // Drop the last proposed stop if the final route no longer fits the time budget.
  while (legs.length) {
    const route = await router.route([start, ...legs.map(leg => points[leg.stop])], signal);
    if (!route) {
      if (timeBudgetSeconds === undefined) return null;
      legs.pop();
      continue;
    }

    let timeMs = departureMs;
    let waitMs = 0;
    for (const leg of legs) {
      const visit = windows[leg.stop - 1];
      const arrivalMs = timeMs + leg.walkMs;
      const visitStartMs = visitStartsAt(arrivalMs, visit);
      waitMs += visitStartMs - arrivalMs;
      timeMs = visitStartMs + visit.durationMs;
    }

    const included = legs.map(leg => places[leg.stop - 1]);
    const placeIdsWithoutVisitTime = included.filter(place => place.avgVisitDurationSeconds === null).map(place => place.id);
    const placeIdsWithoutOpeningHours = included.filter(place => !place.isOpen24h && place.opensAt === null).map(place => place.id);
    const visitTimeSeconds = included.reduce((total, place) => total + (place.avgVisitDurationSeconds ?? 0), 0);
    const waitingTimeSeconds = Math.round(waitMs / 1000);
    const totalTimeSeconds = placeIdsWithoutVisitTime.length ? null : route.walkingTimeSeconds + visitTimeSeconds + waitingTimeSeconds;
    if (timeBudgetSeconds !== undefined && (totalTimeSeconds === null || totalTimeSeconds > timeBudgetSeconds)) {
      legs.pop();
      continue;
    }
    return {
      ...route,
      orderedPlaceIds: included.map(place => place.id),
      startAt: startAt.toISOString(),
      visitTimeSeconds,
      waitingTimeSeconds,
      totalTimeSeconds,
      placeIdsWithoutVisitTime,
      placeIdsWithoutOpeningHours,
      placeIdsRequiringBooking: included.filter(place => place.requiresBooking).map(place => place.id),
    };
  }
  return null;
}

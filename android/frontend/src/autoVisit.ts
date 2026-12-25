export const RADIUS_METERS = 60;
export const DWELL_SECONDS = 30;
const MAX_GAP_MS = 20_000;
// Android normally reports every four seconds. Never finish on an old fix.
const FRESH_MS = 5_000;

type Fix = { distance: number; accuracy?: number; ageMs?: number };
export type Dwell =
  | { status: "outside" | "weak" | "lost" }
  | { status: "inside"; since: number; last: number; remaining: number };

export function advanceDwell(state: Dwell, now: number, fix?: Fix): Dwell {
  if (fix) {
    if ((fix.ageMs ?? 0) > FRESH_MS) return { status: "lost" };
    if (fix.accuracy == null || !(fix.accuracy > 0 && fix.accuracy <= RADIUS_METERS))
      return { status: "weak" };
    if (!(fix.distance <= RADIUS_METERS)) return { status: "outside" };
    const last = now - (fix.ageMs ?? 0);
    if (state.status !== "inside" || now - state.last > MAX_GAP_MS) {
      return { status: "inside", since: now, last, remaining: DWELL_SECONDS };
    }
    state = { ...state, last };
  }
  if (state.status !== "inside") return state;
  if (now - state.last > MAX_GAP_MS) return { status: "lost" };
  const remaining = Math.max(0, DWELL_SECONDS - Math.floor((now - state.since) / 1000));
  return remaining === state.remaining ? state : { ...state, remaining };
}

export function readyToVisit(state: Dwell, now: number) {
  return state.status === "inside" && state.remaining === 0 && now - state.last <= FRESH_MS;
}

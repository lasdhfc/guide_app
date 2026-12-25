export type Point = { latitude: number; longitude: number; accuracy?: number };
export type Place = Point & {
  id: string;
  name: string;
  summary: string;
  category: { slug: string; name: string };
  address: string | null;
  imageKey: string | null;
  avgVisitDurationSeconds: number | null;
  minGpsDwellSeconds: number | null;
  openingHoursNote: string | null;
  isOpen24h: boolean;
  opensAt: string | null;
  closesAt: string | null;
  coordinatesApproximate: boolean;
  requiresBooking: boolean;
};
export type Route = {
  orderedPlaceIds: string[];
  geometry: { coordinates: number[][] };
  distanceMeters: number;
  walkingTimeSeconds: number;
  waitingTimeSeconds: number;
  totalTimeSeconds: number | null;
  placeIdsWithoutOpeningHours: string[];
  placeIdsRequiringBooking: string[];
};
type Stop = { placeId: string; visitVersion: number; visitedAt: string | null };
export type Walk = {
  id: string;
  route: Route;
  visited: string[];
  start?: Point;
  timeBudgetMinutes?: number;
  status?: string;
  planVersion?: number;
  stops?: Stop[];
};
export type SavedWalk = {
  id: string;
  completedAt: string;
  visited: string[];
  stops: string[];
  distanceMeters: number;
  walkingTimeSeconds: number;
};
export type Journal = { history: SavedWalk[]; stamps: { placeId: string; firstVisitedAt: string }[] };
export type Session = {
  id: string;
  email: string;
  places: Place[];
  active: Walk | null;
  endpoint: string;
  online?: boolean;
};
export type Plan = {
  start: Point;
  startSource: "gps" | "map";
  placeIds: string[];
  timeBudgetMinutes: number;
};
type Response = { id: number; result: unknown; error?: string };
type Event =
  | { type: "response"; data: Response }
  | { type: "pick" | "gps"; data: Point }
  | { type: "back" | "place" | "notice" | "gpsError"; data: string };
declare global {
  interface Window {
    Guide: {
      call: (id: number, op: string, payload: string) => void;
      control: (op: string, payload: string) => void;
    };
    guideEvent: (event: Event) => void;
  }
}
let nextId = 0;
const pending = new Map<number, (reply: Response) => void>();
export const events = new Set<(event: Event) => void>();
window.guideEvent = (event) => {
  if (event.type === "response") {
    const { id } = event.data;
    pending.get(id)?.(event.data);
    pending.delete(id);
  } else events.forEach((fn) => fn(event));
};
export function control(op: string, data: object = {}) {
  window.Guide.control(op, JSON.stringify(data));
}
function call<T>(op: string, data: object = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, (reply) =>
      reply.error ? reject(new Error(reply.error)) : resolve(reply.result as T),
    );
    window.Guide.call(id, op, JSON.stringify(data));
  });
}
export class ServerError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
async function request<T>(path: string, method = "GET", body?: object): Promise<T> {
  const answer = await call<T | { error: string; status: number }>("server", {
    path,
    method,
    body: body ?? (method === "POST" ? {} : undefined),
  });
  if (answer && typeof answer === "object" && "error" in answer)
    throw new ServerError(answer.error, answer.status);
  return answer as T;
}
function normalize(walk: Walk): Walk {
  return {
    ...walk,
    visited: walk.stops?.filter((s) => s.visitedAt).map((s) => s.placeId) ?? walk.visited,
  };
}
export function local() {
  return call<Session>("load");
}
export async function login(
  endpoint: string,
  online: boolean,
  register: boolean,
  email: string,
  password: string,
) {
  if (!online) return call<Session>("auth", { email, password, register });
  const user = await request<{ id: string; email: string }>(
    register ? "/auth/register" : "/auth/login",
    "POST",
    { email, password },
  );
  const places = await request<Place[]>("/places");
  const walk = await request<Walk | null>("/walks/current");
  return {
    ...user,
    online,
    endpoint,
    places,
    active: walk?.status === "active" ? normalize(walk) : null,
  };
}
export async function logout(online: boolean) {
  if (online) await request("/auth/logout", "POST").catch(() => undefined);
  return call<Session>("logout");
}
export async function journal(online: boolean): Promise<Journal> {
  if (!online) return call("journal");
  const stamps = await request<Journal["stamps"]>("/passport");
  const history = await request<SavedWalk[]>("/walks/history");
  return { stamps, history };
}
export function preview(online: boolean, plan: Plan, categories?: string[]): Promise<Route> {
  if (categories) {
    const body = {
      start: plan.start,
      timeBudgetMinutes: plan.timeBudgetMinutes,
      categorySlugs: categories,
    };
    return online ? request("/routes/suggest", "POST", body) : call("suggest", body);
  }
  const body = { start: plan.start, placeIds: plan.placeIds };
  return online ? request("/routes/preview", "POST", body) : call("plan", body);
}
export async function begin(online: boolean, plan: Plan): Promise<Walk> {
  if (!online) return call("start");
  const current = await request<Walk | null>("/walks/current");
  if (current?.status === "active") return normalize(current);
  const draft =
    current?.status === "draft"
      ? await request<Walk>("/walks/" + current.id + "/plan", "PUT", {
          ...plan,
          planVersion: current.planVersion,
        })
      : await request<Walk>("/walks", "POST", plan);
  return normalize(
    await request<Walk>("/walks/" + draft.id + "/start", "POST", { planVersion: draft.planVersion }),
  );
}
export async function visit(walk: Walk, id: string): Promise<Walk> {
  const visited = !walk.visited.includes(id);
  if (!walk.stops) return call("visit", { id: walk.id, placeId: id, visited });
  const stop = walk.stops.find((s) => s.placeId === id)!;
  const path = "/walks/" + walk.id;
  try {
    const result = await request<Stop>(path + "/stops/" + id + "/visit", "PUT", {
      visited,
      visitVersion: stop.visitVersion,
    });
    return normalize({ ...walk, stops: walk.stops.map((s) => (s === stop ? result : s)) });
  } catch (e) {
    if (e instanceof ServerError && e.status === 409) return normalize(await request<Walk>(path));
    throw e;
  }
}
export async function finish(walk: Walk): Promise<Walk> {
  if (walk.stops) return normalize(await request<Walk>("/walks/" + walk.id + "/finish", "POST"));
  await call("finish", { id: walk.id });
  return walk;
}

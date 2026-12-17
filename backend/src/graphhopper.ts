export type Point = {
  latitude: number;
  longitude: number;
};

type LineString = {
  type: 'LineString';
  coordinates: [number, number][];
};

type Leg = { distance: number; time: number };

type RouteResponse = {
  paths?: (Leg & { points?: LineString })[];
  hints?: { details?: string }[];
};

export class GraphHopperError extends Error {}

export class GraphHopper {
  private readonly endpoint: URL;

  constructor(baseUrl: string) {
    const url = new URL(baseUrl);
    this.endpoint = new URL(`${url.pathname.replace(/\/+$/, '')}/route`, url);
  }

  async legTime(from: Point, to: Point, signal: AbortSignal): Promise<number> {
    const path = await this.request([from, to], false, signal);
    return path?.time ?? Infinity;
  }

  async route(points: Point[], signal: AbortSignal) {
    const path = await this.request(points, true, signal);
    if (!path) return null;

    const line = path.points;
    if (line?.type !== 'LineString' || !Array.isArray(line.coordinates) || !line.coordinates.length ||
      !line.coordinates.every(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite))) {
      throw new GraphHopperError('Invalid route geometry');
    }

    const coordinates = line.coordinates.length === 1
      ? [line.coordinates[0], line.coordinates[0]]
      : line.coordinates;
    return {
      distanceMeters: Math.round(path.distance),
      walkingTimeSeconds: Math.round(path.time / 1000),
      geometry: { type: 'LineString' as const, coordinates },
    };
  }

  private async request(points: Point[], includeGeometry: boolean, signal: AbortSignal) {
    let response: Response;
    let body: RouteResponse | null;
    try {
      response = await fetch(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'foot',
          points: points.map(point => [point.longitude, point.latitude]),
          calc_points: includeGeometry,
          points_encoded: false,
          instructions: false,
        }),
        signal,
      });
      body = await response.json() as RouteResponse | null;
    } catch (cause) {
      throw new GraphHopperError('GraphHopper did not return a route response', { cause });
    }

    if (!response.ok) {
      if (response.status === 400 && Array.isArray(body?.hints) && body.hints.some(hint =>
        hint.details?.endsWith('PointNotFoundException') ||
        hint.details?.endsWith('PointOutOfBoundsException') ||
        hint.details?.endsWith('ConnectionNotFoundException')
      )) return null;

      throw new GraphHopperError(`GraphHopper responded with HTTP ${response.status}`);
    }

    const path = body?.paths?.[0];
    if (!path || !Number.isFinite(path.time) || path.time < 0 || !Number.isFinite(path.distance) || path.distance < 0) {
      throw new GraphHopperError('Invalid route metrics');
    }
    return path;
  }
}

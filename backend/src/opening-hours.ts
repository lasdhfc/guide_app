export type OpeningHours = {
  opensAt: string | null;
  closesAt: string | null;
  isOpen24h: boolean;
};

type VisitWindow = {
  durationMs: number;
  openingMs: number | null;
  windowMs: number;
};

const dayMs = 24 * 60 * 60 * 1000;

function clockMs(hours: number, minutes: number, seconds: number) {
  return ((hours * 60 + minutes) * 60 + seconds) * 1000;
}

function parseTime(value: string) {
  const [hours, minutes, seconds] = value.split(':').map(Number);
  return clockMs(hours, minutes, seconds ?? 0);
}

export function localClockMs(date: Date, timeZone: string) {
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  return parseTime(format.format(date)) + date.getUTCMilliseconds();
}

export function visitWindow(place: OpeningHours & { avgVisitDurationSeconds: number | null }): VisitWindow {
  const durationMs = (place.avgVisitDurationSeconds ?? 0) * 1000;
  if (place.opensAt === null || place.closesAt === null) {
    return { durationMs, openingMs: null, windowMs: Infinity };
  }

  const openingMs = parseTime(place.opensAt);
  const closingMs = parseTime(place.closesAt);
  const windowMs = (closingMs - openingMs + dayMs) % dayMs;
  return { durationMs, openingMs, windowMs };
}

export function visitStartsAt(arrivalMs: number, visit: VisitWindow) {
  if (visit.openingMs === null || !Number.isFinite(arrivalMs)) return arrivalMs;
  if (visit.durationMs > visit.windowMs) return Infinity;

  const day = Math.floor((arrivalMs - visit.openingMs) / dayMs);
  const lastOpening = day * dayMs + visit.openingMs;
  const closing = lastOpening + visit.windowMs;
  if (arrivalMs < closing && arrivalMs + visit.durationMs <= closing) return arrivalMs;
  return lastOpening + dayMs;
}

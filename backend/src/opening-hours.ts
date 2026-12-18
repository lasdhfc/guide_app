export type OpeningHours = {
  opensAt: string | null;
  closesAt: string | null;
  isOpen24h: boolean;
  openWeekdays?: number[];
};

type VisitWindow = {
  durationMs: number;
  openingMs: number | null;
  windowMs: number;
  openWeekdays: number[];
};

const dayMs = 24 * 60 * 60 * 1000;
const everyWeekday = [1, 2, 3, 4, 5, 6, 7];
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function clockMs(hours: number, minutes: number, seconds: number) {
  return ((hours * 60 + minutes) * 60 + seconds) * 1000;
}

function parseTime(value: string) {
  const [hours, minutes, seconds] = value.split(':').map(Number);
  return clockMs(hours, minutes, seconds ?? 0);
}

export function localWeekClockMs(date: Date, timeZone: string) {
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone, weekday: 'short', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const parts = Object.fromEntries(format.formatToParts(date).map(part => [part.type, part.value]));
  const day = weekdays.indexOf(parts.weekday);
  return day * dayMs + clockMs(Number(parts.hour), Number(parts.minute), Number(parts.second)) + date.getUTCMilliseconds();
}

export function visitWindow(place: OpeningHours & { avgVisitDurationSeconds: number | null }): VisitWindow {
  const durationMs = (place.avgVisitDurationSeconds ?? 0) * 1000;
  const openWeekdays = place.openWeekdays ?? everyWeekday;
  if (place.opensAt === null || place.closesAt === null) {
    return { durationMs, openingMs: null, windowMs: Infinity, openWeekdays };
  }

  const openingMs = parseTime(place.opensAt);
  const closingMs = parseTime(place.closesAt);
  const windowMs = (closingMs - openingMs + dayMs) % dayMs;
  return { durationMs, openingMs, windowMs, openWeekdays };
}

export function visitStartsAt(arrivalMs: number, visit: VisitWindow) {
  if (visit.openingMs === null || !Number.isFinite(arrivalMs)) return arrivalMs;
  if (visit.durationMs > visit.windowMs) return Infinity;

  const arrivalDay = Math.floor(arrivalMs / dayMs);
  // The previous day's opening may still be in effect after midnight.
  for (let day = arrivalDay - 1; day <= arrivalDay + 7; day++) {
    const weekday = ((day % 7 + 7) % 7) + 1;
    if (!visit.openWeekdays.includes(weekday)) continue;
    const opening = day * dayMs + visit.openingMs;
    const closing = opening + visit.windowMs;
    const start = Math.max(arrivalMs, opening);
    if (start < closing && start + visit.durationMs <= closing) return start;
  }
  return Infinity;
}

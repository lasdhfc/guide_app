import { useEffect, useState } from "react";
import { events, type Place } from "./api";
import { straight } from "./Components";
import { advanceDwell, readyToVisit, DWELL_SECONDS, RADIUS_METERS, type Dwell } from "./autoVisit";
import { Icon } from "./ui";

// Mounted only for the next eligible stop. A change of stop starts a new timer.
export function AutoVisitStatus({
  place,
  blocked,
  onVisit,
}: {
  place: Place;
  blocked: boolean;
  onVisit: () => void;
}) {
  const [state, setState] = useState<Dwell>({ status: "outside" });
  useEffect(() => {
    const reset = () => setState({ status: "lost" });
    const receive: Parameters<typeof events.add>[0] = (event) => {
      if (event.type === "gpsStopped") return reset();
      if (event.type !== "gps" || document.hidden) return;
      const now = performance.now();
      const fix = { ...event.data, distance: straight(event.data, place) };
      setState((previous) => advanceDwell(previous, now, fix));
    };
    events.add(receive);
    document.addEventListener("visibilitychange", reset);
    return () => {
      events.delete(receive);
      document.removeEventListener("visibilitychange", reset);
    };
  }, [place]);

  useEffect(() => {
    if (state.status !== "inside") return;
    const timer = window.setInterval(() => {
      const now = performance.now();
      setState((previous) => advanceDwell(previous, now));
    }, 250);
    return () => window.clearInterval(timer);
  }, [state.status]);

  useEffect(() => {
    if (blocked || document.hidden || !readyToVisit(state, performance.now())) return;
    setState({ status: "outside" });
    onVisit();
  }, [blocked, state, onVisit]);

  if (state.status !== "inside") {
    return (
      <p className="auto-hint">
        {state.status === "weak"
          ? "Низкая точность GPS. Ждём точный сигнал"
          : state.status === "lost"
            ? "Ждём сигнал GPS"
            : `Автоотметка · ${DWELL_SECONDS} с в радиусе ${RADIUS_METERS} м`}
      </p>
    );
  }
  return (
    <div className="auto-visit">
      <Icon name="location" size={16} />
      {state.remaining ? (
        <>
          Автоотметка через <strong role="timer">{state.remaining} с</strong>
        </>
      ) : (
        "Уточняем позицию…"
      )}
      <span aria-hidden="true" style={{ width: `${100 * (1 - state.remaining / DWELL_SECONDS)}%` }} />
    </div>
  );
}

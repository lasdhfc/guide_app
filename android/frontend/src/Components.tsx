import { useLayoutEffect, useRef, useState } from "react";
import { control, type Place, type Point, type Route } from "./api";
import { Icon, formatDuration, formatDistance } from "./ui";

export function visitTime(p: Place) {
  return p.avgVisitDurationSeconds
    ? formatDuration(p.avgVisitDurationSeconds)
    : "Время осмотра не указано";
}
export function straight(point: Point, p: Place) {
  return Math.hypot(
    (p.latitude - point.latitude) * 111320,
    (p.longitude - point.longitude) * 111320 * Math.cos((point.latitude * Math.PI) / 180),
  );
}
export function Photo({ place, large = false }: { place: Place; large?: boolean }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={large ? "cover" : "mini-photo"}>
      {!failed && place.imageKey ? (
        <img
          alt={place.name}
          loading={large ? "eager" : "lazy"}
          src={"/photos/" + encodeURIComponent(place.imageKey)}
          onError={() => setFailed(true)}
        />
      ) : (
        <Icon name="pin" size={28} />
      )}
    </span>
  );
}
export function PlaceSheet({
  place,
  fav,
  star,
  gps,
  added,
  close,
  toggle,
}: {
  place: Place;
  fav: boolean;
  star: () => void;
  gps: Point | null;
  added: boolean;
  close: () => void;
  toggle?: () => void;
}) {
  const hours =
    place.openingHoursNote ||
    (place.isOpen24h
      ? "Круглосуточно"
      : place.opensAt && place.closesAt
        ? place.opensAt.slice(0, 5) + "–" + place.closesAt.slice(0, 5)
        : "Часы работы не указаны");
  return (
    <div className="sheet-backdrop" onClick={close}>
      <section
        className="place-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={place.name}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="place-photo">
          <Photo place={place} large />
          <button className="photo-close" aria-label="Закрыть" onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        <div className="place-content">
          <span className="category-pill">
            <Icon name="pin" size={15} />
            {place.category.name}
          </span>
          <h2>{place.name}</h2>
          <p>{place.summary}</p>
          <p>
            {place.address}
            {place.coordinatesApproximate ? " · Примерные координаты" : ""}
          </p>
          <p>
            {hours}
            {place.requiresBooking ? " · Нужна запись" : ""}
          </p>
          <div className="place-meta">
            <span>
              <Icon name="clock" size={17} />
              {visitTime(place)}
            </span>
            {gps && <span>{formatDistance(straight(gps, place))} по прямой</span>}
          </div>
          <div className="tools">
            <button onClick={star}>{fav ? "♥ В избранном" : "♡ В избранное"}</button>
            <button
              onClick={() =>
                control("share", {
                  text: place.name + " · " + place.summary + " " + (place.address || ""),
                })
              }
            >
              Поделиться
            </button>
          </div>
          {toggle && (
            <button className={`primary-button ${added ? "added-button" : ""}`} onClick={toggle}>
              <Icon name={added ? "check" : "route"} />
              {added ? "Убрать из маршрута" : "Добавить в маршрут"}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

export function Login({
  endpoint,
  register,
  onLogin,
  onSwitch,
}: {
  endpoint: string;
  register: boolean;
  onLogin: (server: boolean, email: string, password: string) => void;
  onSwitch: () => void;
}) {
  const [server, setServer] = useState(false);
  return (
    <section className="account-content">
      <span className="eyebrow">Паспорт путешественника</span>
      <h1>{register ? "Регистрация" : "Вход в аккаунт"}</h1>
      {endpoint && (
        <div className="tools tabs">
          {["На устройстве", "Сервер"].map((item, i) => (
            <button key={item} aria-pressed={server === !!i} onClick={() => setServer(!!i)}>
              {item}
            </button>
          ))}
        </div>
      )}
      <p>
        {server
          ? "Вход через " + endpoint + ". Понадобится соединение с сервером."
          : "Аккаунт и прогулки хранятся на этом устройстве. Вход доступен без интернета."}
      </p>
      <form
        className="account-form"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          onLogin(server, String(data.get("email")).trim(), String(data.get("password")));
        }}
      >
        <label>
          Электронная почта
          <input
            type="email"
            name="email"
            autoComplete="email"
            required
            maxLength={254}
            placeholder="name@example.com"
          />
        </label>
        <label>
          Пароль
          <input
            type="password"
            name="password"
            autoComplete={register ? "new-password" : "current-password"}
            required
            minLength={register ? 15 : 1}
            maxLength={128}
            placeholder={register ? "От 15 символов" : "Введите пароль"}
          />
        </label>
        <button className="primary-button">{register ? "Создать аккаунт" : "Войти"}</button>
      </form>
      <button className="link" onClick={onSwitch}>
        {register ? "Уже есть аккаунт? Войти" : "Создать аккаунт"}
      </button>
    </section>
  );
}

// The transparent rectangle is measured in CSS pixels. Android scales it to the native MapView.
type MapProps = {
  places: Place[];
  selected: string[];
  start?: Point;
  gps?: Point | null;
  route?: Route | null;
  walk?: boolean;
  blocked: boolean;
  pick?: boolean;
};
export function NativeMap({ places, selected, start, gps, route, walk, blocked, pick }: MapProps) {
  const ref = useRef<HTMLDivElement>(null);
  const payload = JSON.stringify({
    places: places.map(({ id, latitude, longitude }) => ({ id, latitude, longitude })),
    selected,
    start,
    gps,
    route,
    blocked,
    pick: !!pick,
  });
  useLayoutEffect(() => {
    const node = ref.current!;
    function sync() {
      const { top, width, height } = node.getBoundingClientRect();
      if (width && height) control("map", { ...JSON.parse(payload), top, width, height });
    }
    const observer = new ResizeObserver(sync);
    observer.observe(node);
    sync();
    return () => observer.disconnect();
  }, [payload]);
  useLayoutEffect(() => () => control("hide"), []);
  return (
    <div ref={ref} className={"map-canvas" + (walk ? " walk-map" : "")} aria-label="Карта Тюмени">
      <span className="credit">© OpenStreetMap contributors</span>
    </div>
  );
}

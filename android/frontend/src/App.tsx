import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import * as api from "./api";
import { AutoVisitStatus } from "./AutoVisitStatus";
import { DWELL_SECONDS, RADIUS_METERS } from "./autoVisit";
import { AchievementList, AchievementNotice } from "./Achievements";
import { newAchievements, travelProgress, type Achievement } from "./progress";
import { control, type Point, type Route, type Session, type Walk } from "./api";
import { Photo, PlaceSheet, NativeMap, Login, straight, visitTime } from "./Components";
import { Avatar, ProfilePanel, TravelProgress, type AccountProfile } from "./Profile";
import {
  Icon,
  Skyline,
  AppHeader,
  formatDuration,
  formatDistance,
  placeWord,
  type IconName,
} from "./ui";

type Screen =
  | "welcome"
  | "setup"
  | "login"
  | "register"
  | "profile"
  | "passport"
  | "discoveries"
  | "map"
  | "route"
  | "walk"
  | "summary";
type Prefs = {
  name: string;
  avatar: string | null;
  interests: string[];
  duration: string;
  favorites: string[];
  tasks: { name: string; ids: string[] }[];
};
const interests = [
  { id: "architecture", label: "Архитектура", icon: "building" },
  { id: "history", label: "История", icon: "history" },
  { id: "museums", label: "Музеи", icon: "museum" },
  { id: "parks", label: "Парки и природа", icon: "leaf" },
  { id: "monuments", label: "Памятники", icon: "pin" },
  { id: "unusual", label: "Необычные места", icon: "spark" },
  { id: "culture", label: "Театры и культура", icon: "compass" },
] satisfies { id: string; label: string; icon: IconName }[];
const center = { latitude: 57.15109, longitude: 65.53663 };
const toggle = (ids: string[], id: string) =>
  ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id];
const key = (s: Session) => "guide-" + (s.online ? "server" : "device") + "-" + s.id;
function preferences(s: Session): Prefs {
  const defaults = {
    name: s.email.split("@")[0],
    avatar: null,
    interests: ["architecture", "parks"],
    duration: "2 часа",
    favorites: [],
    tasks: [],
  };
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(key(s)) || "{}") };
  } catch {
    return defaults;
  }
}
function readTheme() {
  return (
    localStorage.getItem("tyumen-guide-theme") ||
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
  );
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [failed, setFailed] = useState(false);
  const start = () => {
    setFailed(false);
    api
      .local()
      .then(setSession)
      .catch(() => setFailed(true));
  };
  useEffect(start, []);
  if (!session)
    return (
      <div className={`boot theme-${readTheme()}`}>
        {failed ? <button onClick={start}>Повторить загрузку</button> : "Загружаем путеводитель…"}
      </div>
    );
  return <Guide key={key(session)} session={session} switchUser={setSession} />;
}
function Guide({ session, switchUser }: { session: Session; switchUser: (s: Session) => void }) {
  const { places, active } = session;
  const online = !!session.online;
  const [prefs, setPrefs] = useState(() => preferences(session));
  const { favorites } = prefs;
  const tasks = prefs.tasks
    .map((task) => ({
      ...task,
      ids: task.ids.filter((id) => places.some((p) => p.id === id)),
    }))
    .filter((task) => task.ids.length > 0);
  const profile = session.email ? { ...prefs, email: session.email } : null;
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => {
    localStorage.setItem("tyumen-guide-theme", theme);
  }, [theme]);
  const [screen, setScreen] = useState<Screen>(active ? "walk" : profile ? "setup" : "welcome");
  useLayoutEffect(() => {
    const paint = (hero: boolean) => control("systemBars", { dark: theme === "dark", hero });
    const header = document.querySelector(".welcome-map, .setup-hero, .summary-hero");
    let visible = !!header && header.getBoundingClientRect().bottom > 0;
    paint(visible);
    if (!header) return;
    // Once the header scrolls out of view, the status bar should match the page.
    const observer = new IntersectionObserver(([entry]) => {
      if (visible !== entry.isIntersecting) {
        visible = entry.isIntersecting;
        paint(visible);
      }
    });
    observer.observe(header);
    return () => observer.disconnect();
  }, [screen, theme]);
  const [back, setBack] = useState<Screen>("setup");
  const [chosenInterests, setChosenInterests] = useState(prefs.interests);
  const [duration, setDuration] = useState(prefs.duration);
  const [origin, setOrigin] = useState<Point>(
    active?.start ||
      (active
        ? {
            latitude: active.route.geometry.coordinates[0][1],
            longitude: active.route.geometry.coordinates[0][0],
          }
        : center),
  );
  const [startName, setStartName] = useState(active ? "Старт прогулки" : "Цветной бульвар");
  const [mode, setMode] = useState<"Карта" | "Список" | "Избранное">("Карта");
  const [query, setQuery] = useState("");
  const [geoModal, setGeoModal] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pending, setPending] = useState(false);
  const [gps, setGps] = useState<Point | null>(null);
  const [placeSheet, setPlaceSheet] = useState<string | null>(null);
  const [selected, setSelected] = useState(() =>
    (active?.route.orderedPlaceIds ?? []).filter((id) => places.some((p) => p.id === id)),
  );
  const [route, setRoute] = useState<Route | null>(active?.route || null);
  const [walk, setWalk] = useState<Walk | null>(active);
  const [activeRoutePoint, setActiveRoutePoint] = useState("");
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [auto, setAuto] = useState(false);
  const [skip, setSkip] = useState<string[]>([]);
  const [task, setTask] = useState("");
  const [journal, setJournal] = useState<api.Journal>({ history: [], stamps: [] });
  const [awards, setAwards] = useState<Achievement[]>([]);
  const dismissAward = useCallback(() => setAwards((queue) => queue.slice(1)), []);
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState("");
  const locked = useRef(false);
  const [expired, setExpired] = useState(false);
  const blocked = !!(placeSheet || busy || pending || geoModal || confirmFinish || expired);
  const mapVisible =
    screen === "route" ||
    screen === "walk" ||
    screen === "discoveries" ||
    (screen === "map" && mode === "Карта");
  const visited = (walk?.visited ?? []).filter((id) => selected.includes(id));
  const tracking = !!walk && screen !== "summary" && back !== "summary";
  const walks = journal.history;
  const stamps = Object.fromEntries(journal.stamps.map((s) => [s.placeId, s.firstVisitedAt]));
  const find = (id: string) => places.find((p) => p.id === id);
  const collected = journal.stamps.flatMap((s) => find(s.placeId) ?? []);
  const selectedPlaces = selected.flatMap((id) => find(id) ?? []);
  const nextPlace = selectedPlaces.find((p) => !visited.includes(p.id));
  const allVisited = selected.length > 0 && visited.length === selected.length;
  const filteredPlaces = places.filter(
    (p) => !chosenInterests.length || chosenInterests.includes(p.category.slug),
  );
  const cards = (
    mode === "Избранное" ? places.filter((p) => favorites.includes(p.id)) : filteredPlaces
  ).filter((p) => (p.name + " " + (p.address || "")).toLowerCase().includes(query.trim().toLowerCase()));
  const distance = formatDistance(route?.distanceMeters || 0),
    routeTime = formatDuration(route?.walkingTimeSeconds || 0);
  const total = route?.totalTimeSeconds ?? null;
  const limit = (duration === "30 мин" ? 30 : parseInt(duration) * 60) * 60;
  const makePlan = (): api.Plan => ({
    start: { latitude: origin.latitude, longitude: origin.longitude },
    startSource: startName === "Моя позиция" ? "gps" : "map",
    placeIds: selected,
    timeBudgetMinutes: limit / 60,
  });
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(""), 4000);
      return () => clearTimeout(t);
    }
  }, [toast]);
  useEffect(() => {
    setQuery("");
  }, [mode]);
  async function run(label: string, fn: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(label);
    setToast("");
    try {
      await fn();
    } catch (e) {
      if (e instanceof api.ServerError && e.status === 401 && online) setExpired(true);
      else setToast(e instanceof Error ? e.message : "Повторите попытку");
    } finally {
      locked.current = false;
      setBusy("");
    }
  }
  function save(next: Prefs) {
    localStorage.setItem(key(session), JSON.stringify(next));
    setPrefs(next);
  }
  async function saveProfile(p: AccountProfile) {
    save({ ...prefs, name: p.name, avatar: p.avatar, interests: p.interests });
    setChosenInterests(p.interests);
  }
  function authenticate(email: string, password: string) {
    if (screen === "register" && Array.from(password).length < 15) {
      setToast("Пароль должен содержать минимум 15 символов");
      return;
    }
    void run("Проверяем данные…", async () =>
      switchUser(await api.login(screen === "register", email, password)),
    );
  }
  async function signOut() {
    await run("Выходим…", async () => {
      control("stopGps");
      switchUser(await api.logout(online));
    });
  }
  function openProfile() {
    setScreen("profile");
    void run("Открываем профиль…", async () => {
      setJournal(await api.journal(online));
    });
  }
  function showPassport() {
    void run("Открываем паспорт…", async () => {
      setJournal(await api.journal(online));
      setBack(screen);
      setScreen("passport");
    });
  }
  function toggleInterest(id: string) {
    setChosenInterests(toggle(chosenInterests, id));
  }
  function togglePlace(id: string) {
    if (!selected.includes(id) && selected.length >= 20) {
      setToast("Можно добавить до 20 мест");
      return;
    }
    setSelected(toggle(selected, id));
    setPlaceSheet(null);
    setRoute(null);
  }
  function openMap() {
    setScreen("map");
    setMode("Карта");
  }
  function manual() {
    setGeoModal(false);
    setMode("Карта");
    setPicking(true);
    setScreen("map");
  }
  function locate() {
    setGeoModal(false);
    setPending(true);
    control("gps");
  }
  function cancelGps() {
    setPending(false);
    control("stopGps");
    setGps(null);
    setAuto(false);
  }
  useEffect(() => {
    if (pending) {
      const t = setTimeout(() => {
        cancelGps();
        setToast("GPS недоступен. Выберите старт вручную.");
      }, 16000);
      return () => clearTimeout(t);
    }
  }, [pending]);
  useEffect(() => {
    if (screen === "welcome") cancelGps();
  }, [screen]);
  function plan(suggest: boolean) {
    void run("Строим пеший маршрут…", async () => {
      const result = await api.preview(online, makePlan(), suggest ? chosenInterests : undefined);
      setRoute(result);
      setSelected(result.orderedPlaceIds);
      setActiveRoutePoint("");
      setScreen("route");
    });
  }
  function begin() {
    void run("Начинаем прогулку…", async () => {
      const w = await api.begin(online, makePlan());
      setSkip([]);
      setBack("setup");
      setWalk(w);
      setRoute(w.route);
      setSelected(w.route.orderedPlaceIds);
      setScreen("walk");
    });
  }
  function mark(id: string, automatic = false) {
    if (walk)
      void run("Сохраняем отметку…", async () => {
        const updated = await api.visit(walk, id);
        if (visited.includes(id)) setSkip([...skip, id]);
        if (automatic && updated.visited.includes(id)) setToast("Автоотметка · " + find(id)?.name);
        setWalk(updated);
        if (updated.status === "completed") await showSummary(updated);
      });
  }
  async function showSummary(result: Walk) {
    setWalk(result);
    setConfirmFinish(false);
    cancelGps();
    setScreen("summary");
    const saved = await api.journal(online);
    setJournal(saved);
    const unlocked = newAchievements(places, saved.history, result.id);
    if (unlocked.length) setAwards((queue) => [...queue, ...unlocked]);
  }

  function finishWalk() {
    if (walk)
      void run("Завершаем прогулку…", async () => {
        await showSummary(await api.finish(walk));
      });
  }
  function startNew(target: Screen = "setup") {
    setWalk(null);
    setSelected([]);
    setRoute(null);
    setOrigin(center);
    setStartName("Цветной бульвар");
    setBack("setup");
    setScreen(target);
  }
  function repeat(ids: string[]) {
    if (tracking) return;
    startNew("map");
    setChosenInterests([]);
    setSelected(ids.filter(find));
    setMode("Карта");
  }
  function goBack() {
    if (busy || expired) return;
    if (placeSheet) {
      setPlaceSheet(null);
      return;
    }
    if (confirmFinish) {
      setConfirmFinish(false);
      return;
    }
    if (geoModal) {
      setGeoModal(false);
      return;
    }
    if (pending) {
      cancelGps();
      return;
    }
    if (picking) {
      setPicking(false);
      return;
    }
    switch (screen) {
      case "walk":
        setConfirmFinish(true);
        break;
      case "welcome":
        control("exit");
        break;
      case "passport":
        setScreen(back);
        break;
      case "discoveries":
        setScreen("passport");
        break;
      case "route":
        setScreen("map");
        break;
      case "summary":
        startNew();
        break;
      case "map":
      case "profile":
        setScreen("setup");
        break;
      default:
        setScreen("welcome");
    }
  }
  useEffect(() => {
    const handle: Parameters<typeof api.events.add>[0] = (e) => {
      if (e.type === "back") goBack();
      if (e.type === "notice") setToast(e.data);
      if (e.type === "place" && !blocked && find(e.data)) setPlaceSheet(e.data);
      if (e.type === "pick" && picking && !blocked) {
        setOrigin(e.data);
        setStartName("Точка на карте");
        setPicking(false);
      }
      if (e.type === "gpsError") {
        cancelGps();
        setToast(e.data);
      }
      if (e.type === "gps") {
        const p = e.data;
        setGps(p);
        if (pending) {
          setPending(false);
          if (p.latitude < 57.04 || p.latitude > 57.26 || p.longitude < 65.34 || p.longitude > 65.79) {
            cancelGps();
            setToast("Вы за пределами Тюмени. Укажите старт на карте.");
            manual();
            return;
          }
          setOrigin(p);
          setStartName("Моя позиция");
          setMode("Карта");
          control("focus", p);
        }
      }
    };
    api.events.add(handle);
    return () => {
      api.events.delete(handle);
    };
  });
  const themeSwitch = (
    <button
      className="theme-toggle"
      type="button"
      aria-pressed={theme === "dark"}
      aria-label="Тёмная тема"
      onClick={() => setTheme((current) => (current === "light" ? "dark" : "light"))}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {theme === "dark" ? (
          <path d="M20 15.7A9 9 0 0 1 8.3 4a9 9 0 1 0 11.7 11.7Z" />
        ) : (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4" />
          </>
        )}
      </svg>
      <span>{theme === "dark" ? "Тёмная" : "Светлая"}</span>
    </button>
  );
  return (
    <main className={`app-shell theme-${theme} ${mapVisible ? "with-map" : ""}`}>
      <div className="phone-frame">
        {screen === "welcome" && (
          <div className="screen welcome-screen">
            {themeSwitch}

            <div className="welcome-map">
              <Skyline />
              <div className="welcome-brand">
                <Icon name="compass" size={30} />
              </div>
            </div>
            <section className="welcome-content">
              <span className="eyebrow">Интерактивный путеводитель</span>
              <h1>
                Город ближе,
                <br />
                чем кажется
              </h1>
              <p>Соберите прогулку по интересам и открывайте Тюмень в своём ритме.</p>
              <button className="primary-button" onClick={() => setScreen("setup")}>
                {profile ? "Спланировать прогулку" : "Начать без регистрации"}
                <Icon name="arrow" />
              </button>
              {profile ? (
                <div className="account-links">
                  <button onClick={openProfile}>Мой профиль</button>
                </div>
              ) : (
                <div className="future-actions account-actions">
                  <button onClick={() => setScreen("login")}>Войти</button>
                  <button onClick={() => setScreen("register")}>Зарегистрироваться</button>
                </div>
              )}
            </section>
          </div>
        )}

        {(screen === "login" || screen === "register") && (
          <div className="screen account-screen">
            <AppHeader title="Путеводитель" onBack={() => setScreen("welcome")} />
            <Login
              key={screen}
              register={screen === "register"}
              onLogin={authenticate}
              onSwitch={() => setScreen(screen === "login" ? "register" : "login")}
            />
          </div>
        )}

        {screen === "profile" && profile && (
          <div className="screen account-screen">
            <AppHeader title="Профиль" onBack={() => setScreen("setup")} />
            <ProfilePanel
              places={places}
              passport={showPassport}
              repeat={repeat}
              profile={profile}
              email={profile.email}
              walks={walks}
              interests={interests}
              onSave={saveProfile}
              onSignOut={signOut}
            />
          </div>
        )}

        {screen === "passport" && (
          <div className="screen account-screen">
            <AppHeader title="Паспорт" onBack={() => setScreen(back)} />
            <section className="account-content">
              <span className="eyebrow">
                Тюмень · {collected.length} из {places.length} мест
              </span>
              <h1>Паспорт путешественника</h1>
              {!collected.length && (
                <p>Отметьте место на прогулке. Здесь появятся фото и дата первого посещения.</p>
              )}
              {collected.map((p) => (
                <article className="stamp" key={p.id}>
                  <Photo place={p} />
                  <div>
                    <b>{p.name}</b>
                    <p>Первый визит · {new Date(stamps[p.id]).toLocaleDateString("ru-RU")}</p>
                  </div>
                </article>
              ))}
              {!profile && back !== "setup" && (
                <AchievementList achievements={travelProgress(places, walks).achievements} />
              )}
              <h2>Коллекции</h2>
              <div className="collections">
                {interests.map((i) => (
                  <div key={i.id}>
                    <Icon name={i.icon} />
                    {i.label}
                    <b>
                      {collected.filter((p) => p.category.slug === i.id).length} /{" "}
                      {places.filter((p) => p.category.slug === i.id).length}
                    </b>
                  </div>
                ))}
              </div>
              {collected.length > 0 && (
                <button className="secondary-button" onClick={() => setScreen("discoveries")}>
                  Карта открытий
                </button>
              )}
              {tasks.length > 0 && <h2>Тематические задания</h2>}
              {tasks.map((t, i) => (
                <div className="stamp" key={i}>
                  <div>
                    <b>
                      {t.name} · {t.ids.filter((id) => stamps[id]).length} / {t.ids.length}
                    </b>
                    <p>{t.ids.map((id) => find(id)?.name).join(" · ")}</p>
                    {!tracking && (
                      <button className="link" onClick={() => repeat(t.ids)}>
                        Открыть маршрут →
                      </button>
                    )}
                    <button
                      className="link"
                      onClick={() => save({ ...prefs, tasks: tasks.filter((_, k) => k !== i) })}
                    >
                      Удалить
                    </button>
                  </div>
                </div>
              ))}
              {back === "setup" && !profile && (
                <TravelProgress places={places} walks={walks} repeat={repeat} />
              )}
            </section>
          </div>
        )}
        {screen === "discoveries" && (
          <div className="screen map-screen">
            <AppHeader title="Карта открытий" onBack={() => setScreen("passport")} />
            <NativeMap places={collected} selected={collected.map((p) => p.id)} blocked={blocked} />
          </div>
        )}
        {screen === "setup" && (
          <div className="screen setup-screen">
            <div className="setup-hero">
              {themeSwitch}
              <button
                className="setup-back"
                onClick={() => setScreen("welcome")}
                aria-label="На главную"
              >
                <Icon name="chevron" />
              </button>
              {profile ? (
                <button
                  className="brand-mark account-avatar"
                  onClick={openProfile}
                  aria-label="Открыть профиль"
                >
                  <Avatar profile={profile} />
                </button>
              ) : (
                <div className="brand-mark">
                  <Icon name="compass" size={25} />
                </div>
              )}
              <span className="eyebrow">Тюмень · прогулка без спешки</span>
              <h1>
                Спланируем
                <br />
                прогулку?
              </h1>
              <p>Выберите то, что вам интересно, а мы соберём точки на карте.</p>
            </div>
            <div className="setup-content">
              <div className="section-heading">
                <h2>Что вам интересно?</h2>
                <span>Можно несколько</span>
              </div>
              <div className="interest-grid">
                {interests.map((interest) => {
                  const active = chosenInterests.includes(interest.id);
                  return (
                    <button
                      key={interest.id}
                      className={`interest-chip ${active ? "chip-active" : ""}`}
                      onClick={() => toggleInterest(interest.id)}
                    >
                      <span>
                        <Icon name={interest.icon} />
                      </span>
                      {interest.label}
                      {active && (
                        <i>
                          <Icon name="check" size={12} strokeWidth={2.5} />
                        </i>
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="section-heading time-heading">
                <h2>Сколько времени у вас есть?</h2>
              </div>
              <div className="duration-row">
                {["30 мин", "1 час", "2 часа", "3 часа"].map((item) => (
                  <button
                    key={item}
                    className={duration === item ? "duration-active" : ""}
                    onClick={() => setDuration(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <button
                className="gps-card"
                onClick={() => {
                  setMode("Карта");
                  setScreen("map");
                  setGeoModal(true);
                }}
              >
                <span>
                  <Icon name="location" />
                </span>
                <div>
                  <b>Старт · {startName}</b>
                  <small>По GPS или вручную на карте</small>
                </div>
                <Icon name="chevron" size={18} />
              </button>
              <button className="primary-button setup-cta" onClick={openMap}>
                Начать поиск мест
                <Icon name="arrow" />
              </button>
              <div className="tools">
                <button onClick={showPassport}>Мой паспорт</button>
                <button
                  onClick={() => {
                    save({ ...prefs, interests: chosenInterests, duration });
                    setToast("Время и интересы сохранены");
                  }}
                >
                  Сохранить настройки
                </button>
              </div>
            </div>
          </div>
        )}

        {screen === "map" && (
          <div className="screen map-screen">
            <AppHeader title="Интересные места" onBack={() => setScreen("setup")} />
            {picking ? (
              <div className="tools">
                <b>Укажите старт на карте</b>
                <button onClick={() => setPicking(false)}>Отмена</button>
              </div>
            ) : (
              <>
                <div className="tools tabs">
                  {(["Карта", "Список", "Избранное"] as const).map((x) => (
                    <button key={x} aria-pressed={x === mode} onClick={() => setMode(x)}>
                      {x}
                    </button>
                  ))}
                  <button onClick={() => setGeoModal(true)} aria-label="Изменить старт">
                    <Icon name="location" size={17} />
                  </button>
                </div>
                {mode !== "Избранное" && (
                  <div className="filter-strip">
                    <button
                      className={!chosenInterests.length ? "filter-active" : ""}
                      onClick={() => setChosenInterests([])}
                    >
                      Все места
                    </button>
                    {interests.map((i) => (
                      <button
                        key={i.id}
                        className={chosenInterests.includes(i.id) ? "filter-active" : ""}
                        onClick={() => toggleInterest(i.id)}
                      >
                        {i.label}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
            {mode === "Карта" ? (
              <NativeMap
                places={filteredPlaces}
                selected={selected}
                start={origin}
                gps={gps}
                pick={picking}
                blocked={blocked}
              />
            ) : (
              <div className="catalog">
                <input
                  type="search"
                  className="search"
                  placeholder="Поиск по названию или адресу"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {!cards.length && (
                  <p>
                    {mode === "Избранное"
                      ? "Откройте карточку места и нажмите «В избранное»."
                      : "Снимите часть фильтров или измените запрос."}
                  </p>
                )}
                {mode === "Список" && !selected.length && (
                  <button className="link" onClick={() => plan(true)}>
                    Предложить маршрут на {duration} →
                  </button>
                )}
                {cards.map((p) => (
                  <article className="stamp" key={p.id}>
                    <button className="rowname" onClick={() => setPlaceSheet(p.id)}>
                      <Photo place={p} />
                      <span>
                        {p.name}
                        <small>
                          {visitTime(p)}
                          {gps ? " · " + formatDistance(straight(gps, p)) + " по прямой" : ""}
                        </small>
                      </span>
                    </button>
                    <button
                      className="add"
                      aria-label={(selected.includes(p.id) ? "Убрать " : "Добавить ") + p.name}
                      onClick={() => togglePlace(p.id)}
                    >
                      {selected.includes(p.id) ? "✓" : "+"}
                    </button>
                  </article>
                ))}
              </div>
            )}
            {!picking && (
              <div className="map-bottom">
                <div>
                  <span className="count-badge">{selected.length}</span>
                  <p>
                    <b>
                      {selected.length
                        ? selected.length + " " + placeWord(selected.length)
                        : "Выберите места"}
                    </b>
                    <small>Старт · {startName}</small>
                  </p>
                </div>
                <button
                  className="primary-button"
                  disabled={!selected.length}
                  onClick={() => plan(false)}
                >
                  <Icon name="route" />
                  Построить
                </button>
              </div>
            )}
          </div>
        )}

        {screen === "route" && route && (
          <div className="screen route-screen">
            <AppHeader title="Ваш маршрут" onBack={() => setScreen("map")} />
            <div className="route-map-wrap">
              <NativeMap
                start={origin}
                gps={gps}
                selected={selected}
                places={selectedPlaces}
                route={route}
                blocked={blocked}
              />
              <div className="route-stats">
                <span>
                  <Icon name="route" size={18} />
                  <b>{distance}</b>
                  <small>расстояние</small>
                </span>
                <span>
                  <Icon name="clock" size={18} />
                  <b>{routeTime}</b>
                  <small>в пути</small>
                </span>
              </div>
            </div>
            <section className="route-panel">
              <div className="route-title">
                <div>
                  <span>Маршрут прогулки</span>
                  <h2>
                    {selected.length}{" "}
                    {selected.length === 1
                      ? "точка"
                      : selected.length > 1 && selected.length < 5
                        ? "точки"
                        : "точек"}
                  </h2>
                </div>
                <button onClick={() => setScreen("map")}>+ Добавить места</button>
              </div>
              {selected.length ? (
                <>
                  <div className="route-list">
                    <div className="route-item route-start">
                      <span>
                        <Icon name="location" size={17} />
                      </span>
                      <div>
                        <small>Старт</small>
                        <b>{startName}</b>
                      </div>
                    </div>
                    {selected.map((id, index) => {
                      const place = find(id);
                      if (!place) return null;
                      return (
                        <div
                          key={id}
                          className={`route-item ${activeRoutePoint === id ? "route-item-active" : ""}`}
                        >
                          <span>{index + 1}</span>
                          <button
                            className="stop"
                            onClick={() => {
                              setActiveRoutePoint(id);
                              control("focus", place);
                            }}
                          >
                            <small>{visitTime(place)}</small>
                            <b>{place.name}</b>
                          </button>
                          <button
                            aria-label={"Удалить " + place.name}
                            onClick={() => {
                              togglePlace(id);
                              setScreen("map");
                            }}
                          >
                            <Icon name="trash" size={18} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                  <p className="budget">
                    {total === null
                      ? "Время осмотра известно не для всех мест"
                      : "С осмотром · " +
                        formatDuration(total) +
                        (total > limit ? " — больше, чем " + duration : " · уложитесь в " + duration)}
                    {route.waitingTimeSeconds > 0 && (
                      <>
                        <br />
                        Ожидание открытия · {formatDuration(route.waitingTimeSeconds)}
                      </>
                    )}
                    {route.placeIdsRequiringBooking.length > 0 && (
                      <>
                        <br />
                        Часть мест требует записи
                      </>
                    )}
                    {route.placeIdsWithoutOpeningHours.length > 0 && (
                      <>
                        <br />
                        Уточните часы работы перед выходом
                      </>
                    )}
                  </p>
                  <button className="primary-button route-cta" onClick={begin}>
                    Начать прогулку
                    <Icon name="arrow" />
                  </button>
                  {gps && (
                    <label className="checkrow">
                      <input
                        type="checkbox"
                        checked={auto}
                        onChange={(e) => setAuto(e.target.checked)}
                      />
                      Автоотметка по GPS через {DWELL_SECONDS} с в радиусе {RADIUS_METERS} м
                    </label>
                  )}
                  <div className="tools">
                    <button
                      onClick={() =>
                        control("share", {
                          text:
                            "Прогулка по Тюмени · " +
                            selectedPlaces.map((p) => p.name).join(" → ") +
                            " · " +
                            distance +
                            " · " +
                            routeTime,
                        })
                      }
                    >
                      Поделиться маршрутом
                    </button>
                  </div>
                  <details>
                    <summary>Создать тематическое задание</summary>
                    <form
                      className="account-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!task.trim()) return;
                        save({
                          ...prefs,
                          tasks: [...tasks, { name: task.trim(), ids: selected }],
                        });
                        setTask("");
                        setToast("Задание добавлено в паспорт");
                      }}
                    >
                      <label>
                        Посетить все места маршрута
                        <input
                          required
                          maxLength={54}
                          value={task}
                          placeholder="Название задания"
                          onChange={(e) => setTask(e.target.value)}
                        />
                      </label>
                      <button className="secondary-button">Сохранить задание</button>
                    </form>
                  </details>
                </>
              ) : (
                <div className="empty-state">
                  <span>
                    <Icon name="map" size={28} />
                  </span>
                  <h3>Маршрут пока пуст</h3>
                  <p>Вернитесь на карту и добавьте хотя бы одно интересное место.</p>
                  <button className="secondary-button" onClick={() => setScreen("map")}>
                    Выбрать места
                  </button>
                </div>
              )}
            </section>
          </div>
        )}
        {screen === "walk" && (
          <div className="screen walk-screen">
            <div className="walk-top">
              <button aria-label="Завершить" onClick={() => setConfirmFinish(true)}>
                <Icon name="close" />
              </button>
              <span>Маршрут активен</span>
              <button className="pass" onClick={showPassport}>
                Паспорт
              </button>
            </div>
            <NativeMap
              places={selectedPlaces}
              selected={selected.filter((id) => !visited.includes(id))}
              start={origin}
              gps={gps}
              // A restored route may still lead to an unpublished stop.
              route={route?.orderedPlaceIds.length === selected.length ? route : null}
              walk
              blocked={blocked}
            />
            <section className="navigation-card">
              <div className="next-label">
                <span>
                  {!selected.length
                    ? "Каталог обновлён"
                    : allVisited
                      ? "Маршрут пройден"
                      : "Следующая точка"}
                </span>
                <b>
                  {visited.length} из {selected.length} посещено
                </b>
              </div>
              {nextPlace ? (
                <div className="next-place">
                  <span className="direction-icon">
                    <Icon name="arrow" size={26} />
                  </span>
                  <div>
                    <h2>{nextPlace.name}</h2>
                    <p>
                      {gps ? formatDistance(straight(gps, nextPlace)) + " от вас по прямой · " : ""}
                      Осмотр {visitTime(nextPlace)}
                    </p>
                    {auto &&
                      (nextPlace.minGpsDwellSeconds &&
                      !nextPlace.coordinatesApproximate &&
                      !skip.includes(nextPlace.id) ? (
                        <AutoVisitStatus
                          key={nextPlace.id}
                          place={nextPlace}
                          blocked={blocked}
                          onVisit={() => mark(nextPlace.id, true)}
                        />
                      ) : (
                        <p>Ручная отметка</p>
                      ))}
                  </div>
                </div>
              ) : (
                <h2>
                  {selected.length ? "Все точки посещены" : "В маршруте не осталось доступных мест"}
                </h2>
              )}
              <div className="progress-track">
                <span style={{ width: (visited.length / Math.max(1, selected.length)) * 100 + "%" }} />
              </div>
              {nextPlace && (
                <button className="primary-button" onClick={() => mark(nextPlace.id)}>
                  <Icon name="check" />
                  Отметить как посещённое
                </button>
              )}
              <div className="undo">
                {visited.map((id) => (
                  <button key={id} onClick={() => mark(id)}>
                    ↶ Отменить · {places.find((p) => p.id === id)?.name}
                  </button>
                ))}
              </div>
              <button
                className={allVisited ? "primary-button" : "text-button"}
                onClick={() => setConfirmFinish(true)}
              >
                Завершить прогулку
              </button>
            </section>
            {confirmFinish && (
              <div className="modal-backdrop">
                <div className="confirm-modal">
                  <span className="modal-icon">
                    <Icon name="route" size={25} />
                  </span>
                  <h2>Завершить прогулку?</h2>
                  <p>
                    Мы сохраним текущий результат: посещено {visited.length} из {selected.length} мест.
                  </p>
                  <button className="primary-button" onClick={finishWalk}>
                    Да, завершить
                  </button>
                  <button className="secondary-button" onClick={() => setConfirmFinish(false)}>
                    Продолжить прогулку
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {screen === "summary" && (
          <div className="screen summary-screen">
            <div className="summary-scroll">
              <div className="summary-hero">
                <div className="finish-art">
                  <span className="finish-ring ring-one" />
                  <span className="finish-ring ring-two" />
                  <span className="finish-pin">
                    <Icon name="check" size={32} />
                  </span>
                </div>
                <span className="eyebrow">Маршрут завершён</span>
                <h1>
                  Прогулка
                  <br />
                  завершена!
                </h1>
                <p>{allVisited ? "Вы посетили все места маршрута" : "Прогулка завершена досрочно"}</p>
              </div>
              <div className="summary-content">
                <div className="summary-stats">
                  <div>
                    <b>{visited.length}</b>
                    <span>{placeWord(visited.length)}</span>
                  </div>
                  <div>
                    <b>{distance}</b>
                    <span>по плану</span>
                  </div>
                  <div>
                    <b>{routeTime}</b>
                    <span>расчётное время</span>
                  </div>
                </div>
                <button className="link" onClick={showPassport}>
                  Открыть паспорт →
                </button>
                <h3>Посещённые места</h3>
                <div className="visited-list">
                  {visited.map((id) => {
                    const place = find(id);
                    if (!place) return null;
                    return (
                      <div key={id}>
                        <Photo place={place} />
                        <p>
                          <b>{place.name}</b>
                          <small>{place.category.name}</small>
                        </p>
                        <i>
                          <Icon name="check" size={15} />
                        </i>
                      </div>
                    );
                  })}
                  {!visited.length && <div className="summary-empty">Нет отмеченных мест</div>}
                </div>
              </div>
            </div>
            <div className="summary-actions">
              <button className="secondary-button" onClick={() => startNew("welcome")}>
                На главную
              </button>
              <button className="primary-button" onClick={() => startNew()}>
                Новая прогулка
                <Icon name="arrow" />
              </button>
            </div>
          </div>
        )}

        {geoModal && (
          <div className="modal-backdrop">
            <div className="confirm-modal geo-modal">
              <span className="modal-icon">
                <Icon name="location" size={25} />
              </span>
              <h2>Где начнём прогулку?</h2>
              <p>
                GPS покажет расстояния и ваше положение на карте.{" "}
                {online && "При расчёте маршрута старт передаётся серверу."}
              </p>
              <button className="primary-button" onClick={locate}>
                Разрешить геолокацию
              </button>
              <button
                className="secondary-button"
                onClick={() => {
                  control("stopGps");
                  setGps(null);
                  setAuto(false);
                  manual();
                }}
              >
                Выбрать вручную на карте
              </button>
              <button className="text-button" onClick={() => setGeoModal(false)}>
                Оставить старт · {startName}
              </button>
            </div>
          </div>
        )}
        {placeSheet && find(placeSheet) && (
          <PlaceSheet
            place={find(placeSheet)!}
            fav={favorites.includes(placeSheet)}
            star={() => save({ ...prefs, favorites: toggle(favorites, placeSheet) })}
            gps={gps}
            added={selected.includes(placeSheet)}
            close={() => setPlaceSheet(null)}
            toggle={screen === "map" ? () => togglePlace(placeSheet) : undefined}
          />
        )}
        {(busy || pending) && (
          <div className="modal-backdrop waiting">
            <div className="confirm-modal" role="status">
              {pending ? "Определяем местоположение…" : busy}
              {pending && (
                <button className="text-button" onClick={cancelGps}>
                  Отмена
                </button>
              )}
            </div>
          </div>
        )}
        {expired && (
          <div className="modal-backdrop">
            <div className="confirm-modal">
              <h2>Сессия истекла</h2>
              <p>Войдите на сервер повторно, чтобы восстановить прогулку.</p>
              <button className="primary-button" onClick={signOut}>
                К началу
              </button>
            </div>
          </div>
        )}
        {toast && <div className="toast">{toast}</div>}
        {awards.length > 0 && !blocked && !toast && (
          <AchievementNotice key={awards[0].id} award={awards[0]} dismiss={dismissAward} />
        )}
      </div>
    </main>
  );
}

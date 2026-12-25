import { useState } from "react";
import { Icon, type IconName, formatDistance, formatDuration } from "./ui";
import type { Place, SavedWalk } from "./api";
export type AccountProfile = {
  email: string;

  name: string;
  interests: string[];
  avatar: string | null;
};
async function makeAvatar(file: File): Promise<string> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) {
    throw new Error("Выберите фото JPG, PNG или WebP размером до 8 МБ.");
  }
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 144;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Не удалось обработать фото.");
    const side = Math.min(image.width, image.height);
    context.drawImage(
      image,
      (image.width - side) / 2,
      (image.height - side) / 2,
      side,
      side,
      0,
      0,
      144,
      144,
    );
    return canvas.toDataURL("image/jpeg", 0.84);
  } finally {
    image.close();
  }
}

export function Avatar({ profile }: { profile: AccountProfile }) {
  return profile.avatar ? (
    <img className="account-avatar-img" src={profile.avatar} alt="" />
  ) : (
    <span aria-hidden="true">{Array.from(profile.name)[0]?.toLocaleUpperCase("ru") || "П"}</span>
  );
}

type ProfilePanelProps = {
  profile: AccountProfile;
  places: Place[];
  email: string;
  passport: () => void;
  repeat: (ids: string[]) => void;
  walks: SavedWalk[];
  interests: { id: string; label: string }[];
  onSave: (profile: AccountProfile) => Promise<void>;
  onSignOut: () => Promise<void>;
};

export function ProfilePanel(props: ProfilePanelProps) {
  const { profile, email, walks, interests, onSave, onSignOut } = props;
  const [draft, setDraft] = useState<AccountProfile | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  async function run(action: () => Promise<void>) {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить изменения.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="account-content">
      <h1>{draft ? "Настройки профиля" : "Мой профиль"}</h1>
      <p>{draft ? "Имя, фотография и интересы для новых прогулок." : "Паспорт путешественника"}</p>
      {message && (
        <p className="account-note" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="account-error" role="alert">
          {error}
        </p>
      )}
      {draft ? (
        <form
          className="account-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (busy) return;
            if (!draft.name.trim()) return setError("Введите имя.");
            void run(async () => {
              await onSave({ ...draft, name: draft.name.trim() });
              setDraft(null);
              setMessage("Профиль сохранён.");
            });
          }}
        >
          <div className="account-profile-card">
            <div className="account-avatar">
              <Avatar profile={draft} />
            </div>
            <div>
              <label>
                Фотография
                <input
                  className="avatar-upload"
                  aria-label="Загрузить фотографию"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={busy}
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    setBusy(true);
                    setError("");
                    try {
                      const avatar = await makeAvatar(file);
                      setDraft((prev) => prev && { ...prev, avatar });
                    } catch (error) {
                      setError(error instanceof Error ? error.message : "Не удалось открыть фото.");
                    } finally {
                      setBusy(false);
                    }
                  }}
                />
              </label>
              {draft.avatar && (
                <button
                  className="account-inline"
                  type="button"
                  disabled={busy}
                  onClick={() => setDraft({ ...draft, avatar: null })}
                >
                  Удалить фото
                </button>
              )}
            </div>
          </div>
          <label>
            Имя
            <input
              value={draft.name}
              maxLength={70}
              onChange={(event) => setDraft({ ...draft, name: event.target.value })}
              required
            />
          </label>
          <label>
            Электронная почта
            <input type="email" required value={draft.email} readOnly />
          </label>
          <p>Имя, фото и интересы сохраняются на этом устройстве.</p>
          <fieldset>
            <legend>Интересы</legend>
            <div className="account-interest-grid">
              {interests.map((interest) => {
                const selected = draft.interests.includes(interest.id);
                return (
                  <button
                    key={interest.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        interests: selected
                          ? draft.interests.filter((id) => id !== interest.id)
                          : [...draft.interests, interest.id],
                      })
                    }
                  >
                    {interest.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <button className="primary-button" disabled={busy}>
            {busy ? "Подождите…" : "Сохранить изменения"}
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={busy}
            onClick={() => {
              setError("");
              setDraft(null);
            }}
          >
            Отмена
          </button>
        </form>
      ) : (
        <>
          <div className="account-profile-card">
            <div className="account-avatar">
              <Avatar profile={profile} />
            </div>
            <div>
              <h2>{profile.name}</h2>
              <p>{email}</p>
            </div>
          </div>
          <button
            className="secondary-button"
            onClick={() => {
              setMessage("");
              setDraft(profile);
            }}
            disabled={busy}
          >
            Настроить профиль
          </button>
          <button className="primary-button" onClick={props.passport}>
            Паспорт путешественника
          </button>
          <TravelProgress places={props.places} walks={walks} repeat={props.repeat} />
          <button
            className="account-inline"
            disabled={busy}
            onClick={() => {
              void run(onSignOut);
            }}
          >
            Выйти из аккаунта
          </button>
        </>
      )}
    </section>
  );
}

export function TravelProgress({
  places,
  walks,
  repeat,
}: {
  places: Place[];
  walks: SavedWalk[];
  repeat: (ids: string[]) => void;
}) {
  const fullyWalked = walks.filter(
    (walk) => walk.stops.length > 0 && walk.visited.length === walk.stops.length,
  );
  const visitedIds = new Set(walks.flatMap((walk) => walk.visited));
  const distance = fullyWalked.reduce((sum, walk) => sum + walk.distanceMeters, 0);
  const duration = fullyWalked.reduce((sum, walk) => sum + walk.walkingTimeSeconds, 0);
  const parkCount = places.filter(
    (place) => place.category.slug === "parks" && visitedIds.has(place.id),
  ).length;
  const metrics = [
    { label: "Пройдено полностью", value: fullyWalked.length },
    { label: "Уникальных мест", value: visitedIds.size },
    { label: "Длина маршрутов", value: formatDistance(distance) },
    { label: "Расчётное время", value: duration ? formatDuration(duration) : "0 мин" },
  ];
  const achievements = [
    {
      title: "Первые шаги",
      description: "Пройдите один маршрут целиком",
      count: fullyWalked.length,
      goal: 1,
      icon: "route",
    },
    {
      title: "Городской исследователь",
      description: "Посетите пять разных мест",
      count: visitedIds.size,
      goal: 5,
      icon: "pin",
    },
    {
      title: "Зелёный маршрут",
      description: "Посетите три разных места из категории «Парки и природа»",
      count: parkCount,
      goal: 3,
      icon: "leaf",
    },
    {
      title: "Три прогулки",
      description: "Пройдите три маршрута целиком",
      count: fullyWalked.length,
      goal: 3,
      icon: "spark",
    },
  ] satisfies { title: string; description: string; count: number; goal: number; icon: IconName }[];
  const unlocked = achievements.filter((item) => item.count >= item.goal).length;

  return (
    <>
      <section className="account-history" aria-labelledby="walk-statistics">
        <h2 id="walk-statistics">Статистика маршрутов</h2>
        <dl className="grid grid-cols-2 gap-2">
          {metrics.map(({ label, value }) => (
            <div key={label} className="profile-metric flex flex-col-reverse rounded-xl px-3 py-2">
              <dt className="profile-metric-label text-[11px] leading-snug">{label}</dt>
              <dd className="text-lg font-extrabold">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2">Длина и время рассчитаны для маршрутов, где отмечены все точки.</p>
      </section>
      <section className="account-history" aria-labelledby="walk-achievements">
        <div className="flex items-start justify-between gap-2">
          <h2 id="walk-achievements">Достижения</h2>
          <span className="achievement-count rounded-full px-2.5 py-0.5 text-xs font-bold">
            {unlocked} из {achievements.length}
          </span>
        </div>
        <div className="grid gap-2">
          {achievements.map(({ title, description, count, goal, icon }) => {
            const earned = count >= goal;
            const progress = Math.min(count, goal);
            return (
              <div
                key={title}
                className={
                  "achievement-row flex gap-2 rounded-xl p-2" + (earned ? " achievement-earned" : "")
                }
              >
                <span
                  className="achievement-icon grid size-8 shrink-0 place-items-center rounded-lg"
                  aria-hidden="true"
                >
                  <Icon name={earned ? "check" : icon} size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-bold">{title}</h3>
                  <p>{description}</p>
                  <progress
                    className="achievement-progress mt-1 h-1.5 w-full align-middle"
                    value={progress}
                    max={goal}
                    aria-label={title}
                  />
                  <div className="achievement-progress-label text-[11px] font-bold">
                    {earned ? "Получено" : `Прогресс: ${progress} из ${goal}`}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
      <section className="account-history" aria-labelledby="walk-history">
        <h2 id="walk-history">История прогулок</h2>
        {walks.length === 0 ? (
          <p>Здесь появятся завершённые прогулки.</p>
        ) : (
          <ul>
            {walks.map((walk) => (
              <li key={walk.id}>
                <div className="flex flex-wrap justify-between gap-x-2">
                  <time dateTime={walk.completedAt} className="font-bold">
                    {new Date(walk.completedAt).toLocaleDateString("ru")}
                  </time>
                  <span>
                    {walk.visited.length} из {walk.stops.length} точек
                  </span>
                </div>
                <p>
                  {walk.visited
                    .map((id) => places.find((place) => place.id === id)?.name)
                    .filter(Boolean)
                    .join(" · ") || "Нет отмеченных мест"}
                </p>
                <p>
                  {formatDistance(walk.distanceMeters)} · {formatDuration(walk.walkingTimeSeconds)} по
                  плану
                </p>
                <button className="link" onClick={() => repeat(walk.stops)}>
                  Повторить маршрут →
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

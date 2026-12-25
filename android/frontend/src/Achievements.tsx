import { useEffect } from "react";
import { Photo } from "./Components";
import { Icon } from "./ui";
import type { Achievement } from "./progress";

function AwardPhoto({ award }: { award: Achievement }) {
  const earned = award.count >= award.goal;
  return (
    <span className="award-photo" data-award={award.id} aria-hidden="true">
      {award.photo ? <Photo place={award.photo} large /> : <Icon name={award.icon} />}
      <span className="award-seal">
        <Icon name={earned ? "check" : award.icon} size={15} strokeWidth={2.5} />
      </span>
    </span>
  );
}

export function AchievementList({ achievements }: { achievements: Achievement[] }) {
  const unlocked = achievements.filter((item) => item.count >= item.goal).length;
  return (
    <section className="account-history" aria-labelledby="walk-achievements">
      <div className="flex items-start justify-between gap-2">
        <h2 id="walk-achievements">Достижения</h2>
        <span className="achievement-count rounded-full px-2.5 py-0.5 text-xs font-bold">
          {unlocked} из {achievements.length}
        </span>
      </div>
      <div className="grid gap-2">
        {achievements.map((award) => {
          const { id, title, description, count, goal } = award;
          const earned = count >= goal;
          const progress = Math.min(count, goal);
          return (
            <article key={id} className={"achievement-row" + (earned ? " achievement-earned" : "")}>
              <AwardPhoto award={award} />
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-extrabold">{title}</h3>
                <p>{description}</p>
                <progress
                  className="achievement-progress mt-1 h-1.5 w-full align-middle"
                  value={progress}
                  max={goal}
                  aria-label={title}
                />
                <div className="achievement-progress-label text-[11px] font-bold">
                  {earned ? "Получено" : `${progress} из ${goal}`}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

export function AchievementNotice({ award, dismiss }: { award: Achievement; dismiss: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(dismiss, 4500);
    return () => window.clearTimeout(timer);
  }, [dismiss]);
  return (
    <aside className="award-notice">
      <AwardPhoto award={award} />
      <div role="status" aria-atomic="true">
        <span>
          <Icon name="spark" size={14} />
          Новое достижение
        </span>
        <strong>{award.title}</strong>
      </div>
      <button type="button" aria-label="Закрыть уведомление" onClick={dismiss}>
        <Icon name="close" size={18} />
      </button>
    </aside>
  );
}

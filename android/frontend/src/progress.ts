import type { Place, SavedWalk } from "./api";
import type { IconName } from "./ui";

export type Achievement = {
  id: string;
  title: string;
  description: string;
  count: number;
  goal: number;
  icon: IconName;
  photo?: Place;
};

export function travelProgress(places: Place[], walks: SavedWalk[]) {
  const photos = new Map(places.map((place) => [place.id, place]));
  const fullyWalked = walks.filter(
    (walk) => walk.stops.length > 0 && walk.visited.length === walk.stops.length,
  );
  const visitedIds = new Set(walks.flatMap((walk) => walk.visited));
  const distance = fullyWalked.reduce((sum, walk) => sum + walk.distanceMeters, 0);
  const duration = fullyWalked.reduce((sum, walk) => sum + walk.walkingTimeSeconds, 0);
  const parkCount = places.filter(
    (place) => place.category.slug === "parks" && visitedIds.has(place.id),
  ).length;
  const achievements = [
    {
      title: "Первые шаги",
      description: "Пройдите один маршрут целиком",
      count: fullyWalked.length,
      goal: 1,
      id: "first",
      icon: "route",
      photo: photos.get("b09811c8-051a-5f63-b8b9-2340e7f42971"),
    },
    {
      title: "Городской исследователь",
      description: "Посетите пять разных мест",
      count: visitedIds.size,
      goal: 5,
      id: "explorer",
      icon: "pin",
      photo: photos.get("35e26ccc-a862-4508-a9e1-9aeebe28f427"),
    },
    {
      title: "Зелёный маршрут",
      description: "Посетите три разных места из категории «Парки и природа»",
      count: parkCount,
      goal: 3,
      id: "green",
      icon: "leaf",
      photo: photos.get("eb97b7cb-cfda-5137-b5be-baa74077448b"),
    },
    {
      title: "Три прогулки",
      description: "Пройдите три маршрута целиком",
      count: fullyWalked.length,
      goal: 3,
      id: "three",
      icon: "spark",
      photo: photos.get("71a80dca-528d-446d-bb07-5b3e8b9cfb8e"),
    },
  ] satisfies Achievement[];
  return { achievements, fullyWalked, visitedIds, distance, duration };
}

// Exclude only the walk that just finished. Older awards never replay after an update or login.
export function newAchievements(places: Place[], history: SavedWalk[], walkId: string) {
  const previous = travelProgress(
    places,
    history.filter((w) => w.id !== walkId),
  );
  const earned = new Set(previous.achievements.filter((a) => a.count >= a.goal).map((a) => a.id));
  return travelProgress(places, history).achievements.filter(
    (a) => a.count >= a.goal && !earned.has(a.id),
  );
}

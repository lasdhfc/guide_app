import type { Pool } from 'pg';

type Category = {
  slug: string;
  name: string;
};

type Place = {
  id: string;
  name: string;
  summary: string;
  address: string | null;
  imageKey: string | null;
  avgVisitDurationSeconds: number | null;
  minGpsDwellSeconds: number | null;
  opensAt: string | null;
  closesAt: string | null;
  isOpen24h: boolean;
  openWeekdays: number[];
  openingHoursNote: string | null;
  requiresBooking: boolean;
  coordinatesApproximate: boolean;
  timeZone: string;
  latitude: number;
  longitude: number;
  category: Category;
};

const city = 'tyumen';

const publishedPlaces = `
  SELECT p.id, p.name, p.summary, p.address, p.image_key AS "imageKey",
         p.avg_visit_duration_s AS "avgVisitDurationSeconds",
         p.min_gps_dwell_s AS "minGpsDwellSeconds",
         p.opens_at::text AS "opensAt", p.closes_at::text AS "closesAt",
         p.is_open_24h AS "isOpen24h", p.open_weekdays AS "openWeekdays",
         p.opening_hours_note AS "openingHoursNote", p.requires_booking AS "requiresBooking",
         p.coordinates_approximate AS "coordinatesApproximate", city.time_zone AS "timeZone",
         p.latitude, p.longitude,
         json_build_object('slug', category.slug, 'name', category.name) AS category
  FROM places AS p
  JOIN cities AS city ON city.id = p.city_id
  JOIN categories AS category ON category.id = p.category_id
  WHERE city.slug = $1 AND p.is_published
`;

export async function listCategories(db: Pool): Promise<Category[]> {
  const result = await db.query<Category>('SELECT slug, name FROM categories ORDER BY name, slug');
  return result.rows;
}

export async function listPlaces(db: Pool, categories?: string[]): Promise<Place[]> {
  const result = await db.query<Place>(`
    ${publishedPlaces}
    AND ($2::text[] IS NULL OR category.slug = ANY($2::text[]))
    ORDER BY p.name, p.id
  `, [city, categories ?? null]);
  return result.rows;
}

export async function findPlace(db: Pool, id: string): Promise<Place | undefined> {
  const result = await db.query<Place>(`
    ${publishedPlaces}
    AND p.id = $2
  `, [city, id]);
  return result.rows[0];
}

export async function findPlaces(db: Pool, ids: string[]): Promise<Place[]> {
  const result = await db.query<Place>(`
    ${publishedPlaces}
    AND p.id = ANY($2::uuid[])
  `, [city, ids]);
  return result.rows;
}

BEGIN;

INSERT INTO cities (slug, name, time_zone)
VALUES ('tyumen', 'Тюмень', 'Asia/Yekaterinburg')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO categories (slug, name) VALUES
    ('architecture', 'Архитектура'),
    ('history', 'История'),
    ('museums', 'Музеи'),
    ('parks', 'Парки и природа'),
    ('monuments', 'Памятники'),
    ('unusual', 'Необычные места')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO places (id, city_id, category_id, name, summary, address, latitude, longitude, avg_visit_duration_s, is_published)
SELECT sample.id::uuid, city.id, category.id, sample.name, sample.summary, sample.address,
       sample.latitude, sample.longitude, sample.avg_visit_duration_s, true
FROM (VALUES
    ('a88959e5-5ced-4bb3-9e90-d5dd3c877780', 'architecture', 'Дом Машарова',
     'Нарядный особняк конца XIX века и памятник каменной архитектуры Тюмени.',
     'ул. Ленина, 24', 57.1580317, 65.5264521, 1500),
    ('35e26ccc-a862-4508-a9e1-9aeebe28f427', 'unusual', 'Мост Влюблённых',
     'Пешеходный вантовый мост через Туру с видом на набережную.',
     'Историческая площадь', 57.1641852, 65.5219269, 1050),
    ('71a80dca-528d-446d-bb07-5b3e8b9cfb8e', 'parks', 'Набережная Туры',
     'Многоуровневая прогулочная набережная с видами на реку и старую Тюмень.',
     'ул. Республики, 4', 57.16218, 65.52614, 2100)
) AS sample(id, category_slug, name, summary, address, latitude, longitude, avg_visit_duration_s)
JOIN cities AS city ON city.slug = 'tyumen'
JOIN categories AS category ON category.slug = sample.category_slug
ON CONFLICT (id) DO UPDATE SET avg_visit_duration_s = EXCLUDED.avg_visit_duration_s
WHERE places.avg_visit_duration_s IS NULL;

COMMIT;

# Бэкенд интерактивного путеводителя по Тюмени

Бэкенд MVP-lite отдаёт каталог и рассчитывает пешие маршруты. Сервер работает на Node.js, TypeScript, Fastify и PostgreSQL. Пеший граф обслуживает отдельный процесс GraphHopper.

## Локальный запуск

Нужны Node.js 22 или новее и доступ к PostgreSQL. Из каталога `backend` выполните команды ниже. Укажите строку подключения к своей пустой базе в `DATABASE_URL`.

```bash
npm ci
export DATABASE_URL='postgresql://localhost/guide_app'
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/001_catalog.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/002_place_visit_duration.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/003_place_opening_hours.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/demo_tyumen.sql
npm run build
npm start
```

Миграции применяются по порядку, каждую выполняют один раз. Если база уже на миграции `002`, примените `003`. `db/demo_tyumen.sql` добавляет шесть категорий и три тестовые точки из Figma. Для итогового каталога команда заполняет `cities`, `categories` и `places` своими данными. Место появится в API после установки `is_published = true`. Поля `address`, `image_key` и `avg_visit_duration_s` допускают пустое значение. Время осмотра вводится в секундах.

Часы работы в `places` указываются по местному времени города. Формат поддерживает один ежедневный интервал.

| Режим | `is_open_24h` | `opens_at` | `closes_at` |
| --- | --- | --- | --- |
| Открыто с 10 до 18 | `false` | `10:00` | `18:00` |
| Открыто через полночь | `false` | `22:00` | `02:00` |
| Круглосуточно | `true` | `NULL` | `NULL` |
| Время работы неизвестно | `false` | `NULL` | `NULL` |

Для тестовых мест часы работы нужно заполнить после проверки данных.

## API

- `GET /health` проверяет доступность каталога в PostgreSQL.
- `GET /api/v1/categories` возвращает категории и их стабильные ключи `slug`.
- `GET /api/v1/places` возвращает опубликованные места Тюмени. Повторите `category` для выбора нескольких категорий.
- `GET /api/v1/places/{id}` возвращает карточку по UUID. Неизвестное или скрытое место возвращает `404`.
- `POST /api/v1/routes/preview` рассчитывает порядок посещения, линию, расстояние и пешее время для стартовой позиции и списка мест.
- `GET /openapi.json` возвращает контракт API, сгенерированный из схем маршрутов.
- `GET /demo/` открывает браузерную карту для проверки каталога и расчёта.

```bash
curl 'http://127.0.0.1:3000/api/v1/places?category=architecture&category=parks'
```

Сервер по умолчанию слушает `127.0.0.1:3000`. Переменные `HOST` и `PORT` меняют адрес и порт. Android Emulator обращается к этому адресу компьютера через `http://10.0.2.2:3000`. Для локального HTTP нужна отладочная конфигурация Android-клиента. [Сеть Android Emulator](https://developer.android.com/studio/run/emulator-networking-address)

## Расчёт маршрута через API путеводителя

Перед запуском расчёта поднимите GraphHopper. API обращается к `http://127.0.0.1:8989` по умолчанию. Переменная `GRAPHHOPPER_URL` меняет адрес движка.

```bash
curl -fsS 'http://127.0.0.1:3000/api/v1/routes/preview' \
  -H 'Content-Type: application/json' \
  --data '{
    "start": {"latitude": 57.15109, "longitude": 65.53663},
    "placeIds": [
      "71a80dca-528d-446d-bb07-5b3e8b9cfb8e",
      "35e26ccc-a862-4508-a9e1-9aeebe28f427",
      "a88959e5-5ced-4bb3-9e90-d5dd3c877780"
    ]
  }'
```

Ответ содержит `orderedPlaceIds`, `distanceMeters` и GeoJSON `geometry`. Координаты геометрии идут в порядке `[долгота, широта]`. `walkingTimeSeconds` — ходьба, `visitTimeSeconds` — известное время осмотра, `waitingTimeSeconds` — ожидание открытия. `totalTimeSeconds` складывает эти оценки, если время осмотра задано для всех мест. Иначе API возвращает `null` для общего времени и указывает эти места в `placeIdsWithoutVisitTime`. Места с неизвестными часами перечисляются в `placeIdsWithoutOpeningHours`, их время работы не ограничивает расчёт.

Запрос принимает от 1 до 20 опубликованных мест Тюмени. Опциональное поле `startAt` задаёт время выхода в ISO 8601 с часовым поясом. По умолчанию используется время запроса. Для 10 точек или меньше API выбирает порядок, позволяющий раньше всего закончить прогулку. Для более длинных списков он на каждом шаге выбирает место, осмотр которого можно закончить раньше остальных. Если осмотр не помещается до закрытия, к маршруту добавляется ожидание следующего открытия. Удаление точки пересчитывается тем же запросом с обновлённым списком.

`400` означает неверные данные запроса, `404` — отсутствующее или скрытое место, `422` — невозможность построить путь, `503` — недоступность маршрутизатора.

## Карта для проверки

Откройте [карту Тюмени](http://127.0.0.1:3000/demo/) после запуска API и GraphHopper. Демо строит маршрут от Цветного бульвара через первые три места каталога. Нажмите на метку или карточку, затем на «Построить маршрут», чтобы проверить новый набор точек. Подложка использует [онлайн-тайлы OpenStreetMap](https://operations.osmfoundation.org/policies/tiles/).

Для первого релиза достаточно проверять ежедневные часы работы. Выходные, праздничные исключения и сеансы экскурсий можно добавить после выбора источника расписания.

## Пешая маршрутизация в Тюмени

GraphHopper 11.1 запускается отдельным локальным сервисом на `127.0.0.1:8989`. В `routing/graphhopper.yml` настроен профиль `foot`. Выгрузка Тюменской области покрывает город и окрестности. Данные и индекс маршрутизации хранятся в `routing/.local/`. Для запуска нужна Java 17 или новее. [GraphHopper 11.1](https://github.com/graphhopper/graphhopper/blob/11.1/README.md) · [Источник выгрузки](https://download.openstreetmap.fr/extracts/russia/ural_federal_district/)

Команды выполняются из каталога `backend`.

```bash
mkdir -p routing/.local
curl -fL 'https://download.openstreetmap.fr/extracts/russia/ural_federal_district/tyumen_oblast-latest.osm.pbf' \
  -o routing/.local/tyumen-oblast.osm.pbf
curl -fL 'https://repo.maven.apache.org/maven2/com/graphhopper/graphhopper-web/11.1/graphhopper-web-11.1.jar' \
  -o routing/.local/graphhopper-web-11.1.jar
java -Xmx2g -jar routing/.local/graphhopper-web-11.1.jar server routing/graphhopper.yml
```

Первый запуск импортирует PBF и строит индекс. При обновлении выгрузки задайте новую папку `graph.location` перед запуском. GraphHopper использует уже построенный индекс при повторных запусках.

Этим запросом можно проверить маршрут через три места из каталога.

```bash
curl -fsSG 'http://127.0.0.1:8989/route' \
  --data-urlencode 'profile=foot' \
  --data-urlencode 'point=57.1580317,65.5264521' \
  --data-urlencode 'point=57.1641852,65.5219269' \
  --data-urlencode 'point=57.16218,65.52614' \
  --data-urlencode 'points_encoded=false' \
  --data-urlencode 'locale=ru'
```

В ответе GraphHopper `paths[0]` содержит расстояние в метрах, время в миллисекундах и линию маршрута. Этот пример передаёт точки в заданном порядке для проверки самого движка. Данные карты © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).

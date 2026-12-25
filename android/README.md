# Путеводитель по Тюмени для Android

Автономный MVP хранит карту Тюмени, каталог мест и пеший граф в APK, учётные записи, активные прогулки и отметки посещений — в локальной SQLite. Места выбираются с карты или списка. Маршрут учитывает время ходьбы, осмотра и часы работы. Подложка, названия улиц, маршруты и каталог работают без подключения к интернету. Аккаунты привязаны к устройству, почта используется как идентификатор. Автоподбор мест по доступному времени запланирован на релиз 2.

## Запуск

1. Откройте папку `android` в Android Studio. Проект собирается с Android SDK 36 и JDK 17 или новее. Для запуска нужно устройство с Android 8 или новее.
2. Запустите сборку `debug` на эмуляторе или устройстве. Можно отключить Wi-Fi и мобильный интернет.
3. Зарегистрируйтесь по почте с паролем от 15 символов. В дальнейшем используйте тот же пароль для входа.
4. Выберите геопозицию или нажмите «Старт на карте» и укажите точку в Тюмени, затем выберите места и постройте маршрут.
5. Начните прогулку, отмечайте посещения и проверьте паспорт путешественника.

APK можно собрать командой `./gradlew :app:assembleDebug`. Файл находится в `app/build/outputs/apk/debug/app-debug.apk`.

## Обновление офлайн-карты

Исходный GeoPackage с данными OpenStreetMap находится в корне проекта. Для отображения на устройстве он преобразуется в архив PMTiles с векторными тайлами (`app/src/main/assets/tyumen-map.pmtiles`). При первом запуске приложение копирует архив из APK в приватный каталог устройства для чтения MapLibre. После обновления APK копия автоматически обновляется. Для генерации требуется Python 3 и Tippecanoe 2.17 или новее. Из корня проекта после замены исходного GeoPackage выполните:

```bash
python3 android/tools/generate-offline-map.py planet_65.451_57.131_d6264803.gpkg android/app/src/main/assets/tyumen-map.pmtiles
```

Затем пересоберите APK. Стиль карты лежит в `app/src/main/assets/map-style.json`. Локальные глифы Noto Sans из [Protomaps basemaps-assets](https://github.com/protomaps/basemaps-assets) упакованы вместе с лицензией SIL OFL в `app/src/main/assets/glyphs/`. Данные карты © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL.

## Обновление каталога и пешего графа

Из папки `backend` после обновления `db/tyumen_places.csv`:

```bash
python3 routing/export-catalog.py db/tyumen_places.csv ../android/app/src/main/assets/places.json
```

Для офлайн-фото укажите имя файла в колонке `image_key` и положите файл в `app/src/main/assets/photos/`. После обновления CSV перегенерируйте `places.json` и пересоберите APK. Источники текущих фотографий перечислены в [SOURCES.md](app/src/main/assets/photos/SOURCES.md).

Для обновления дорожной сети импортируйте исходные данные OSM в GraphHopper 11.1 с конфигурацией `routing/graphhopper.yml`, затем из `backend`:

```bash
java -Xmx1g -cp routing/.local/graphhopper-web-11.1.jar routing/ExportFootGraph.java ../android/app/src/main/assets/tyumen-foot.bin
```

Далее пересоберите APK. Граф покрывает Тюмень и ближайшие окрестности, содержит направления и веса пешего профиля GraphHopper. Для старта и посещений выполняется привязка к ближайшей вершине графа. Данные © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL.

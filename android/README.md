# Путеводитель по Тюмени для Android

Интерфейс из макета Figma работает внутри Android WebView. Экран карты использует нативный MapLibre. React, шрифты, каталог, фотографии, карта и пеший граф упаковываются вместе с приложением. Для выбора мест есть список, карта, поиск и избранное. Можно собрать прогулку вручную или запросить подбор по интересам и времени. GPS необязателен. Старт по умолчанию — Цветной бульвар.

## Запуск

1. Установите Android SDK 36, JDK 17, Node.js 22.12+ или 24 LTS и npm. Убедитесь, что npm доступен в PATH для Android Studio. Нужны Android 8 или новее и актуальный Android System WebView.
2. Откройте каталог `android` в Android Studio. Gradle перед сборкой приложения выполняет `npm ci` и `npm run build` в `frontend`. Для первой сборки нужен доступ к реестру npm. Для проверки интерфейса и Kotlin без упаковки APK выполните из `android` команду `./gradlew :app:mergeDebugAssets :app:compileDebugKotlin`.
3. Запустите debug на устройстве или эмуляторе. Начните без регистрации или создайте аккаунт на устройстве с паролем от 15 символов. Локальный режим работает без интернета. У гостя и каждого локального пользователя отдельные прогулки и отметки в SQLite.
4. Выберите интересы, время и старт. Укажите места или откройте «Список» и запросите подбор. Проверьте маршрут и время осмотра, начните прогулку и отметьте посещения. После завершения откройте паспорт путешественника.

Тесты обмена данными между интерфейсом и Android запускаются из `android/frontend` командой `npm test` после `npm ci`. Они подменяют только ответы Android.

Для сборки APK используется `./gradlew :app:assembleDebug`. Результат — `app/build/outputs/apk/debug/app-debug.apk`.

## Подключение сервера

Серверный режим включается при входе или регистрации на вкладке «Сервер». Используйте [инструкции бэкенда](../backend/README.md) для запуска PostgreSQL, GraphHopper и Fastify из той же ветки. Для debug с локальным API на порту 3000 подключите устройство через ADB и выполните `adb reverse tcp:3000 tcp:3000`. Приложение обратится к `http://127.0.0.1:3000/api/v1`.

Адрес развёрнутого API задаётся при сборке параметром Gradle `-PguideApiUrl=https://guide.example.org` с вашим доменом без пути. В release без адреса доступны только локальные режимы. Ключи сервера в приложение не передаются.

На сервере хранятся учётная запись, прогулки и паспорт. При расчёте передаётся выбранная точка старта. Токен живёт в памяти, после перезапуска требуется повторный вход. Серверный режим требует подключения. Локальные и серверные аккаунты независимы, автоматического переноса данных между ними нет. Имя для отображения, фото профиля, интересы, избранное и собственные задания остаются на устройстве.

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

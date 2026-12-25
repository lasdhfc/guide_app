# Android APK для тестирования

[Запуски сборки](https://github.com/lasdhfc/guide_app/actions/workflows/android-debug.yml) · [Настройки окружений](https://github.com/lasdhfc/guide_app/settings/environments)

## Какой файл скачать

* При каждом push в `main` собирается обновление. В успешном запуске скачайте архив `guide-debug-…` из Artifacts, извлеките `guide-debug.apk` и установите поверх предыдущего выпуска. Срок хранения — 30 дней. Промежуточный `signing-input-…` нужен только для передачи между заданиями.
* Для ручного запуска после попадания workflow в основную ветку откройте Actions → Android debug APK → Run workflow и выберите `main`.
* Для PR в `main` и ручного запуска из другой ветки доступен только `guide-preview-…` (7 дней). Каждый runner создаёт временный ключ. Проверяйте такие APK на эмуляторе или отдельном устройстве. Идентификатор приложения совпадает с основной версией. Установка поверх версии с другим сертификатом не пройдёт. Удаление приложения сотрёт его локальные данные.

## До первого обновления из main

Если на телефоне уже есть нужные данные, найдите **тот же закрытый ключ**, которым подписали установленный APK. Для локальной сборки Android Studio это часто `$HOME\.android\debug.keystore` на том компьютере, где собирали APK. Проверьте SHA-256 сертификата исходного APK командой `apksigner verify --print-certs old.apk` из Android SDK Build Tools. Новый ключ с тем же именем не заменит прежний. Если исходного ключа нет, не удаляйте приложение с данными.

Для новой серии установок создайте отдельный тестовый ключ вне репозитория. Не используйте ключ Google Play. Пример для PowerShell и JDK 17 (пароль вводится по подсказке).

```powershell
$store = Join-Path $HOME "tyumen-debug.p12"
keytool -genkeypair -storetype PKCS12 -keystore $store -alias androiddebugkey -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Tyumen Guide Debug"
```

Для существующего ключа задайте в `$store` путь к нему и пропустите генерацию. Сохраните зашифрованную резервную копию хранилища и пароля. Посмотрите отпечаток сертификата нужного alias.

```powershell
keytool -list -v -keystore $store -alias androiddebugkey
```

Администратор репозитория создаёт окружение **android-debug** в Settings → Environments. В Deployment branches and tags выберите Selected branches and tags и разрешите только ветку `main`. Защитите `main` от непроверенных изменений workflow. Поместите параметры именно в окружение.

| Раздел | Имя | Значение |
| --- | --- | --- |
| Environment secrets | `DEBUG_KEYSTORE_BASE64` | Содержимое файла в Base64 |
| Environment secrets | `DEBUG_STORE_PASSWORD` | Пароль хранилища |
| Environment secrets | `DEBUG_KEY_PASSWORD` | Только если пароль ключа отличается |
| Environment variables | `DEBUG_CERT_SHA256` | Только 64 шестнадцатеричные цифры из строки SHA256. Двоеточия допустимы |
| Environment variables | `DEBUG_KEY_ALIAS` | Только если alias отличается от `androiddebugkey` |

Чтобы передать файл без вывода ключа в консоль, администратор может использовать авторизованный GitHub CLI в PowerShell.

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes($store)) | gh secret set DEBUG_KEYSTORE_BASE64 --env android-debug --repo lasdhfc/guide_app
```

Base64 не шифрует ключ. Не отправляйте его в чат, коммиты, логи или комментарии. Пароли введите в интерфейсе GitHub. Если секреты отсутствуют или сертификат отличается, задание sign завершается ошибкой до публикации обновления. После исправления настроек повторите запуск.

Основная сборка и подпись выполняются на разных временных машинах. Задание подписи не загружает исходный код и не запускает Gradle. Для установки поверх старой версии сохраняйте тот же applicationId, сертификат и не уменьшайте versionCode. Сохранность содержимого базы при изменении её схемы проверяется отдельно.

#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
backend_dir="$PWD"
if [[ "${BASH_SOURCE[0]}" != "$backend_dir/scripts/dev.sh" ]]; then
  exec bash "$backend_dir/scripts/dev.sh" "$@"
fi
dev_dir="${GUIDE_DEV_DIR:-$backend_dir/.local}"
mkdir -p "$dev_dir"
if [[ -f "$dev_dir/dev.env" ]]; then
  # Machine-specific executable paths and host settings.
  set -a
  source "$dev_dir/dev.env"
  set +a
fi

db_dir="$dev_dir/postgres"
socket_dir="$dev_dir/socket"
db_port="${GUIDE_DEV_DB_PORT:-54839}"
api_port="${GUIDE_DEV_PORT:-3000}"
api_host="${GUIDE_DEV_HOST:-127.0.0.1}"
check_host="$api_host"
if [[ "$check_host" == "0.0.0.0" ]]; then check_host=127.0.0.1; fi
api_url="http://$check_host:$api_port"
graph_url="http://127.0.0.1:8989"
jar="$backend_dir/routing/.local/graphhopper-web-11.1.jar"
osm="$backend_dir/routing/.local/tyumen-oblast.osm.pbf"
mkdir -p "$socket_dir" "$dev_dir/photos" "$(dirname "$jar")"

db_sql() {
  psql -h "$socket_dir" -p "$db_port" -U guide_dev -d guide_app -v ON_ERROR_STOP=1 "$@"
}

ensure_migration() {
  local test_sql="$1"
  local file="$2"
  if [[ "$(db_sql -Atc "$test_sql")" != "t" ]]; then
    db_sql -f "$file"
  fi
}

ensure_database() {
  if [[ ! -s "$db_dir/PG_VERSION" ]]; then
    initdb -D "$db_dir" -U guide_dev --encoding=UTF8 --no-locale --auth-local=trust --auth-host=reject
  fi
  if ! pg_ctl -D "$db_dir" status >/dev/null 2>&1; then
    local options
    printf -v options '%q ' -h '' -p "$db_port" -k "$socket_dir"
    pg_ctl -D "$db_dir" -l "$dev_dir/postgres.log" -o "$options" -w start
  fi
  if [[ "$(psql -h "$socket_dir" -p "$db_port" -U guide_dev -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname = 'guide_app'")" != "1" ]]; then
    createdb -h "$socket_dir" -p "$db_port" -U guide_dev guide_app
  fi

  ensure_migration "SELECT to_regclass('public.places') IS NOT NULL" db/001_catalog.sql
  local column_exists="SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'places' AND column_name ="
  ensure_migration "$column_exists 'avg_visit_duration_s')" db/002_place_visit_duration.sql
  ensure_migration "$column_exists 'opens_at')" db/003_place_opening_hours.sql
  ensure_migration "$column_exists 'requires_booking')" db/004_catalog_details.sql
  ensure_migration "SELECT to_regclass('public.walks') IS NOT NULL" db/005_accounts_walks.sql
  if [[ "$(db_sql -Atc 'SELECT count(*) FROM places')" == "0" ]]; then
    db_sql -f db/import_tyumen.sql
  fi
}

resolve_node() {
  node_bin="$(command -v "${GUIDE_NODE_BIN:-node}")"
  "$node_bin" -e 'if (+process.versions.node.split(".")[0] < 22) process.exit(1)'
  export PATH="$(dirname "$node_bin"):$PATH"
}

build_api() {
  resolve_node
  if [[ ! -f node_modules/typescript/bin/tsc ]]; then
    npm ci
  fi
  "$node_bin" node_modules/typescript/bin/tsc -p tsconfig.json
}

download_if_missing() {
  local url="$1"
  local file="$2"
  if [[ ! -s "$file" ]]; then
    curl --fail --location --retry 2 "$url" -o "$file.part"
    mv "$file.part" "$file"
  fi
}

managed_pid() {
  local name="$1"
  local expected="$2"
  local pid
  [[ -f "$dev_dir/$name.pid" ]] || return 1
  read -r pid < "$dev_dir/$name.pid"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  [[ "$(ps -p "$pid" -o command= 2>/dev/null || true)" == *"$expected"* ]] || return 1
  printf '%s\n' "$pid"
}

wait_for_service() {
  local name="$1" pid="$2" url="$3" timeout="$4"
  local deadline=$((SECONDS + timeout))
  until curl -fsS --max-time 2 "$url" >/dev/null 2>&1; do
    if ! kill -0 "$pid" 2>/dev/null || (( SECONDS >= deadline )); then
      echo "$name не запустился. Журнал: $dev_dir/$name.log" >&2
      tail -n 12 "$dev_dir/$name.log" >&2
      return 1
    fi
    sleep 1
  done
}

start_service() {
  local name="$1" expected="$2" url="$3" timeout="$4"
  shift 4
  local pid
  if pid="$(managed_pid "$name" "$expected")"; then
    wait_for_service "$name" "$pid" "$url" "$timeout"
    return
  fi
  if curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then
    echo "$name уже запущен вне этого скрипта. Остановите прежний процесс перед первым запуском." >&2
    return 1
  fi
  nohup "$@" > "$dev_dir/$name.log" 2>&1 < /dev/null &
  pid=$!
  printf '%s\n' "$pid" > "$dev_dir/$name.pid"
  wait_for_service "$name" "$pid" "$url" "$timeout"
}

stop_service() {
  local name="$1" expected="$2" pid
  if pid="$(managed_pid "$name" "$expected")"; then
    kill -TERM "$pid"
    local deadline=$((SECONDS + 15))
    while managed_pid "$name" "$expected" >/dev/null; do
      if (( SECONDS >= deadline )); then echo "$name ещё завершает работу." >&2; return 1; fi
      sleep 1
    done
  fi
  rm -f "$dev_dir/$name.pid"
}

start_all() {
  build_api
  ensure_database
  local java_bin="${GUIDE_JAVA_BIN:-java}"
  "$java_bin" -version >/dev/null 2>&1
  download_if_missing 'https://repo.maven.apache.org/maven2/com/graphhopper/graphhopper-web/11.1/graphhopper-web-11.1.jar' "$jar"
  download_if_missing 'https://download.openstreetmap.fr/extracts/russia/ural_federal_district/tyumen_oblast-latest.osm.pbf' "$osm"
  start_service graphhopper "$jar" "$graph_url/health" 300 "$java_bin" "-Xmx${GUIDE_ROUTER_HEAP:-2g}" -jar "$jar" server "$backend_dir/routing/graphhopper.yml"
  local encoded_socket
  encoded_socket="$("$node_bin" -e 'console.log(encodeURIComponent(process.argv[1]))' "$socket_dir")"
  export DATABASE_URL="postgresql://guide_dev@localhost:$db_port/guide_app?host=$encoded_socket"
  export HOST="$api_host" PORT="$api_port" GRAPHHOPPER_URL="$graph_url"
  export GUIDE_PHOTOS_DIR="${GUIDE_PHOTOS_DIR:-$dev_dir/photos}"
  mkdir -p "$GUIDE_PHOTOS_DIR"
  export GUIDE_MAIL_MODE="${GUIDE_MAIL_MODE:-local}"
  if [[ -z "${GUIDE_AUTH_SECRET:-}" ]]; then
    if [[ ! -s "$dev_dir/auth-secret" ]]; then
      (umask 077; "$node_bin" -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))' > "$dev_dir/auth-secret")
    fi
    export GUIDE_AUTH_SECRET="$(cat "$dev_dir/auth-secret")"
  fi
  if [[ "$GUIDE_MAIL_MODE" == "local" ]]; then
    export GUIDE_MAIL_OUTBOX="${GUIDE_MAIL_OUTBOX:-$dev_dir/mail}"
    mkdir -p "$GUIDE_MAIL_OUTBOX"
    chmod 700 "$GUIDE_MAIL_OUTBOX"
  fi
  start_service api "$backend_dir/dist/server.js" "$api_url/health" 30 "$node_bin" "$backend_dir/dist/server.js"
  echo "API: $api_url · GraphHopper: $graph_url"
}

stop_all() {
  stop_service api "$backend_dir/dist/server.js"
  stop_service graphhopper "$jar"
  if [[ -s "$db_dir/PG_VERSION" ]] && pg_ctl -D "$db_dir" status >/dev/null 2>&1; then
    pg_ctl -D "$db_dir" -m fast -w stop
  fi
}

run_all() {
  local runner
  if runner="$(managed_pid runner "$backend_dir/scripts/dev.sh")" && [[ "$runner" != "$$" ]]; then
    echo "Локальные службы уже запущены."
    return
  fi
  printf '%s\n' "$$" > "$dev_dir/runner.pid"
  trap 'stop_all || true; rm -f "$dev_dir/runner.pid"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  start_all
  echo "Оставьте терминал открытым. Для остановки нажмите Ctrl+C."
  while managed_pid api "$backend_dir/dist/server.js" >/dev/null &&
        managed_pid graphhopper "$jar" >/dev/null &&
        pg_ctl -D "$db_dir" status >/dev/null 2>&1; do
    sleep 2
  done
  echo "Одна из служб завершилась. Журналы находятся в $dev_dir." >&2
  return 1
}

stop_runner() {
  local runner
  if runner="$(managed_pid runner "$backend_dir/scripts/dev.sh")"; then
    kill -TERM "$runner"
    local deadline=$((SECONDS + 45))
    while managed_pid runner "$backend_dir/scripts/dev.sh" >/dev/null; do
      if (( SECONDS >= deadline )); then echo "Службы ещё завершают работу." >&2; return 1; fi
      sleep 1
    done
  else
    stop_all
    rm -f "$dev_dir/runner.pid"
  fi
}

release_test() (
  build_api
  ensure_database
  local test_db="guide_release_one_test_$$_$(date +%s)"
  createdb -h "$socket_dir" -p "$db_port" -U guide_dev "$test_db"
  trap 'dropdb -h "$socket_dir" -p "$db_port" -U guide_dev "$test_db"' EXIT
  for file in db/001_catalog.sql db/002_place_visit_duration.sql db/003_place_opening_hours.sql db/004_catalog_details.sql db/005_accounts_walks.sql db/import_tyumen.sql; do
    psql -h "$socket_dir" -p "$db_port" -U guide_dev -d "$test_db" -v ON_ERROR_STOP=1 -f "$file" >/dev/null
  done
  local encoded_socket
  encoded_socket="$("$node_bin" -e 'console.log(encodeURIComponent(process.argv[1]))' "$socket_dir")"
  export GUIDE_TEST_DATABASE_URL="postgresql://guide_dev@localhost:$db_port/$test_db?host=$encoded_socket"
  export GRAPHHOPPER_URL="$graph_url"
  "$node_bin" test/release-one.integration.mjs
)

case "${1:-start}" in
  start) run_all ;;
  stop) stop_runner ;;
  restart) stop_runner; run_all ;;
  status)
    pg_ctl -D "$db_dir" status
    curl -fsS --max-time 3 "$graph_url/health"; echo
    curl -fsS --max-time 3 "$api_url/health"; echo
    ;;
  import) ensure_database; db_sql -f db/import_tyumen.sql ;;
  test) build_api; "$node_bin" --test test/*.test.mjs ;;
  release-test) release_test ;;
  smoke) resolve_node; "$node_bin" scripts/smoke.mjs "$api_url" ;;
  *) echo "Использование: $0 [start|stop|restart|status|import|test|release-test|smoke]" >&2; exit 2 ;;
esac

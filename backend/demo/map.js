const L = window.L;
const start = { latitude: 57.15109, longitude: 65.53663 };
const startCoordinates = [start.latitude, start.longitude];
const map = L.map('map').setView(startCoordinates, 15);
const mapStatus = document.querySelector('#map-status');
let tileLoaded = false;
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
}).on('tileload', () => {
  tileLoaded = true;
  mapStatus.hidden = true;
}).on('tileerror', () => {
  if (!tileLoaded) {
    mapStatus.textContent = 'Подложка OpenStreetMap недоступна';
    mapStatus.hidden = false;
  }
}).addTo(map);
L.control.scale({ imperial: false }).addTo(map);

const routeLayer = L.layerGroup().addTo(map);
const catalogList = document.querySelector('#places');
const selectionLabel = document.querySelector('#selection');
const calculate = document.querySelector('#calculate');
const clear = document.querySelector('#clear');
const status = document.querySelector('#status');
const metrics = document.querySelector('#metrics');
const walking = document.querySelector('#walking');
const visits = document.querySelector('#visits');
const waitingRow = document.querySelector('#waiting-row');
const waiting = document.querySelector('#waiting');
const total = document.querySelector('#total');
const selected = new Set();
const entries = new Map();
const placesInCatalogOrder = [];
const limit = 20;

let orderedIds = [];
let activeRequest;

function makePin(cssClass, label = '') {
  return L.divIcon({
    className: 'map-pin-holder',
    html: `<span class="pin ${cssClass}">${label}</span>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    tooltipAnchor: [0, -16],
  });
}

L.marker(startCoordinates, {
  icon: makePin('pin-start', 'С'),
  title: 'Старт · Цветной бульвар',
  alt: 'Старт · Цветной бульвар',
  zIndexOffset: 500,
}).bindTooltip('Цветной бульвар').addTo(map);

function duration(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  const rest = seconds % 60;
  return [hours && `${hours} ч`, minutes && `${minutes} мин`, rest && `${rest} с`].filter(Boolean).join(' ') || '0 мин';
}

function distance(meters) {
  if (meters < 1000) return `${meters} м`;
  return `${(meters / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} км`;
}

function updateSelection() {
  const numberedIds = orderedIds.length ? orderedIds : [...selected];
  for (const [id, entry] of entries) {
    const active = selected.has(id);
    const label = active ? String(numberedIds.indexOf(id) + 1) : '+';
    entry.button.setAttribute('aria-pressed', String(active));
    entry.number.textContent = label;
    entry.marker.setIcon(makePin(active ? 'pin-selected' : '', label));
  }
  if (orderedIds.length) {
    const remaining = placesInCatalogOrder.filter(id => !selected.has(id));
    for (const id of [...orderedIds, ...remaining]) catalogList.append(entries.get(id).item);
  }
  selectionLabel.textContent = `Выбрано ${selected.size}`;
  calculate.disabled = selected.size === 0 || Boolean(activeRequest);
  clear.disabled = selected.size === 0;
}

function resetRoute() {
  activeRequest?.abort();
  activeRequest = undefined;
  orderedIds = [];
  metrics.hidden = true;
  routeLayer.clearLayers();
}

function togglePlace(id) {
  if (selected.has(id)) {
    selected.delete(id);
  } else {
    if (selected.size >= limit) {
      status.textContent = 'Можно выбрать до 20 мест.';
      return;
    }
    selected.add(id);
  }
  resetRoute();
  status.textContent = '';
  updateSelection();
}

function addPlace(place) {
  const coordinates = [place.latitude, place.longitude];
  const tooltip = document.createElement('span');
  tooltip.textContent = place.name;
  const marker = L.marker(coordinates, {
    icon: makePin('', '+'), title: place.name, alt: place.name,
  }).bindTooltip(tooltip).on('click', () => togglePlace(place.id)).addTo(map);

  const item = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'place';
  button.addEventListener('click', () => togglePlace(place.id));
  const number = document.createElement('span');
  number.className = 'place-number';
  number.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span');
  label.className = 'place-label';
  const name = document.createElement('strong');
  name.textContent = place.name;
  const time = document.createElement('small');
  time.textContent = place.avgVisitDurationSeconds === null
    ? 'Время осмотра не задано'
    : `${duration(place.avgVisitDurationSeconds)} на осмотр`;
  label.append(name, time);
  if (place.openingHoursNote || place.isOpen24h || (place.opensAt && place.closesAt)) {
    const hours = document.createElement('small');
    hours.textContent = place.openingHoursNote || (place.isOpen24h ? 'Круглосуточно' : `${place.opensAt.slice(0, 5)}–${place.closesAt.slice(0, 5)}`);
    label.append(hours);
  }
  button.append(number, label);
  item.append(button);
  catalogList.append(item);
  entries.set(place.id, { marker, item, button, number });
  placesInCatalogOrder.push(place.id);
}

async function showRoute() {
  if (!selected.size) return;
  resetRoute();
  const request = new AbortController();
  activeRequest = request;
  status.textContent = 'Строим маршрут…';
  updateSelection();

  try {
    const response = await fetch('/api/v1/routes/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ start, placeIds: [...selected] }),
      signal: request.signal,
    });
    if (response.status === 422) throw new Error('Пеший маршрут через эти точки не найден.');
    if (response.status === 503) throw new Error('Маршрутизатор недоступен. Попробуйте ещё раз.');
    if (!response.ok) throw new Error('Не удалось построить маршрут.');
    const result = await response.json();
    if (activeRequest !== request) return;

    orderedIds = result.orderedPlaceIds;
    const outline = L.geoJSON(result.geometry, { style: { color: '#fff', weight: 9, opacity: 0.9 } });
    const line = L.geoJSON(result.geometry, { style: { color: '#146554', weight: 5, opacity: 1 } });
    routeLayer.addLayer(outline).addLayer(line);
    map.fitBounds(line.getBounds(), { padding: [42, 42], maxZoom: 16 });

    walking.textContent = `${distance(result.distanceMeters)} · ${duration(result.walkingTimeSeconds)}`;
    visits.textContent = result.totalTimeSeconds === null
      ? `${duration(result.visitTimeSeconds)} учтено`
      : duration(result.visitTimeSeconds);
    waitingRow.hidden = result.waitingTimeSeconds === 0;
    waiting.textContent = duration(result.waitingTimeSeconds);
    total.textContent = result.totalTimeSeconds === null ? 'Пока неизвестно' : duration(result.totalTimeSeconds);
    const missingHours = result.placeIdsWithoutOpeningHours.length;
    const missingVisitTime = result.placeIdsWithoutVisitTime.length;
    const booking = result.placeIdsRequiringBooking?.length || 0;
    const placeCount = result.orderedPlaceIds.length;
    status.textContent = [
      missingVisitTime ? `Для ${missingVisitTime} из ${placeCount} мест время осмотра неизвестно.` : '',
      missingHours ? `Для ${missingHours} из ${placeCount} мест часы работы неизвестны.` : '',
      booking ? `Для ${booking} мест нужна запись или билет по расписанию.` : '',
    ].filter(Boolean).join(' ');
    metrics.hidden = false;
  } catch (error) {
    if (activeRequest === request) status.textContent = error.message;
  } finally {
    if (activeRequest === request) {
      activeRequest = undefined;
      updateSelection();
    }
  }
}

calculate.addEventListener('click', showRoute);
clear.addEventListener('click', () => {
  selected.clear();
  resetRoute();
  status.textContent = '';
  map.fitBounds(L.latLngBounds([startCoordinates, ...[...entries.values()].map(entry => entry.marker.getLatLng())]), {
    padding: [42, 42], maxZoom: 16,
  });
  updateSelection();
});

async function loadCatalog() {
  status.textContent = 'Загружаем места…';
  try {
    const response = await fetch('/api/v1/places');
    if (!response.ok) throw new Error('Не удалось загрузить каталог.');
    const places = await response.json();
    places.forEach(addPlace);
    places.slice(0, 3).forEach(place => selected.add(place.id));
    updateSelection();
    if (!places.length) {
      status.textContent = 'В каталоге пока нет опубликованных мест.';
      return;
    }
    await showRoute();
  } catch {
    status.textContent = 'Не удалось загрузить каталог.';
  }
}

void loadCatalog();

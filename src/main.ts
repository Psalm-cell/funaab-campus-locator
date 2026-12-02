import "./style.css";

interface CampusLocation {
  id: string;
  name: string;
  buildingName: string;
  category: "lecture" | "laboratory" | "library" | "building";
  latitude: number;
  longitude: number;
  aliases: string[];
  coordinateSource: string;
  photo?: string;
}

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const labels: Record<CampusLocation["category"], string> = {
  lecture: "Lecture hall",
  laboratory: "Laboratory",
  library: "Library",
  building: "Campus building",
};

const searchInput = document.querySelector<HTMLInputElement>("#location-search")!;
const resultList = document.querySelector<HTMLDivElement>("#result-list")!;
const emptyState = document.querySelector<HTMLDivElement>("#empty-state")!;
const resultCount = document.querySelector<HTMLSpanElement>("#result-count")!;
const allCount = document.querySelector<HTMLSpanElement>("#all-count")!;
const markerLayer = document.querySelector<SVGGElement>("#map-markers")!;
const selectedCategory = document.querySelector<HTMLParagraphElement>("#selected-category")!;
const selectedName = document.querySelector<HTMLHeadingElement>("#selected-name")!;
const selectedAddress = document.querySelector<HTMLParagraphElement>("#selected-address")!;
const selectedIcon = document.querySelector<HTMLDivElement>("#selected-icon")!;
const selectedPhoto = document.querySelector<HTMLDivElement>("#selected-photo")!;
const selectedPhotoImage = document.querySelector<HTMLImageElement>("#selected-photo-image")!;
const selectedBuildingName = document.querySelector<HTMLParagraphElement>("#selected-building-name")!;
const selectedCoordinates = document.querySelector<HTMLParagraphElement>("#selected-coordinates")!;
const selectedPhotoStatus = document.querySelector<HTMLSpanElement>("#selected-photo-status")!;
const clearSelection = document.querySelector<HTMLButtonElement>("#clear-selection")!;
const connectionLabel = document.querySelector<HTMLSpanElement>("#connection-label")!;
const installButton = document.querySelector<HTMLButtonElement>("#install-button")!;
const routeOrigin = document.querySelector<HTMLSelectElement>("#route-origin")!;
const routeDestination = document.querySelector<HTMLSelectElement>("#route-destination")!;
const routeLink = document.querySelector<HTMLButtonElement>("#route-link")!;
const routeStatus = document.querySelector<HTMLParagraphElement>("#route-status")!;
const routeResults = document.querySelector<HTMLDivElement>("#route-results")!;
const routeSummary = document.querySelector<HTMLParagraphElement>("#route-summary")!;
const routeSteps = document.querySelector<HTMLOListElement>("#route-steps")!;
const roadsLayer = document.querySelector<SVGGElement>("#map-roads");
const routeLayer = document.querySelector<SVGGElement>("#map-route")!;
const popupLayer = document.querySelector<SVGGElement>("#map-popup-layer")!;
const userLocationLayer = document.querySelector<SVGGElement>("#map-user-location");
const locateButton = document.querySelector<HTMLButtonElement>("#locate-button");
const locationStatus = document.querySelector<HTMLSpanElement>("#location-status");

interface WalkingRouteResponse {
  trip?: {
    summary: { length: number; time: number };
    legs: Array<{ shape: string; maneuvers: Array<{ instruction: string; length: number }> }>;
  };
  error?: string;
}

interface CampusPathData {
  paths: Array<{ name: string; type: "road" | "walkway"; importance?: "major" | "local"; points: Array<[number, number]> }>;
}

let locations: CampusLocation[] = [];
let activeFilter = "all";
let activeQuery = "";
let selectedId: string | null = null;
let installPrompt: InstallPromptEvent | null = null;
let routeRequest = 0;
let currentUserLocation: { latitude: number; longitude: number; accuracy: number; timestamp: number } | null = null;

function normalize(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().trim();
}

function matches(location: CampusLocation): boolean {
  const filterMatches = activeFilter === "all" || location.category === activeFilter;
  const haystack = normalize([location.name, location.buildingName, ...location.aliases].join(" "));
  return filterMatches && (!activeQuery || haystack.includes(activeQuery));
}

function iconFor(category: CampusLocation["category"]): string {
  return category === "lecture" ? "▤" : category === "laboratory" ? "⌬" : category === "library" ? "▥" : "⌖";
}

function mapPoint(latitude: number, longitude: number): { x: number; y: number } {
  return {
    x: 845 + (longitude - 3.4459375) * 42000,
    y: 105 + (7.2348125 - latitude) * 43000,
  };
}

function requestCurrentLocation(): Promise<GeolocationPosition> {
  if (!navigator.geolocation) return Promise.reject(new Error("This browser does not support location access."));
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      resolve,
      () => reject(new Error("Location access failed. Check the browser permission and try again.")),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 15000 },
    );
  });
}

function renderUserLocation(latitude: number, longitude: number, accuracy: number): void {
  if (!userLocationLayer) return;
  userLocationLayer.replaceChildren();
  const { x, y } = mapPoint(latitude, longitude);
  const marker = document.createElementNS("http://www.w3.org/2000/svg", "g");
  marker.classList.add("user-location-marker");
  marker.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
  marker.setAttribute("role", "img");
  marker.setAttribute("aria-label", `Your current location, accuracy about ${Math.round(accuracy)} metres`);
  const accuracyRing = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  accuracyRing.classList.add("user-location-accuracy");
  accuracyRing.setAttribute("r", String(Math.max(10, Math.min(44, accuracy * 0.4))));
  const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  dot.classList.add("user-location-dot");
  dot.setAttribute("r", "8");
  marker.append(accuracyRing, dot);
  userLocationLayer.append(marker);
}

async function locateUser(): Promise<GeolocationPosition> {
  const position = await requestCurrentLocation();
  currentUserLocation = {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracy: position.coords.accuracy,
    timestamp: position.timestamp,
  };
  renderUserLocation(currentUserLocation.latitude, currentUserLocation.longitude, currentUserLocation.accuracy);
  if (locationStatus) locationStatus.textContent = `Located · ±${Math.round(currentUserLocation.accuracy)} m`;
  return position;
}

async function renderCampusRoads(): Promise<void> {
  if (!roadsLayer) return;
  try {
    const response = await fetch("./data/campus-paths.json");
    if (!response.ok) throw new Error("Campus paths could not be loaded.");
    const data = (await response.json()) as CampusPathData;
    roadsLayer.replaceChildren();
    for (const path of data.paths) {
      const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
      group.classList.add("campus-path", path.importance ?? "local");
      const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
      title.textContent = path.name;
      const points = path.points.map(([x, y]) => `${x},${y}`).join(" ");
      const halo = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
      halo.classList.add("campus-road-halo");
      halo.setAttribute("points", points);
      const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
      line.classList.add("campus-road", path.type);
      line.setAttribute("points", points);
      group.append(title, halo, line);
      roadsLayer.append(group);
    }
  } catch {
    roadsLayer.replaceChildren();
  }
}

function populateRouteSelectors(): void {
  const originOptions = locations.map((location) => {
    const option = document.createElement("option");
    option.value = location.id;
    option.textContent = location.name;
    return option;
  });
  const destinationOptions = originOptions.map((option) => option.cloneNode(true) as HTMLOptionElement);
  routeOrigin.append(...originOptions);
  routeDestination.append(...destinationOptions);
}

function updateRouteLink(): void {
  const destination = locations.find((location) => location.id === routeDestination.value);
  const origin = locations.find((location) => location.id === routeOrigin.value);
  const startsAtCurrentLocation = routeOrigin.value === "current";

  if (!destination) {
    routeLink.disabled = true;
    routeStatus.textContent = "Choose a starting point and destination.";
    return;
  }

  if (!startsAtCurrentLocation && !origin) {
    routeLink.disabled = true;
    routeStatus.textContent = "Choose a campus building as your starting point.";
    return;
  }

  if (!startsAtCurrentLocation && origin?.id === destination.id) {
    routeLink.disabled = true;
    routeStatus.textContent = "Choose two different places for your route.";
    return;
  }

  routeLink.disabled = false;
  if (routeResults.hidden) routeStatus.textContent = `Show walking directions to ${destination.name} on this map.`;
}

function clearDisplayedRoute(): void {
  routeRequest += 1;
  routeResults.hidden = true;
  routeLayer.replaceChildren();
  updateRouteLink();
}

function decodePolyline6(encoded: string): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  let index = 0;
  let latitude = 0;
  let longitude = 0;

  while (index < encoded.length) {
    const deltas: number[] = [];
    for (let coordinate = 0; coordinate < 2; coordinate += 1) {
      let result = 0;
      let shift = 0;
      let byte: number;
      do {
        byte = encoded.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20 && index < encoded.length);
      deltas.push((result & 1) ? ~(result >> 1) : result >> 1);
    }
    latitude += deltas[0];
    longitude += deltas[1];
    points.push([latitude / 1e6, longitude / 1e6]);
  }
  return points;
}

function formatWalkingTime(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} min walk` : `${Math.floor(minutes / 60)} hr ${minutes % 60} min walk`;
}

function renderRoute(points: Array<[number, number]>): void {
  routeLayer.replaceChildren();
  if (points.length < 2 || !locations.length) return;

  const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
  line.classList.add("route-line");
  line.setAttribute("points", points.map(([latitude, longitude]) => {
    const { x, y } = mapPoint(latitude, longitude);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" "));
  routeLayer.append(line);
}

async function showWalkingRoute(): Promise<void> {
  const destination = locations.find((location) => location.id === routeDestination.value);
  const origin = locations.find((location) => location.id === routeOrigin.value);
  const startsAtCurrentLocation = routeOrigin.value === "current";
  if (!destination) return;

  const requestId = ++routeRequest;
  routeLink.disabled = true;
  routeResults.hidden = true;
  routeSteps.replaceChildren();
  routeLayer.replaceChildren();
  routeStatus.textContent = startsAtCurrentLocation ? "Getting your location and finding a route…" : "Finding a walkable route…";

  try {
    if (!startsAtCurrentLocation && !origin) throw new Error("Choose a starting point.");
    if (startsAtCurrentLocation && (!currentUserLocation || Date.now() - currentUserLocation.timestamp > 30000)) await locateUser();
    const start = startsAtCurrentLocation
      ? currentUserLocation
      : origin;
    if (!start) throw new Error("Choose a starting point.");

    const response = await fetch("https://valhalla1.openstreetmap.de/route", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        locations: [
          { lat: start.latitude, lon: start.longitude },
          { lat: destination.latitude, lon: destination.longitude },
        ],
        costing: "pedestrian",
        units: "kilometers",
        language: "en-US",
      }),
    });
    const data = (await response.json()) as WalkingRouteResponse;
    if (!response.ok || !data.trip?.legs?.length) throw new Error(data.error ?? "No walkable path was found between those locations.");
    if (requestId !== routeRequest) return;

    const leg = data.trip.legs[0];
    renderRoute(decodePolyline6(leg.shape));
    const distance = data.trip.summary.length < 1
      ? `${Math.round(data.trip.summary.length * 1000)} m`
      : `${data.trip.summary.length.toFixed(1)} km`;
    routeSummary.textContent = `${distance} · ${formatWalkingTime(data.trip.summary.time)}`;
    const instructions = leg.maneuvers.map((maneuver) => maneuver.instruction).filter(Boolean);
    for (const instruction of instructions) {
      const item = document.createElement("li");
      item.textContent = instruction;
      routeSteps.append(item);
    }
    routeResults.hidden = false;
    routeStatus.textContent = `Walking route to ${destination.name} is shown on the map.`;
  } catch (error) {
    if (requestId !== routeRequest) return;
    routeStatus.textContent = error instanceof Error
      ? error.message
      : "Could not load walking directions. Check your connection and try again.";
  } finally {
    if (requestId === routeRequest) routeLink.disabled = false;
  }
}

function renderResults(): void {
  const visible = locations.filter(matches);
  resultList.replaceChildren();
  emptyState.hidden = visible.length > 0;
  resultCount.textContent = `${visible.length} ${visible.length === 1 ? "place" : "places"}`;

  for (const location of visible) {
    const button = document.createElement("button");
    button.className = `location-item${selectedId === location.id ? " selected" : ""}`;
    button.type = "button";
    button.setAttribute("role", "listitem");
    button.setAttribute("aria-current", selectedId === location.id ? "true" : "false");
    button.addEventListener("click", () => selectLocation(location.id));

    const icon = document.createElement("span");
    icon.className = `location-icon ${location.category}`;
    icon.textContent = iconFor(location.category);
    icon.setAttribute("aria-hidden", "true");

    const copy = document.createElement("span");
    copy.className = "location-copy";
    const name = document.createElement("strong");
    name.textContent = location.name;
    const subtitle = document.createElement("small");
    subtitle.textContent = location.buildingName;
    copy.append(name, subtitle);

    const arrow = document.createElement("span");
    arrow.className = "location-arrow";
    arrow.textContent = "↗";
    arrow.setAttribute("aria-hidden", "true");
    button.append(icon, copy, arrow);
    resultList.append(button);
  }
}

function renderMarkers(): void {
  markerLayer.replaceChildren();
  popupLayer.replaceChildren();
  if (!locations.length) return;

  for (const location of locations) {
    const { x, y } = mapPoint(location.latitude, location.longitude);
    const active = selectedId === location.id;
    const marker = document.createElementNS("http://www.w3.org/2000/svg", "g");
    marker.classList.add("map-marker", location.category);
    if (active) marker.classList.add("active");
    marker.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
    marker.setAttribute("role", "button");
    marker.setAttribute("tabindex", "0");
    marker.setAttribute("aria-label", `${location.name}, ${labels[location.category]}`);
    marker.addEventListener("click", () => selectLocation(location.id));
    marker.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectLocation(location.id);
      }
    });

    const halo = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    halo.classList.add("marker-halo");
    halo.setAttribute("r", active ? "19" : "14");
    const core = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    core.classList.add("marker-core");
    core.setAttribute("r", active ? "10" : "7");
    marker.append(halo, core);

    if (active) {
      const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
      label.classList.add("marker-label");
      label.setAttribute("x", "17");
      label.setAttribute("y", "-14");
      label.textContent = location.name;
      marker.append(label);
    }
    markerLayer.append(marker);
  }

  const selected = locations.find((location) => location.id === selectedId);
  if (selected) renderSelectedLocationPopup(selected);
}

function renderSelectedLocationPopup(location: CampusLocation): void {
  const mapWidth = 1125;
  const mapHeight = 675;
  const width = 278;
  const height = 104;
  const offset = 20;
  const point = mapPoint(location.latitude, location.longitude);
  const onLeftSide = point.x + offset + width > mapWidth - 12;
  const x = onLeftSide ? point.x - width - offset : point.x + offset;
  const y = Math.min(mapHeight - height - 12, Math.max(12, point.y > height + 32 ? point.y - height - offset : point.y + offset));
  const pointerY = Math.max(18, Math.min(height - 18, point.y - y));
  const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
  group.classList.add("map-popup-card");
  group.setAttribute("role", "status");
  group.setAttribute("aria-live", "polite");
  group.setAttribute("aria-label", `${location.name}. ${labels[location.category]}. ${location.buildingName}.`);

  const background = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  background.classList.add("map-popup-background");
  background.setAttribute("x", String(x));
  background.setAttribute("y", String(y));
  background.setAttribute("width", String(width));
  background.setAttribute("height", String(height));
  background.setAttribute("rx", "14");

  const pointer = document.createElementNS("http://www.w3.org/2000/svg", "path");
  pointer.classList.add("map-popup-pointer");
  const edgeX = onLeftSide ? x + width : x;
  const tipX = onLeftSide ? edgeX + 12 : edgeX - 12;
  pointer.setAttribute("d", `M ${edgeX} ${y + pointerY - 9} L ${tipX} ${point.y} L ${edgeX} ${y + pointerY + 9} Z`);

  const addText = (className: string, value: string, textX: number, textY: number): void => {
    const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
    text.classList.add(className);
    text.setAttribute("x", String(textX));
    text.setAttribute("y", String(textY));
    text.textContent = value;
    group.append(text);
  };

  group.append(background, pointer);
  addText("map-popup-category", labels[location.category].toLocaleUpperCase(), x + 15, y + 22);
  addText("map-popup-name", location.name, x + 15, y + 46);
  const building = location.buildingName.length > 34 ? `${location.buildingName.slice(0, 32)}…` : location.buildingName;
  addText("map-popup-detail", building, x + 15, y + 68);
  addText("map-popup-coordinate", `${location.latitude.toFixed(5)}° N, ${location.longitude.toFixed(5)}° E`, x + 15, y + 89);
  popupLayer.append(group);
}

function selectLocation(id: string | null): void {
  selectedId = id;
  const selected = locations.find((location) => location.id === id);
  if (selected) {
    selectedCategory.textContent = labels[selected.category].toLocaleUpperCase();
    selectedName.textContent = selected.name;
    selectedBuildingName.textContent = selected.buildingName;
    selectedCoordinates.textContent = `${selected.latitude.toFixed(5)}° N, ${selected.longitude.toFixed(5)}° E`;
    selectedAddress.textContent = `Coordinate source: ${selected.coordinateSource}`;
    selectedPhotoImage.hidden = true;
    selectedPhotoImage.alt = `${selected.name} building`;
    selectedPhoto.classList.remove("has-photo");
    selectedPhotoStatus.textContent = "PHOTO COMING SOON";
    selectedPhotoStatus.hidden = false;
    selectedPhotoImage.src = selected.photo ?? `./images/${selected.id}.jpg`;
    routeDestination.value = selected.id;
    clearDisplayedRoute();
    updateRouteLink();
    selectedIcon.textContent = iconFor(selected.category);
    selectedIcon.className = `selected-icon ${selected.category}`;
    clearSelection.hidden = false;
  } else {
    selectedCategory.textContent = "SELECT A LOCATION";
    selectedName.textContent = "Choose a place to see its details";
    selectedBuildingName.textContent = "Select a pin on the map or a result from the list.";
    selectedCoordinates.textContent = "";
    selectedAddress.textContent = "Select a pin on the map or a result from the list.";
    selectedPhotoImage.hidden = true;
    selectedPhotoImage.removeAttribute("src");
    selectedPhoto.classList.remove("has-photo");
    selectedPhotoStatus.hidden = false;
    selectedIcon.textContent = "⌖";
    selectedIcon.className = "selected-icon";
    clearSelection.hidden = true;
  }
  renderResults();
  renderMarkers();
}

searchInput.addEventListener("input", () => {
  activeQuery = normalize(searchInput.value);
  renderResults();
});

document.querySelector<HTMLDivElement>("#filters")!.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-filter]");
  if (!button) return;
  activeFilter = button.dataset.filter ?? "all";
  document.querySelectorAll<HTMLButtonElement>(".filter-chip").forEach((chip) => {
    const active = chip === button;
    chip.classList.toggle("active", active);
    chip.setAttribute("aria-pressed", String(active));
  });
  renderResults();
});

clearSelection.addEventListener("click", () => selectLocation(null));

routeOrigin.addEventListener("change", clearDisplayedRoute);
routeDestination.addEventListener("change", clearDisplayedRoute);
routeLink.addEventListener("click", () => void showWalkingRoute());
if (locateButton) {
  locateButton.addEventListener("click", async () => {
    locateButton.disabled = true;
    if (locationStatus) locationStatus.textContent = "Locating…";
    try {
      await locateUser();
    } catch (error) {
      if (locationStatus) locationStatus.textContent = error instanceof Error ? error.message : "Could not get your location.";
    } finally {
      locateButton.disabled = false;
    }
  });
}

selectedPhotoImage.addEventListener("load", () => {
  selectedPhotoImage.hidden = false;
  selectedPhoto.classList.add("has-photo");
  selectedPhotoStatus.hidden = true;
});

selectedPhotoImage.addEventListener("error", () => {
  selectedPhotoImage.hidden = true;
  selectedPhoto.classList.remove("has-photo");
  selectedPhotoStatus.textContent = "PHOTO COMING SOON";
  selectedPhotoStatus.hidden = false;
});

document.addEventListener("keydown", (event) => {
  if (event.key === "/" && document.activeElement !== searchInput) {
    event.preventDefault();
    searchInput.focus();
  }
  if (event.key === "Escape" && document.activeElement === searchInput) {
    searchInput.value = "";
    activeQuery = "";
    renderResults();
  }
});

function updateConnectionStatus(): void {
  const online = navigator.onLine;
  connectionLabel.textContent = online ? "READY FOR OFFLINE" : "OFFLINE MODE";
  document.body.classList.toggle("is-offline", !online);
}

window.addEventListener("online", updateConnectionStatus);
window.addEventListener("offline", updateConnectionStatus);
updateConnectionStatus();

window.addEventListener("beforeinstallprompt", (event: Event) => {
  event.preventDefault();
  installPrompt = event as InstallPromptEvent;
  installButton.hidden = false;
});

installButton.addEventListener("click", async () => {
  if (!installPrompt) return;
  await installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  installButton.hidden = true;
});

async function startApp(): Promise<void> {
  void renderCampusRoads();
  try {
    const response = await fetch("./data/locations.json");
    if (!response.ok) throw new Error("Campus locations could not be loaded.");
    locations = (await response.json()) as CampusLocation[];
    populateRouteSelectors();
    updateRouteLink();
    allCount.textContent = String(locations.length);
    const mapCount = document.querySelector<HTMLSpanElement>("#map-count");
    if (mapCount) mapCount.textContent = `${locations.length} mapped places`;
    renderResults();
    renderMarkers();
  } catch {
    resultList.replaceChildren();
    emptyState.hidden = false;
    emptyState.querySelector("strong")!.textContent = "Campus data unavailable";
    emptyState.querySelector("span:last-child")!.textContent = "Reconnect and reopen the locator to load its offline data.";
  }

  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    try {
      if (navigator.serviceWorker.controller) {
        navigator.serviceWorker.addEventListener("controllerchange", () => window.location.reload(), { once: true });
      }
      await navigator.serviceWorker.register("./sw.js", { scope: "./" });
    } catch {
      connectionLabel.textContent = "OFFLINE SETUP NEEDED";
    }
  }
}

void startApp();


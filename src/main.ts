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
const routeLayer = document.querySelector<SVGGElement>("#map-route")!;

interface WalkingRouteResponse {
  trip?: {
    summary: { length: number; time: number };
    legs: Array<{ shape: string; maneuvers: Array<{ instruction: string; length: number }> }>;
  };
  error?: string;
}

let locations: CampusLocation[] = [];
let activeFilter = "all";
let activeQuery = "";
let selectedId: string | null = null;
let installPrompt: InstallPromptEvent | null = null;
let routeRequest = 0;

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

  if (!destination) {
    routeLink.disabled = true;
    routeStatus.textContent = "Choose a starting point and destination.";
    return;
  }

  if (!origin) {
    routeLink.disabled = true;
    routeStatus.textContent = "Choose a campus building as your starting point.";
    return;
  }

  if (origin.id === destination.id) {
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

  const latitudes = locations.map((location) => location.latitude);
  const longitudes = locations.map((location) => location.longitude);
  const minLat = Math.min(...latitudes);
  const maxLat = Math.max(...latitudes);
  const minLon = Math.min(...longitudes);
  const maxLon = Math.max(...longitudes);
  const eastScale = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const routeEast = points.map((point) => (point[1] - minLon) * eastScale);
  const eastRange = (maxLon - minLon) * eastScale || 1;
  const latRange = maxLat - minLat || 1;
  const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
  line.classList.add("route-line");
  line.setAttribute("points", points.map((point, index) => {
    const x = 70 + (routeEast[index] / eastRange) * 860;
    const y = 66 + (1 - (point[0] - minLat) / latRange) * 560;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" "));
  routeLayer.append(line);
}

async function showWalkingRoute(): Promise<void> {
  const destination = locations.find((location) => location.id === routeDestination.value);
  const origin = locations.find((location) => location.id === routeOrigin.value);
  if (!destination) return;

  const requestId = ++routeRequest;
  routeLink.disabled = true;
  routeResults.hidden = true;
  routeSteps.replaceChildren();
  routeLayer.replaceChildren();
  routeStatus.textContent = "Finding a walkable route…";

  try {
    if (!origin) throw new Error("Choose a starting point.");

    const response = await fetch("https://valhalla1.openstreetmap.de/route", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        locations: [
          { lat: origin.latitude, lon: origin.longitude },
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
  if (!locations.length) return;

  const latitudes = locations.map((location) => location.latitude);
  const longitudes = locations.map((location) => location.longitude);
  const minLat = Math.min(...latitudes);
  const maxLat = Math.max(...latitudes);
  const minLon = Math.min(...longitudes);
  const meanLatitude = (minLat + maxLat) / 2;
  const eastScale = Math.cos((meanLatitude * Math.PI) / 180);
  const eastings = locations.map((location) => (location.longitude - minLon) * eastScale);
  const northings = locations.map((location) => location.latitude - minLat);
  const minEast = Math.min(...eastings);
  const maxEast = Math.max(...eastings);
  const minNorth = Math.min(...northings);
  const maxNorth = Math.max(...northings);
  const left = 70;
  const top = 66;
  const width = 860;
  const height = 560;

  for (const location of locations) {
    const east = (location.longitude - minLon) * eastScale;
    const north = location.latitude - minLat;
    const x = left + ((east - minEast) / (maxEast - minEast || 1)) * width;
    const y = top + (1 - (north - minNorth) / (maxNorth - minNorth || 1)) * height;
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


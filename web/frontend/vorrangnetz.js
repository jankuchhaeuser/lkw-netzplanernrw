// Vorrangrouten ableiten (experimentell) -- eigenes Fenster, siehe WEB_SPEC.md.
// Das Hauptfenster uebergibt ein Ergebnisnetz per localStorage (nur Way-IDs
// mit hoechster VFS); das Backend liefert Geometrie und Attribute.
//
// Logik: Grundbedingung ist immer "restriktionsfrei". Zusaetzlich angehakte
// Kriterien muessen ALLE zutreffen (UND) -- mehr Haken, kleineres Netz. Von
// Hand lassen sich restriktionsfreie Segmente aufnehmen und entfernen --
// auch OSM-Ways ausserhalb des Ergebnisnetzes (ab Zoom 11, unterhalb von Zoom 13 nur Hauptverkehrsstrassen).

const UEBERGABE_KEY = "lkw_vorrang_uebergabe";
const FARBEN = {
  vorrang: "#1b9e77",
  manuell_plus: "#9c27b0", // violett, klar verschieden von Gruen, Grautoenen, Orange und Rot
  manuell_minus: "#f28e2b", // orange, damit es nicht mit dem Rot der Restriktionen verwechselt wird
  kein: "#4d4d4d", // dunkelgrau: Ergebnisnetz, nicht markiert
  restriktion: "#ff0000", // wie SEVAS_FARBE im Hauptprogramm (app.js)
};
// dieselben Linienstaerken je VFS wie in der Hauptseite (VFS_LINE_WIDTH_PX in app.js)
const VFS_BREITE = { I: 4.8, II: 3.0, III: 1.8, IV: 0.8 };
const BREITE_AUSDRUCK = ["match", ["get", "vfs"], "I", VFS_BREITE.I, "II", VFS_BREITE.II, "III", VFS_BREITE.III, "IV", VFS_BREITE.IV, 2.5];
const RESTRIKTION_MIN_ZOOM = 11;
const OSM_NETZ_MIN_ZOOM = 11;
const OSM_NETZ_ALLE_ZOOM = 13; // darunter nur Hauptverkehrsstrassen
const statusEl = document.getElementById("status");
const map = new maplibregl.Map({
  container: "map",
  style: "https://tiles.openfreemap.org/styles/liberty",
  center: [7.46, 51.51],
  zoom: 8,
  attributionControl: { compact: false, customAttribution: '<a href="https://maplibre.org/" target="_blank">MapLibre</a>' }, // bleibt aufgeklappt
});
map.addControl(new maplibregl.NavigationControl(), "top-left");

let quelleLabel = "";
let aktiverTab = "vorrang"; // "vorrang" | "wirkung", siehe vorrangnetz_wirkung.js
let relationen = []; // Eingangsmatrix des Ergebnisnetzes: [{von:[lon,lat], bis:[lon,lat], verkehrsart}]
let kandidaten = []; // GeoJSON-Features des Ergebnisnetzes
const manuell = new Map(); // osm_id -> true (hinzugefuegt) | false (entfernt)
// OSM-Ways ausserhalb des Ergebnisnetzes, von Hand aufgenommen: osm_id -> Feature
const extras = new Map();
let kandidatenIds = new Set();

function findeWeg(id) {
  return kandidaten.find((k) => k.properties.osm_id === id) || extras.get(id) || null;
}

// Restriktion eines Ways als Popup-Inhalt: die Zeichen aus SEVAS zu dieser
// OSM-Way-ID (im kleinen Ausschnitt um den Mauszeiger abgefragt), sonst die
// Angabe aus OpenStreetMap ohne Zeichennummer.
const zeichenCache = new Map(); // osm_id -> Promise auf die SEVAS-Eigenschaften

function ladeZeichen(osmId, lngLat) {
  if (!zeichenCache.has(osmId)) {
    const d = 0.001;
    const params = new URLSearchParams({
      min_lon: lngLat.lng - d, min_lat: lngLat.lat - d, max_lon: lngLat.lng + d, max_lat: lngLat.lat + d,
    });
    zeichenCache.set(osmId, fetch(`/api/sevas_wfs?${params}`)
      .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((daten) => daten.features.map((f) => f.properties).filter((p) => Number(p.osm_id) === Number(osmId)))
      .catch(() => { zeichenCache.delete(osmId); return null; }));
  }
  return zeichenCache.get(osmId);
}

function zeigeRestriktion(popup, p, lngLat) {
  const titel = [p.name, p.ref].filter(Boolean).join(" / ");
  popup.vzOsmId = p.osm_id;
  popup.setHTML(`<div class="vz-popup">${titel ? `<strong>${vzEsc(titel)}</strong><br>` : ""}Lade Verkehrszeichen ...</div>`);
  ladeZeichen(p.osm_id, lngLat).then((zeichen) => {
    if (popup.vzOsmId !== p.osm_id) return; // Zeiger ist schon woanders
    popup.setHTML(zeichen && zeichen.length ? vzPopupHtml(titel, zeichen) : vzOhneZeichenHtml(titel, p.restriktion));
  });
}

let klickPopup = null;
function oeffneRestriktionPopup(p, lngLat) {
  klickPopup?.remove();
  klickPopup = new maplibregl.Popup({ closeOnClick: true }).setLngLat(lngLat).addTo(map);
  zeigeRestriktion(klickPopup, p, lngLat);
}
function kriterienAktiv() {
  const aktiv = {};
  document.querySelectorAll("[data-kriterium]").forEach((cb) => {
    aktiv[cb.dataset.kriterium] = cb.checked;
  });
  return aktiv;
}

// Verbindungsfunktionsstufe: mehrere angehakte Stufen gelten als ODER
// (ein Way hat genau eine VFS); ohne Haken wird die VFS nicht geprueft.
function vfsPasst(props, aktiv) {
  const gewaehlt = ["I", "II", "III"].filter((v) => aktiv["vfs_" + v.toLowerCase()]);
  return gewaehlt.length === 0 || gewaehlt.includes(props.vfs);
}

// Grundbedingung restriktionsfrei + alle angehakten Kriterien (UND).
function erfuelltKriterien(props, aktiv) {
  if (!props.restriktionsfrei) return false;
  return (
    (!aktiv.unsensibel || props.unsensibel) &&
    (!aktiv.anbaufrei || props.anbaufrei) &&
    (!aktiv.hvs || props.hvs) &&
    vfsPasst(props, aktiv)
  );
}

function wegStatus(props, aktiv) {
  if (!props.restriktionsfrei) return { vorrang: false, status: "restriktion", manuell: null };
  const nachKriterium = erfuelltKriterien(props, aktiv);
  if (manuell.has(props.osm_id)) {
    const wert = manuell.get(props.osm_id);
    if (wert && !nachKriterium) return { vorrang: true, status: "manuell_plus", manuell: "hinzugefuegt" };
    if (!wert && nachKriterium) return { vorrang: false, status: "manuell_minus", manuell: "entfernt" };
    // Handentscheidung stimmt mit den Kriterien ueberein -> keine Abweichung
  }
  return { vorrang: nachKriterium, status: nachKriterium ? "vorrang" : "kein", manuell: null };
}

function aktualisiere() {
  if (!map.getSource("kandidaten")) return;
  const aktiv = kriterienAktiv();
  let anzahl = 0, km = 0, gesamtKm = 0, plus = 0, minus = 0, mitRestriktion = 0;
  kandidaten.forEach((f) => {
    const s = wegStatus(f.properties, aktiv);
    f.properties.status = s.status;
    f.properties.vorrang = s.vorrang;
    f.properties.manuell = s.manuell;
    gesamtKm += f.properties.len_m / 1000;
    if (s.status === "restriktion") mitRestriktion += 1;
    if (s.vorrang) {
      anzahl += 1;
      km += f.properties.len_m / 1000;
    }
    if (s.manuell === "hinzugefuegt") plus += 1;
    if (s.manuell === "entfernt") minus += 1;
  });
  extras.forEach((f) => {
    f.properties.status = "manuell_plus";
    f.properties.vorrang = true;
    f.properties.manuell = "hinzugefuegt";
    anzahl += 1;
    km += f.properties.len_m / 1000;
    gesamtKm += f.properties.len_m / 1000;
  });
  map.getSource("kandidaten").setData({ type: "FeatureCollection", features: [...kandidaten, ...extras.values()] });
  const zahl = (x, d = 0) => x.toLocaleString("de-DE", { maximumFractionDigits: d });
  document.getElementById("statistik").innerHTML =
    `<strong>${zahl(anzahl)}</strong> von ${zahl(kandidaten.length + extras.size)} Segmenten markiert` +
    ` (${zahl(km, 1)} von ${zahl(gesamtKm, 1)} km)` +
    `<br>manuell hinzugefügt: ${plus + extras.size}` +
    (extras.size ? ` (davon ${extras.size} außerhalb des Ergebnisnetzes)` : "") +
    `, manuell entfernt: ${minus}` +
    (mitRestriktion ? `<br>Segmente mit Restriktion (nicht wählbar): ${mitRestriktion}` : "");
  document.getElementById("reset-btn").disabled = manuell.size === 0 && extras.size === 0;
  document.getElementById("export-btn").disabled = kandidaten.length === 0;
  planeOsmNetz();
  if (typeof wirkungAktualisiert === "function") wirkungAktualisiert();
}

function zeigeInfo(props) {
  const zeilen = [
    ["OSM-Way", `<a href="https://www.openstreetmap.org/way/${props.osm_id}" target="_blank" rel="noopener">${props.osm_id}</a>`],
    ["Name / Ref", [props.name, props.ref].filter(Boolean).join(" / ") || "–"],
    ["Straßenklasse (OSM)", props.highway],
    ["VFS", props.vfs || "– (außerhalb des Ergebnisnetzes)"],
    ["Länge", `${Math.round(props.len_m)} m`],
    ["Restriktionsfrei", props.restriktionsfrei ? "ja" : "nein"],
    ["Unsensibel", props.unsensibel ? "ja" : "nein"],
    ["Anbaufrei", props.anbaufrei ? "ja" : "nein"],
    ["Hauptverkehrsstraße", props.hvs ? "ja" : "nein"],
    ["Vorrangroute", props.vorrang ? "ja" : "nein"],
  ];
  document.getElementById("info").innerHTML = zeilen.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("");
}

function fehler(text) {
  statusEl.textContent = text;
}

async function ladeKandidaten() {
  let uebergabe = null;
  try {
    uebergabe = JSON.parse(localStorage.getItem(UEBERGABE_KEY));
  } catch (err) {
    uebergabe = null;
  }
  if (!uebergabe || !uebergabe.features) {
    document.getElementById("quelle").textContent = "Kein Ergebnisnetz übergeben.";
    fehler("Bitte im Hauptfenster bei einem Ergebnisnetz auf „Vorrangrouten ableiten“ klicken.");
    return;
  }
  quelleLabel = uebergabe.label || "";
  relationen = uebergabe.relationen || [];
  document.getElementById("quelle").innerHTML = `Quelle: <strong>${quelleLabel.replace(/</g, "&lt;")}</strong>`;
  const response = await fetch("/api/vorrangnetz/kandidaten", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ features: uebergabe.features }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    fehler(body.detail || `Fehler ${response.status}`);
    return;
  }
  const body = await response.json();
  kandidaten = body.features;
  kandidatenIds = new Set(kandidaten.map((k) => k.properties.osm_id));
  if (body.uebersprungen) {
    fehler(`${body.uebersprungen} Ways des Ergebnisnetzes fehlen in der Attributtabelle und sind nicht enthalten.`);
  }
  const bounds = new maplibregl.LngLatBounds();
  kandidaten.forEach((f) => {
    const koordinaten = f.geometry.type === "LineString" ? f.geometry.coordinates : f.geometry.coordinates.flat();
    koordinaten.forEach((c) => bounds.extend(c));
  });
  if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 40, animate: false });
  aktualisiere();
}

// --- Restriktionen im Kartenausschnitt ------------------------------------
let restriktionenTimer = null;
let restriktionenAnfrage = 0;

function ladeRestriktionen() {
  const cb = document.getElementById("restriktionen-cb");
  const hinweis = document.getElementById("restriktionen-hinweis");
  const quelle = map.getSource("restriktionen");
  if (!quelle || aktiverTab !== "vorrang") return;
  if (!cb.checked) {
    quelle.setData({ type: "FeatureCollection", features: [] });
    hinweis.textContent = "";
    return;
  }
  if (map.getZoom() < RESTRIKTION_MIN_ZOOM) {
    quelle.setData({ type: "FeatureCollection", features: [] });
    hinweis.textContent = `Bitte auf Zoomstufe ${RESTRIKTION_MIN_ZOOM} oder höher vergrößern.`;
    return;
  }
  const b = map.getBounds();
  const params = new URLSearchParams({
    min_lon: b.getWest(), min_lat: b.getSouth(), max_lon: b.getEast(), max_lat: b.getNorth(),
  });
  const nr = ++restriktionenAnfrage;
  fetch(`/api/vorrangnetz/restriktionen?${params}`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Fehler ${r.status}`))))
    .then((geojson) => {
      if (nr !== restriktionenAnfrage) return; // veraltete Antwort
      quelle.setData(geojson);
      hinweis.textContent = geojson.truncated
        ? "Nur ein Teil der Restriktionen ist dargestellt, bitte weiter hineinzoomen."
        : `${geojson.features.length} Segmente mit Restriktion im Ausschnitt.`;
    })
    .catch((err) => (hinweis.textContent = String(err.message || err)));
}

// --- OSM-Netz ausserhalb des Ergebnisnetzes ---------------------------------
let osmNetzTimer = null;
let osmNetzAnfrage = 0;

function ladeOsmNetz() {
  const cb = document.getElementById("osmnetz-cb");
  const hinweis = document.getElementById("osmnetz-hinweis");
  const quelle = map.getSource("osmnetz");
  if (!quelle || aktiverTab !== "vorrang") return;
  const leer = { type: "FeatureCollection", features: [] };
  if (!cb.checked) {
    quelle.setData(leer);
    hinweis.textContent = "";
    return;
  }
  if (map.getZoom() < OSM_NETZ_MIN_ZOOM) {
    quelle.setData(leer);
    hinweis.textContent = `Bitte auf Zoomstufe ${OSM_NETZ_MIN_ZOOM} oder höher vergrößern.`;
    return;
  }
  const b = map.getBounds();
  const nurHvs = map.getZoom() < OSM_NETZ_ALLE_ZOOM;
  const params = new URLSearchParams({
    min_lon: b.getWest(), min_lat: b.getSouth(), max_lon: b.getEast(), max_lat: b.getNorth(),
    nur_hvs: nurHvs,
  });
  const nr = ++osmNetzAnfrage;
  fetch(`/api/vorrangnetz/osm_netz?${params}`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Fehler ${r.status}`))))
    .then((geojson) => {
      if (nr !== osmNetzAnfrage) return; // veraltete Antwort
      // Ways des Ergebnisnetzes und bereits aufgenommene Ways liegen in der Kandidatenebene
      geojson.features = geojson.features.filter(
        (f) => !kandidatenIds.has(f.properties.osm_id) && !extras.has(f.properties.osm_id));
      quelle.setData(geojson);
      hinweis.textContent = geojson.truncated
        ? "Nur ein Teil des Netzes ist dargestellt, bitte weiter hineinzoomen."
        : `${geojson.features.length} weitere Segmente im Ausschnitt` +
          (nurHvs ? ` (nur Hauptverkehrsstraßen, ab höherer Zoomstufe alle Straßen).` : ".");
    })
    .catch((err) => (hinweis.textContent = String(err.message || err)));
}

function planeOsmNetz() {
  clearTimeout(osmNetzTimer);
  osmNetzTimer = setTimeout(ladeOsmNetz, 300);
}

function planeRestriktionen() {
  clearTimeout(restriktionenTimer);
  restriktionenTimer = setTimeout(ladeRestriktionen, 300);
}

map.on("load", () => {
  map.addSource("restriktionen", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({
    id: "restriktionen-linien",
    type: "line",
    source: "restriktionen",
    layout: { "line-cap": "butt" },
    paint: { "line-color": FARBEN.restriktion, "line-width": 3, "line-opacity": 0.9 },
  });

  map.addSource("osmnetz", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({
    id: "osmnetz-linien",
    type: "line",
    source: "osmnetz",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": "#b8b8b8", // hellgrau: weiteres OSM-Netz
      "line-width": ["interpolate", ["linear"], ["zoom"], 11, 2.5, 14, 4.5],
      "line-opacity": 0.9,
    },
  });

  map.addSource("kandidaten", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({
    id: "kandidaten-linien",
    type: "line",
    source: "kandidaten",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": [
        "match", ["get", "status"],
        "vorrang", FARBEN.vorrang,
        "manuell_plus", FARBEN.manuell_plus,
        "manuell_minus", FARBEN.manuell_minus,
        "restriktion", FARBEN.restriktion,
        FARBEN.kein,
      ],
      "line-width": BREITE_AUSDRUCK,
      "line-opacity": ["match", ["get", "status"], "kein", 0.7, 0.95],
    },
  });
  // breite, fast unsichtbare Trefferflaeche, damit duenne Linien klickbar sind
  map.addLayer({
    id: "kandidaten-treffer",
    type: "line",
    source: "kandidaten",
    paint: { "line-width": 14, "line-opacity": 0.01, "line-color": "#000" },
  });

  map.addLayer({
    id: "osmnetz-treffer",
    type: "line",
    source: "osmnetz",
    paint: { "line-width": 12, "line-opacity": 0.01, "line-color": "#000" },
  }, "kandidaten-linien");

  // OSM-Way ausserhalb des Ergebnisnetzes: Klick nimmt ihn von Hand auf
  map.on("click", "osmnetz-treffer", (e) => {
    const f = e.features[0];
    const id = f.properties.osm_id;
    if (kandidatenIds.has(id) || extras.has(id)) return;
    const kopie = JSON.parse(JSON.stringify({
      type: "Feature", properties: f.properties, geometry: f.geometry,
    }));
    kopie.properties.vfs = null;
    extras.set(id, kopie);
    fehler("");
    aktualisiere();
    ladeOsmNetz();
    zeigeInfo({ ...kopie.properties, vorrang: true });
  });
  map.on("mouseenter", "osmnetz-treffer", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "osmnetz-treffer", () => (map.getCanvas().style.cursor = ""));
  map.on("click", "restriktionen-linien", (e) => {
    fehler("");
    oeffneRestriktionPopup(e.features[0].properties, e.lngLat);
  });

  map.on("click", "kandidaten-treffer", (e) => {
    const id = e.features[0].properties.osm_id;
    if (extras.has(id)) {
      // von Hand aufgenommener Way ausserhalb des Ergebnisnetzes: Klick nimmt ihn wieder heraus
      extras.delete(id);
      fehler("");
      aktualisiere();
      ladeOsmNetz();
      return;
    }
    const element = findeWeg(id);
    if (!element) return;
    const aktiv = kriterienAktiv();
    if (!element.properties.restriktionsfrei) {
      fehler("");
      zeigeInfo(element.properties);
      oeffneRestriktionPopup(element.properties, e.lngLat);
      return;
    }
    fehler("");
    const nachKriterium = erfuelltKriterien(element.properties, aktiv);
    const neu = !wegStatus(element.properties, aktiv).vorrang;
    if (neu === nachKriterium) manuell.delete(id);
    else manuell.set(id, neu);
    aktualisiere();
    zeigeInfo(element.properties);
  });
  map.on("mouseenter", "kandidaten-treffer", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "kandidaten-treffer", () => (map.getCanvas().style.cursor = ""));

  const restriktionPopup = new maplibregl.Popup({ closeButton: false, closeOnClick: false });
  map.on("mousemove", "restriktionen-linien", (e) => {
    const p = e.features[0].properties;
    if (klickPopup?.isOpen()) return;
    restriktionPopup.setLngLat(e.lngLat);
    if (!restriktionPopup.isOpen() || restriktionPopup.vzOsmId !== p.osm_id) {
      restriktionPopup.addTo(map);
      zeigeRestriktion(restriktionPopup, p, e.lngLat);
    }
  });
  map.on("mouseleave", "restriktionen-linien", () => restriktionPopup.remove());

  map.on("moveend", planeRestriktionen);
  map.on("moveend", planeOsmNetz);
  ladeKandidaten()
    .then(ladeRestriktionen)
    .then(ladeOsmNetz)
    .catch((err) => fehler(String(err)));
});

document.querySelectorAll("[data-kriterium]").forEach((cb) => cb.addEventListener("change", aktualisiere));
document.getElementById("restriktionen-cb").addEventListener("change", ladeRestriktionen);
document.getElementById("osmnetz-cb").addEventListener("change", ladeOsmNetz);
document.getElementById("reset-btn").onclick = () => {
  manuell.clear();
  extras.clear();
  aktualisiere();
  ladeOsmNetz();
};

document.getElementById("export-btn").onclick = async () => {
  fehler("");
  const ways = [...kandidaten, ...extras.values()].map((f) => ({
    osm_id: f.properties.osm_id,
    vorrang: Boolean(f.properties.vorrang),
    manuell: f.properties.manuell || null,
    im_ergebnisnetz: kandidatenIds.has(f.properties.osm_id),
  }));
  const response = await fetch("/api/vorrangnetz/export_gpkg", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ways,
      kriterien: kriterienAktiv(),
      quelle: quelleLabel,
      dateiname: document.getElementById("dateiname").value || null,
    }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    fehler(body.detail || `Fehler ${response.status}`);
    return;
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const disposition = response.headers.get("Content-Disposition") || "";
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  a.download = m ? decodeURIComponent(m[1]) : "lkw_vorrangnetz.gpkg";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};

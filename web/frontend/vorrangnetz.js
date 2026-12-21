// Vorrangnetz ableiten (experimentell) -- eigenes Fenster, siehe WEB_SPEC.md.
// Das Hauptfenster uebergibt ein Ergebnisnetz per localStorage (nur Way-IDs
// mit hoechster VFS); das Backend liefert Geometrie und Attribute.
//
// Logik: Grundbedingung ist immer "restriktionsfrei". Zusaetzlich angehakte
// Kriterien muessen ALLE zutreffen (UND) -- mehr Haken, kleineres Netz. Von
// Hand lassen sich restriktionsfreie Segmente aufnehmen und entfernen.

const UEBERGABE_KEY = "lkw_vorrang_uebergabe";
const FARBEN = {
  vorrang: "#1b9e77",
  manuell_plus: "#1f78b4",
  manuell_minus: "#e31a1c",
  kein: "#999999",
  restriktion: "#7b3294",
};
// dieselben Linienstaerken je VFS wie in der Hauptseite (VFS_LINE_WIDTH_PX in app.js)
const VFS_BREITE = { I: 4.8, II: 3.0, III: 1.8, IV: 0.8 };
const BREITE_AUSDRUCK = ["match", ["get", "vfs"], "I", VFS_BREITE.I, "II", VFS_BREITE.II, "III", VFS_BREITE.III, "IV", VFS_BREITE.IV, 1.5];
const RESTRIKTION_MIN_ZOOM = 11;
const RESTRIKTION_TEXT = {
  verbot: "Fahrverbot",
  anlieger: "Anlieger frei",
  richtung: "Richtungssperre",
  begrenzung: "Grenzwert unter Maßen des Bemessungs-Lkw",
};

const statusEl = document.getElementById("status");
const map = new maplibregl.Map({
  container: "map",
  style: "https://tiles.openfreemap.org/styles/liberty",
  center: [7.46, 51.51],
  zoom: 8,
});
map.addControl(new maplibregl.NavigationControl(), "top-left");

let quelleLabel = "";
let kandidaten = []; // GeoJSON-Features des Ergebnisnetzes
const manuell = new Map(); // osm_id -> true (hinzugefuegt) | false (entfernt)

function restriktionText(code) {
  return (code || "").split(",").filter(Boolean).map((c) => RESTRIKTION_TEXT[c] || c).join(", ");
}

function kriterienAktiv() {
  const aktiv = {};
  document.querySelectorAll("[data-kriterium]").forEach((cb) => {
    aktiv[cb.dataset.kriterium] = cb.checked;
  });
  return aktiv;
}

// Grundbedingung restriktionsfrei + alle angehakten Kriterien (UND).
function erfuelltKriterien(props, aktiv) {
  if (!props.restriktionsfrei) return false;
  return (
    (!aktiv.unsensibel || props.unsensibel) &&
    (!aktiv.anbaufrei || props.anbaufrei) &&
    (!aktiv.hvs || props.hvs) &&
    (!aktiv.vfs_i_iii || ["I", "II", "III"].includes(props.vfs))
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
  map.getSource("kandidaten").setData({ type: "FeatureCollection", features: kandidaten });
  const zahl = (x, d = 0) => x.toLocaleString("de-DE", { maximumFractionDigits: d });
  document.getElementById("statistik").innerHTML =
    `<strong>${zahl(anzahl)}</strong> von ${zahl(kandidaten.length)} Segmenten markiert` +
    ` (${zahl(km, 1)} von ${zahl(gesamtKm, 1)} km)` +
    `<br>manuell hinzugefügt: ${plus}, manuell entfernt: ${minus}` +
    (mitRestriktion ? `<br>Segmente mit Restriktion (nicht wählbar): ${mitRestriktion}` : "");
  document.getElementById("reset-btn").disabled = manuell.size === 0;
  document.getElementById("export-btn").disabled = kandidaten.length === 0;
}

function zeigeInfo(props) {
  const zeilen = [
    ["OSM-Way", `<a href="https://www.openstreetmap.org/way/${props.osm_id}" target="_blank" rel="noopener">${props.osm_id}</a>`],
    ["Name / Ref", [props.name, props.ref].filter(Boolean).join(" / ") || "–"],
    ["Straßenklasse (OSM)", props.highway],
    ["VFS", props.vfs],
    ["Länge", `${Math.round(props.len_m)} m`],
    ["Restriktionsfrei", props.restriktionsfrei ? "ja" : `nein (${restriktionText(props.restriktion)})`],
    ["Unsensibel", props.unsensibel ? "ja" : "nein"],
    ["Anbaufrei", props.anbaufrei ? "ja" : "nein"],
    ["Hauptverkehrsstraße", props.hvs ? "ja" : "nein"],
    ["Vorrangnetz", props.vorrang ? "ja" : "nein"],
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
    fehler("Bitte im Hauptfenster bei einem Ergebnisnetz auf „★ Vorrangnetz ableiten“ klicken.");
    return;
  }
  quelleLabel = uebergabe.label || "";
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
  if (!quelle) return;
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
    paint: { "line-color": FARBEN.restriktion, "line-width": 3, "line-dasharray": [2, 1.5], "line-opacity": 0.9 },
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

  map.on("click", "kandidaten-treffer", (e) => {
    const id = e.features[0].properties.osm_id;
    const element = kandidaten.find((k) => k.properties.osm_id === id);
    if (!element) return;
    const aktiv = kriterienAktiv();
    if (!element.properties.restriktionsfrei) {
      fehler("Segment mit Restriktion: gehört nicht zum Vorrangnetz und lässt sich nicht aufnehmen.");
      zeigeInfo(element.properties);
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
    restriktionPopup
      .setLngLat(e.lngLat)
      .setHTML(
        `<strong>${[p.name, p.ref].filter(Boolean).join(" / ") || "ohne Namen"}</strong><br>` +
        `${restriktionText(p.restriktion)}<br><small>OSM-Way ${p.osm_id}</small>`
      )
      .addTo(map);
  });
  map.on("mouseleave", "restriktionen-linien", () => restriktionPopup.remove());

  map.on("moveend", planeRestriktionen);
  ladeKandidaten()
    .then(ladeRestriktionen)
    .catch((err) => fehler(String(err)));
});

document.querySelectorAll("[data-kriterium]").forEach((cb) => cb.addEventListener("change", aktualisiere));
document.getElementById("restriktionen-cb").addEventListener("change", ladeRestriktionen);
document.getElementById("reset-btn").onclick = () => {
  manuell.clear();
  aktualisiere();
};

document.getElementById("export-btn").onclick = async () => {
  fehler("");
  const ways = kandidaten.map((f) => ({
    osm_id: f.properties.osm_id,
    vorrang: Boolean(f.properties.vorrang),
    manuell: f.properties.manuell || null,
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

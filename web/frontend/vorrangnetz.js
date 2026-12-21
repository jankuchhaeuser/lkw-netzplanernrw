// Vorrangnetz ableiten (experimentell) -- eigenes Fenster, siehe WEB_SPEC.md.
// Das Hauptfenster uebergibt ein Ergebnisnetz per localStorage (nur Way-IDs
// mit hoechster VFS); das Backend liefert Geometrie und Attribute.

const UEBERGABE_KEY = "lkw_vorrang_uebergabe";
const KRITERIEN = ["restriktionsfrei", "unsensibel", "anbaufrei", "hvs", "vfs_i_iii"];
const FARBEN = {
  vorrang: "#1b9e77",
  manuell_plus: "#1f78b4",
  manuell_minus: "#e31a1c",
  kein: "#999999",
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

function kriterienAktiv() {
  const aktiv = {};
  document.querySelectorAll("[data-kriterium]").forEach((cb) => {
    aktiv[cb.dataset.kriterium] = cb.checked;
  });
  return aktiv;
}

// ODER-Verknuepfung der angehakten Kriterien; ohne Haken ist nichts markiert.
function erfuelltKriterien(props, aktiv) {
  return (
    (aktiv.restriktionsfrei && props.restriktionsfrei) ||
    (aktiv.unsensibel && props.unsensibel) ||
    (aktiv.anbaufrei && props.anbaufrei) ||
    (aktiv.hvs && props.hvs) ||
    (aktiv.vfs_i_iii && ["I", "II", "III"].includes(props.vfs))
  );
}

function wegStatus(props, aktiv) {
  const nachKriterium = Boolean(erfuelltKriterien(props, aktiv));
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
  let anzahl = 0, km = 0, gesamtKm = 0, plus = 0, minus = 0;
  kandidaten.forEach((f) => {
    const s = wegStatus(f.properties, aktiv);
    f.properties.status = s.status;
    f.properties.vorrang = s.vorrang;
    f.properties.manuell = s.manuell;
    gesamtKm += f.properties.len_m / 1000;
    if (s.vorrang) {
      anzahl += 1;
      km += f.properties.len_m / 1000;
    }
    if (s.manuell === "hinzugefuegt") plus += 1;
    if (s.manuell === "entfernt") minus += 1;
  });
  map.getSource("kandidaten").setData({ type: "FeatureCollection", features: kandidaten });
  document.getElementById("statistik").innerHTML =
    `<strong>${anzahl.toLocaleString("de-DE")}</strong> von ${kandidaten.length.toLocaleString("de-DE")} Segmenten markiert` +
    ` (${km.toLocaleString("de-DE", { maximumFractionDigits: 1 })} von ${gesamtKm.toLocaleString("de-DE", { maximumFractionDigits: 1 })} km)` +
    `<br>manuell hinzugefügt: ${plus}, manuell entfernt: ${minus}`;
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
    ["Restriktionsfrei", props.restriktionsfrei ? "ja" : `nein (${props.restriktion})`],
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
    fehler("Bitte im Hauptfenster bei einem Ergebnisnetz auf ★ klicken.");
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

map.on("load", () => {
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
        FARBEN.kein,
      ],
      "line-width": [
        "match", ["get", "status"],
        "kein", 2,
        5,
      ],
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
    const f = e.features[0];
    const id = f.properties.osm_id;
    const element = kandidaten.find((k) => k.properties.osm_id === id);
    if (!element) return;
    const aktiv = kriterienAktiv();
    const nachKriterium = Boolean(erfuelltKriterien(element.properties, aktiv));
    const jetztVorrang = wegStatus(element.properties, aktiv).vorrang;
    const neu = !jetztVorrang;
    if (neu === nachKriterium) manuell.delete(id);
    else manuell.set(id, neu);
    aktualisiere();
    zeigeInfo(element.properties);
  });
  map.on("mouseenter", "kandidaten-treffer", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "kandidaten-treffer", () => (map.getCanvas().style.cursor = ""));
  ladeKandidaten().catch((err) => fehler(String(err)));
});

document.querySelectorAll("[data-kriterium]").forEach((cb) => cb.addEventListener("change", aktualisiere));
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

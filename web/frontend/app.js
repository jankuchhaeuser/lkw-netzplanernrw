// Lkw-NetzplanerNRW -- Web-Frontend (Netzbildung fuer eine kleine
// Verflechtungsmatrix). Kein Build-Tooling, reines MapLibre GL JS.

// VFS-Linienbreite 1:1 aus lkw_netzplanung_dialog.py uebernommen (VFS_LINE_WIDTH,
// dort in mm) auf Pixel skaliert -- zeigt weiterhin die Netzhierarchie ueber
// die Breite. Die Farbe zeigt stattdessen den Netzzustand (siehe
// NETZZUSTAND_FARBEN unten), da bei mehreren gleichzeitig angehakten
// Ergebnisnetzen sonst nicht erkennbar ist, welche Linie zu welchem Lauf gehoert.
const VFS_LINE_WIDTH_PX = { I: 4.8, II: 3.0, III: 1.8, IV: 0.8 };

// Feste Farbzuordnung je Netzzustand (Nullfall + Planfall je Ziel-SAQ A-F),
// gemeinsam genutzt fuer die Ergebnis-Linien und die Netzsegmentierung, damit
// beide Ebenen konsistent lesbar sind. Schluessel entsprechen den Werten von
// vorgabe_saq_iterationsschritt ("nullfall"/"planfall_a".."planfall_f").
const NETZZUSTAND_FARBEN = {
  nullfall: "#000000",
  planfall_a: "#e6194b",
  planfall_b: "#f58231",
  planfall_c: "#3cb44b",
  planfall_d: "#4363d8",
  planfall_e: "#911eb4",
  planfall_f: "#42d4f4",
};
const NETZZUSTAND_FARBE_FALLBACK = "#999999";

function netzzustandLabelFor(key) {
  if (key === "nullfall") return "Nullfall";
  return `Planfall (Ziel SAQ ${key.split("_")[1].toUpperCase()})`;
}

// Baut eine MapLibre-match-Expression Netzzustand -> Farbe fuer die
// Segmentierung (ein Feature je Netzzustand+OSM-Kante). Ergebnisnetze haben
// stattdessen eine eigene Farbe je Netz, siehe freieNetzFarbe().
function netzzustandFarbeExpression(propertyName) {
  const pairs = [];
  Object.keys(NETZZUSTAND_FARBEN).forEach((key) => {
    pairs.push(propertyName === "netzzustand" ? netzzustandLabelFor(key) : key, NETZZUSTAND_FARBEN[key]);
  });
  return ["match", ["get", propertyName], ...pairs, NETZZUSTAND_FARBE_FALLBACK];
}

// Hellt (amount > 0) oder verdunkelt (amount < 0) eine #rrggbb-Farbe um den
// angegebenen Anteil (0..1) in Richtung Weiss/Schwarz.
function hexSchattierung(hex, amount) {
  const num = parseInt(hex.slice(1), 16);
  const kanal = (shift) => {
    const c = (num >> shift) & 0xff;
    const ziel = amount >= 0 ? 255 : 0;
    return Math.round(c + (ziel - c) * Math.abs(amount));
  };
  return "#" + [16, 8, 0].map((shift) => kanal(shift).toString(16).padStart(2, "0")).join("");
}

const CAPTURE_COLORS = { zentralitaet: "#d7191c", anbindungspunkt: "#2c7bb6" };

const OSM_NETZ_SOURCE_ID = "osm-netz";
const OSM_NETZ_LINE_LAYER_ID = "osm-netz-linien";
const OSM_NETZ_LABEL_LAYER_ID = "osm-netz-beschriftung";
const OSM_NETZ_MIN_ZOOM = 13;

// Amtliche WFS-Referenzlayer (nur NRW), 1:1 aus lkw_netzplanung_dialog.py
// uebernommen (SEVAS_FARBE/ALKIS_NUTZARTEN_FARBEN dort). Anders als im
// Plugin (ein Vollabruf, danach nur Sichtbarkeits-Umschaltung) holt die
// Web-Variante wie das OSM-Netz oben viewport-begrenzt per Bounding Box --
// ein Komplettabruf fuer ganz NRW waere im Browser (anders als in QGIS)
// nicht praktikabel.
const SEVAS_SOURCE_ID = "sevas";
const SEVAS_LAYER_ID = "sevas-linien";
const SEVAS_FARBE = "#ff0000";

const ALKIS_SOURCE_ID = "alkis";
const ALKIS_FILL_LAYER_ID = "alkis-flaechen";
const ALKIS_LABEL_LAYER_ID = "alkis-beschriftung";
// Im Plugin skalenabhaengig (ab 1:300, siehe ALKIS_BEZEICHNUNG_MAX_MASSSTAB
// in lkw_netzplanung_dialog.py) -- eine Print-Massstabszahl laesst sich
// nicht verlustfrei auf einen Web-Mercator-Zoomlevel uebertragen (abhaengig
// von Breitengrad/DPI-Annahme), daher hier ein fester, sehr hoher Zoomlevel
// als Naeherung statt eines exakt umgerechneten Werts.
const ALKIS_BEZ_MIN_ZOOM = 18;
// Viridis-Skala, 1:1 aus ALKIS_NUTZARTEN_FARBEN in lkw_netzplanung_dialog.py.
const ALKIS_NUTZARTEN_FARBEN = {
  "Industrie- und Gewerbefläche": "#440154",
  "Fläche gemischter Nutzung": "#414487",
  "Fläche besonderer funktionaler Prägung": "#2a788e",
  "Friedhof": "#22a884",
  "Sport-, Freizeit- und Erholungsfläche": "#7ad151",
  "Wohnbaufläche": "#fde725",
};

// Bundesweiter WFS (BKG) -- Gemeindegrenzen aus den Verwaltungsgebieten
// 1:250.000 (VG250), anders als SEVAS/ALKIS oben nicht auf NRW beschraenkt.
// Lizenz "Datenlizenz Deutschland Namensnennung 2.0" (dl-de/by-2-0)
// verlangt verlinkte Namensnennung von BKG und Lizenz -- ueber die
// "attribution" der Source unten umgesetzt, damit sie in der
// MapLibre-eigenen Attribution-Kontrolle (unten rechts) erscheint, statt
// eine eigene Lizenztext-UI nachzubauen.
const VG250_GEM_SOURCE_ID = "vg250-gem";
const VG250_GEM_LINE_LAYER_ID = "vg250-gem-linien";
const VG250_GEM_LABEL_LAYER_ID = "vg250-gem-beschriftung";
const VG250_GEM_FARBE = "#000000";
const VG250_ATTRIBUTION =
  '© <a href="https://www.bkg.bund.de" target="_blank" rel="noopener">BKG</a> ' +
  new Date().getFullYear() +
  ' <a href="https://www.govdata.de/dl-de/by-2-0" target="_blank" rel="noopener">dl-de/by-2-0</a>';

const RESULT_SOURCE_ID = "ergebnis";
const RESULT_LAYER_ID = "ergebnis-linien";

const SEGMENTIERUNG_SOURCE_ID = "segmentierung";
const SEGMENTIERUNG_LINE_LAYER_ID = "segmentierung-linien";
const SEGMENTIERUNG_HERVORHEBUNG_LAYER_ID = "segmentierung-hervorhebung";

const VERFLECHTUNGSMATRIX_SOURCE_ID = "verflechtungsmatrix";
const VERFLECHTUNGSMATRIX_LAYER_ID = "verflechtungsmatrix-linien";
// 1:1 aus VERKEHRSART_FARBEN in lkw_netzplanung_dialog.py uebernommen, damit
// die Web-Vorschau farblich zur Plugin-Vorschau passt.
const VERKEHRSART_FARBEN = { quell_ziel: "#1f78b4", binnen: "#33a02c", durchgang: "#6a3d9a" };

// Feste Stapelreihenfolge (unten -> oben), unabhaengig davon, in welcher
// Reihenfolge die Layer lazy angelegt werden (siehe addLayerOrdered()).
const LAYER_STACK_ORDER = [
  ALKIS_FILL_LAYER_ID, ALKIS_LABEL_LAYER_ID,
  SEGMENTIERUNG_LINE_LAYER_ID, SEGMENTIERUNG_HERVORHEBUNG_LAYER_ID,
  OSM_NETZ_LINE_LAYER_ID, OSM_NETZ_LABEL_LAYER_ID,
  SEVAS_LAYER_ID,
  VG250_GEM_LINE_LAYER_ID, VG250_GEM_LABEL_LAYER_ID,
  VERFLECHTUNGSMATRIX_LAYER_ID, RESULT_LAYER_ID,
];

function addLayerOrdered(layerSpec) {
  const idx = LAYER_STACK_ORDER.indexOf(layerSpec.id);
  let beforeId;
  for (let i = idx + 1; i < LAYER_STACK_ORDER.length; i++) {
    if (map.getLayer(LAYER_STACK_ORDER[i])) { beforeId = LAYER_STACK_ORDER[i]; break; }
  }
  map.addLayer(layerSpec, beforeId);
}

const NETZANPASSUNG_AKTION_LABELS = {
  sperren: "Sperren",
  geschwindigkeit_begrenzen: "Geschwindigkeit begrenzen",
  prioritaet_aendern: "Priorität ändern",
};

// Gespeicherter Wert (ASCII, kompatibel mit core/relations.py und dem
// GeoPackage-Exportformat) vs. Anzeigetext mit korrekter Rechtschreibung --
// 1:1 aus STRASSENKLASSE_ANZEIGE in lkw_netzplanung_dialog.py uebernommen.
const STRASSENKLASSE_ANZEIGE = {
  Bundesstrasse: "Bundesstraße",
  Landesstrasse: "Landesstraße",
  Kreisstrasse: "Kreisstraße",
  Sonstige_HVS: "Sonstige HVS",
};
function strassenklasseAnzeige(wert) {
  return STRASSENKLASSE_ANZEIGE[wert] || wert;
}

const state = {
  zentralitaeten: [],
  anbindungspunkte: [],
  netzanpassungRegeln: [],
  verflechtungsregeln: null, // null = Standard, sonst eigene Regeln (regeln.js)
  ergebnisse: [], // { id, label, geojson, visible }
  config: {
    hierarchiestufen: ["A", "B", "C", "D"],
    strassenklassen: ["Bundesstrasse", "Landesstrasse", "Kreisstrasse", "Sonstige_HVS"],
    saq_options: ["A", "B", "C", "D", "E", "F"],
    netzanpassung_aktionen: ["sperren", "geschwindigkeit_begrenzen", "prioritaet_aendern"],
    netzanpassung_aktionen_mit_wert: ["geschwindigkeit_begrenzen", "prioritaet_aendern"],
  },
};

const map = new maplibregl.Map({
  container: "map",
  style: "https://tiles.openfreemap.org/styles/liberty",
  center: [7.46, 51.51], // Raum Dortmund, NRW
  zoom: 8,
  attributionControl: { compact: false, customAttribution: '<a href="https://maplibre.org/" target="_blank">MapLibre</a>' }, // bleibt aufgeklappt
});
map.addControl(new maplibregl.NavigationControl(), "top-left");

function currentCaptureMode() {
  return document.querySelector('input[name="capture-mode"]:checked').value;
}

function categoryFieldFor(kind) {
  return kind === "zentralitaet" ? "hierarchiestufe" : "strassenklasse";
}

function categoryOptionsFor(kind) {
  return kind === "zentralitaet" ? state.config.hierarchiestufen : state.config.strassenklassen;
}

function addPoint(kind, name, category, lon, lat) {
  const marker = new maplibregl.Marker({ color: CAPTURE_COLORS[kind], draggable: true })
    .setLngLat([lon, lat])
    .addTo(map);
  const field = categoryFieldFor(kind);
  const point = { name, lon, lat, marker };
  point[field] = category;
  // Verschieben aendert nur die in-memory Position; eine Neuberechnung
  // erfolgt erst durch einen expliziten Klick auf "Berechnen" (liest
  // state.zentralitaeten/anbindungspunkte ohnehin erst zu diesem Zeitpunkt
  // frisch aus, siehe berechnen-btn-Handler) -- kein renderLists() noetig,
  // da die Liste nie lon/lat anzeigt.
  marker.on("dragend", () => {
    const { lng, lat: neueLat } = marker.getLngLat();
    point.lon = lng;
    point.lat = neueLat;
    setStatus(`${point.name}: Position aktualisiert.`, "ok");
  });
  // stopPropagation, damit der Klick nicht zusaetzlich den "Hinzufuegen"-
  // Popup-Handler der Karte ausloest.
  marker.getElement().addEventListener("click", (ev) => {
    ev.stopPropagation();
    openPointEditPopup(kind, point);
  });
  state[kind === "zentralitaet" ? "zentralitaeten" : "anbindungspunkte"].push(point);
  renderLists();
}

function openPointEditPopup(kind, point) {
  const field = categoryFieldFor(kind);
  const options = categoryOptionsFor(kind);
  const label = kind === "zentralitaet" ? "Innergemeindliche Zentralität" : "Anbindungspunkt";

  const container = document.createElement("div");
  const form = document.createElement("form");
  form.innerHTML = `
    <strong>${label} bearbeiten</strong>
    <label>Name <input type="text" name="name" required /></label>
    <label>${field === "hierarchiestufe" ? "Hierarchiestufe" : "Straßenklasse"}
      <select name="category">${options.map((o) => `<option value="${o}">${escapeHtml(strassenklasseAnzeige(o))}</option>`).join("")}</select>
    </label>
    <button type="submit">Speichern</button>
  `;
  form.elements["name"].value = point.name;
  form.elements["category"].value = point[field];
  container.appendChild(form);

  const popup = new maplibregl.Popup({ closeOnClick: true })
    .setLngLat(point.marker.getLngLat())
    .setDOMContent(container)
    .addTo(map);

  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const name = form.elements["name"].value.trim();
    if (!name) return;
    point.name = name;
    point[field] = form.elements["category"].value;
    renderLists();
    setStatus(`${name}: Änderungen gespeichert.`, "ok");
    popup.remove();
  });
}

function removePoint(kind, index) {
  const list = kind === "zentralitaet" ? state.zentralitaeten : state.anbindungspunkte;
  list[index].marker.remove();
  list.splice(index, 1);
  renderLists();
}

// Aufwandsanzeige: Sekunden je Relation werden aus dem letzten Lauf je Modus
// gemerkt; ohne frueheren Lauf wird nur die Anzahl gezeigt.
let aufwandTimer = null;
let aufwandToken = 0;

function dauerText(sekunden) {
  if (sekunden < 90) return `${Math.max(1, Math.round(sekunden))} s`;
  if (sekunden < 5400) return `${Math.round(sekunden / 60)} min`;
  return `${(sekunden / 3600).toFixed(1).replace(".", ",")} h`;
}

function sekundenProRelation(mode, wert) {
  const key = `lkw_sek_pro_relation_${mode}`;
  try {
    if (wert !== undefined) localStorage.setItem(key, String(wert));
    return Number(localStorage.getItem(key)) || null;
  } catch {
    return null;
  }
}

function aktualisiereAufwand() {
  clearTimeout(aufwandTimer);
  aufwandTimer = setTimeout(async () => {
    const token = ++aufwandToken;
    const el = document.getElementById("berechnen-aufwand");
    const flags = {
      include_quell_ziel: document.getElementById("include-quell-ziel").checked,
      include_binnen: document.getElementById("include-binnen").checked,
      include_durchgang: document.getElementById("include-durchgang").checked,
    };
    if (state.zentralitaeten.length === 0 || !Object.values(flags).some(Boolean)) {
      el.textContent = "";
      return;
    }
    try {
      const resp = await fetch("/api/relationen_anzahl", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          zentralitaeten: state.zentralitaeten.map((p) => ({ name: p.name, hierarchiestufe: p.hierarchiestufe, lon: p.lon, lat: p.lat })),
          anbindungspunkte: state.anbindungspunkte.map((p) => ({ name: p.name, strassenklasse: p.strassenklasse, lon: p.lon, lat: p.lat })),
          ...flags,
          verflechtungsregeln: state.verflechtungsregeln,
        }),
      });
      if (!resp.ok) throw new Error();
      const { anzahl } = await resp.json();
      if (token !== aufwandToken) return;
      const rate = sekundenProRelation(document.querySelector('input[name="mode"]:checked').value);
      const dauer = rate && anzahl ? `, voraussichtlich ca. ${dauerText(anzahl * rate)}` : "";
      el.textContent = `Aufwand: ${anzahl.toLocaleString("de-DE")} Relation(en)${dauer}`;
    } catch {
      if (token === aufwandToken) el.textContent = "";
    }
  }, 300);
}

function renderLists() {
  aktualisiereAufwand();
  document.getElementById("zentralitaeten-count").textContent = state.zentralitaeten.length;
  document.getElementById("anbindungspunkte-count").textContent = state.anbindungspunkte.length;
  document.getElementById("schritt-1-info").textContent = `${state.zentralitaeten.length} · ${state.anbindungspunkte.length}`;

  const zList = document.getElementById("zentralitaeten-list");
  zList.innerHTML = "";
  state.zentralitaeten.forEach((p, i) => {
    const li = document.createElement("li");
    li.innerHTML = `<span>${escapeHtml(p.name)} (${p.hierarchiestufe})</span>`;
    li.appendChild(pointActionButtons("zentralitaet", p, i));
    zList.appendChild(li);
  });

  const aList = document.getElementById("anbindungspunkte-list");
  aList.innerHTML = "";
  state.anbindungspunkte.forEach((p, i) => {
    const li = document.createElement("li");
    li.innerHTML = `<span>${escapeHtml(p.name)} (${escapeHtml(strassenklasseAnzeige(p.strassenklasse))})</span>`;
    li.appendChild(pointActionButtons("anbindungspunkt", p, i));
    aList.appendChild(li);
  });
}

function pointActionButtons(kind, point, index) {
  const wrap = document.createElement("div");
  wrap.className = "ergebnis-aktionen";
  const editBtn = document.createElement("button");
  editBtn.className = "ergebnis-move-btn";
  editBtn.textContent = "✎";
  editBtn.title = "Bearbeiten";
  editBtn.onclick = () => {
    map.flyTo({ center: point.marker.getLngLat() });
    openPointEditPopup(kind, point);
  };
  wrap.appendChild(editBtn);
  const delBtn = document.createElement("button");
  delBtn.textContent = "×";
  delBtn.onclick = () => removePoint(kind, index);
  wrap.appendChild(delBtn);
  return wrap;
}

function renderNetzanpassungList() {
  const list = document.getElementById("netzanpassung-list");
  list.innerHTML = "";
  const anzahl = state.netzanpassungRegeln.length;
  document.getElementById("schritt-3-info").textContent = anzahl ? `${anzahl} Regel${anzahl === 1 ? "" : "n"}` : "optional";
  state.netzanpassungRegeln.forEach((regel, i) => {
    const li = document.createElement("li");
    const aktionLabel = NETZANPASSUNG_AKTION_LABELS[regel.aktion] || regel.aktion;
    const wertText = regel.wert !== null && regel.wert !== undefined ? ` = ${regel.wert}` : "";
    li.innerHTML = `<span>${escapeHtml(regel.osm_ids.join(", "))}: ${escapeHtml(aktionLabel)}${escapeHtml(wertText)}</span>`;
    const btn = document.createElement("button");
    btn.textContent = "×";
    btn.onclick = () => {
      state.netzanpassungRegeln.splice(i, 1);
      renderNetzanpassungList();
      aktualisiereOsmNetzDarstellung();
    };
    li.appendChild(btn);
    list.appendChild(li);
  });
}

function populateNetzanpassungAktionSelect() {
  const select = document.getElementById("netzanpassung-aktion");
  select.innerHTML = state.config.netzanpassung_aktionen
    .map((a) => `<option value="${a}">${NETZANPASSUNG_AKTION_LABELS[a] || a}</option>`)
    .join("");
  updateNetzanpassungWertEnabled();
}

function updateNetzanpassungWertEnabled() {
  const aktion = document.getElementById("netzanpassung-aktion").value;
  document.getElementById("netzanpassung-wert").disabled = !state.config.netzanpassung_aktionen_mit_wert.includes(aktion);
}

document.getElementById("netzanpassung-aktion").addEventListener("change", updateNetzanpassungWertEnabled);

document.getElementById("netzanpassung-add-btn").addEventListener("click", () => {
  const idsRaw = document.getElementById("netzanpassung-osm-ids").value;
  const osmIds = idsRaw.split(",").map((s) => s.trim()).filter((s) => s.length > 0).map((s) => parseInt(s, 10));
  if (osmIds.length === 0 || osmIds.some((id) => Number.isNaN(id))) {
    setStatus("Bitte mindestens eine gültige OSM-Way-ID (kommagetrennt) angeben.", "error");
    return;
  }
  const aktion = document.getElementById("netzanpassung-aktion").value;
  const wertRaw = document.getElementById("netzanpassung-wert").value;
  const wertErforderlich = state.config.netzanpassung_aktionen_mit_wert.includes(aktion);
  if (wertErforderlich && wertRaw === "") {
    setStatus(`Aktion "${NETZANPASSUNG_AKTION_LABELS[aktion] || aktion}" erfordert einen Wert.`, "error");
    return;
  }
  state.netzanpassungRegeln.push({
    osm_ids: osmIds,
    aktion,
    wert: wertErforderlich ? parseFloat(wertRaw) : null,
  });
  renderNetzanpassungList();
  aktualisiereOsmNetzDarstellung();
  document.getElementById("netzanpassung-osm-ids").value = "";
  document.getElementById("netzanpassung-wert").value = "";
  setStatus("", "");
});

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function layerVisible(layerId) {
  return Boolean(map.getLayer(layerId)) && map.getLayoutProperty(layerId, "visibility") === "visible";
}

function oeffneErfassenPopup(lngLat) {
  const kind = currentCaptureMode();
  const field = categoryFieldFor(kind);
  const options = categoryOptionsFor(kind);
  const label = kind === "zentralitaet" ? "Innergemeindliche Zentralität" : "Anbindungspunkt";

  const container = document.createElement("div");
  const form = document.createElement("form");
  form.innerHTML = `
    <strong>${label} hinzufügen</strong>
    <label>Name <input type="text" name="name" required autofocus /></label>
    <label>${field === "hierarchiestufe" ? "Hierarchiestufe" : "Straßenklasse"}
      <select name="category">${options.map((o) => `<option value="${o}">${escapeHtml(strassenklasseAnzeige(o))}</option>`).join("")}</select>
    </label>
    <button type="submit">Hinzufügen</button>
  `;
  container.appendChild(form);

  const popup = new maplibregl.Popup({ closeOnClick: true })
    .setLngLat(lngLat)
    .setDOMContent(container)
    .addTo(map);

  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const name = form.elements["name"].value.trim();
    const category = form.elements["category"].value;
    if (!name) return;
    addPoint(kind, name, category, lngLat.lng, lngLat.lat);
    popup.remove();
  });
}

map.on("click", (e) => {
  const overlayLayers = [OSM_NETZ_LINE_LAYER_ID, SEGMENTIERUNG_LINE_LAYER_ID].filter(layerVisible);
  if (overlayLayers.length > 0 && map.queryRenderedFeatures(e.point, { layers: overlayLayers }).length > 0) {
    return; // Klick auf eine OSM-Netz-/Segmentierungs-Kante wird vom jeweils dedizierten Handler behandelt.
  }
  // Klick auf eine Strecke eines Ergebnisnetzes zeigt deren Verbindungen (relationen.js).
  if (zeigeRelationen(e.lngLat)) return;
  if (zeigeRestriktion(e)) return;
  oeffneErfassenPopup(e.lngLat);
});

function addOsmIdToNetzanpassungField(osmId) {
  const input = document.getElementById("netzanpassung-osm-ids");
  const current = input.value.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
  if (!current.includes(String(osmId))) {
    current.push(String(osmId));
  }
  input.value = current.join(", ");
  oeffneSchritt(3); // das Feld soll nach dem Klick in die Karte sichtbar sein
}

let osmNetzFetchToken = 0;

// Kraeftiges, aber von SEVAS_FARBE (#ff0000) bewusst verschiedenes Rot --
// jenes ist im ganzen Tool ausschliesslich fuer amtliche SEVAS-Restriktionen
// reserviert (siehe WEB_SPEC.md), eine per Netzanpassung gesperrte Kante ist
// eine andere Art von "gesperrt" und soll damit nicht verwechselbar sein.
const OSM_NETZ_GESPERRT_FARBE = "#b71c1c";
const OSM_NETZ_GRAU = "#888888";
// ColorBrewer Dark2 (farbenblind-vertraeglich), von allen anderen im Tool
// verwendeten Farben (Grau, Rot-Varianten, ALKIS-Viridis, Verkehrsart-Blau/
// Gruen/Violett) klar unterscheidbar.
const OSM_NETZ_SENSIBEL_FARBE = "#d95f02";
const OSM_NETZ_UNSENSIBEL_FARBE = "#1b9e77";

// Welche Haken in der OSM-Netz-Legende aktiv sind ("gesamt"/"sensibel"/
// "unsensibel") -- echte Toggle-Logik wie bei der ALKIS-Legende: jeder Haken
// steuert unabhaengig, ob seine Kategorie sichtbar ist, kein Sonderfall fuer
// "nichts angehakt" (zeigt dann konsequent nichts, siehe Filter unten).
// "gesamt" ist per Default aktiv, damit der urspruengliche Ausgangszustand
// (einheitlich graues Netz) erhalten bleibt.
const osmNetzSensibelAuswahl = new Set(["gesamt"]);

// Alle OSM-Way-IDs, die aktuell per Netzanpassung-Regel "sperren" gesperrt
// sind -- ergibt einen MapLibre-Ausdruck statt einer festen Farbe, damit die
// Linien direkt (ohne Refetch) rot werden/bleiben, solange die Regel besteht.
// Sperr-Hervorhebung hat in jedem Modus Vorrang vor der Sensibel-Einfaerbung.
function osmNetzLinienFarbeAusdruck() {
  const gesperrt = new Set();
  state.netzanpassungRegeln.forEach((regel) => {
    if (regel.aktion === "sperren") regel.osm_ids.forEach((id) => gesperrt.add(id));
  });
  const gesperrtBedingung = gesperrt.size > 0
    ? ["in", ["get", "osm_id"], ["literal", [...gesperrt]]]
    : null;

  // "gesamt" beeinflusst nur den Filter (siehe unten), nicht die Farbe --
  // eine sensibel/unsensibel-Kante bekommt ihre Kategoriefarbe, sobald der
  // jeweilige Haken aktiv ist, unabhaengig davon, ob "gesamt" zusaetzlich
  // an ist (z. B. "gesamt" + "sensibel" hebt die sensiblen Kanten farblich
  // aus dem grauen Gesamtnetz hervor).
  const sensibelAktiv = osmNetzSensibelAuswahl.has("sensibel");
  const unsensibelAktiv = osmNetzSensibelAuswahl.has("unsensibel");
  const basisFarbe = ["case",
    ["==", ["get", "angebaut_sensibel"], true],
    sensibelAktiv ? OSM_NETZ_SENSIBEL_FARBE : OSM_NETZ_GRAU,
    unsensibelAktiv ? OSM_NETZ_UNSENSIBEL_FARBE : OSM_NETZ_GRAU,
  ];
  if (!gesperrtBedingung) return basisFarbe;
  return ["case", gesperrtBedingung, OSM_NETZ_GESPERRT_FARBE, basisFarbe];
}

// null = kein Filter (alles anzeigen) -- "gesamt" aktiv, oder "sensibel"
// UND "unsensibel" zusammen (deckt ebenfalls das gesamte Netz ab). Genau
// eine der beiden Kategorien aktiv (ohne "gesamt") -> nur diese Kategorie.
// Nichts aktiv -> nichts anzeigen (leere literal-Liste, wie applyAlkisFilter()
// es bei 0 angehakten Nutzungsarten schon macht).
function osmNetzSensibelFilterAusdruck() {
  const gesamtAktiv = osmNetzSensibelAuswahl.has("gesamt");
  const sensibelAktiv = osmNetzSensibelAuswahl.has("sensibel");
  const unsensibelAktiv = osmNetzSensibelAuswahl.has("unsensibel");
  if (gesamtAktiv || (sensibelAktiv && unsensibelAktiv)) return null;
  if (sensibelAktiv) return ["==", ["get", "angebaut_sensibel"], true];
  if (unsensibelAktiv) return ["==", ["get", "angebaut_sensibel"], false];
  return ["in", ["get", "osm_id"], ["literal", []]];
}

function aktualisiereOsmNetzDarstellung() {
  if (!map.getLayer(OSM_NETZ_LINE_LAYER_ID)) return;
  const farbe = osmNetzLinienFarbeAusdruck();
  const filter = osmNetzSensibelFilterAusdruck();
  map.setPaintProperty(OSM_NETZ_LINE_LAYER_ID, "line-color", farbe);
  map.setFilter(OSM_NETZ_LINE_LAYER_ID, filter);
  map.setFilter(OSM_NETZ_LABEL_LAYER_ID, filter);
}

function ensureOsmNetzLayer() {
  if (map.getLayer(OSM_NETZ_LINE_LAYER_ID)) return;

  // Bewusst NICHT im map.on("load", ...)-Handler angelegt: addSource/addLayer
  // direkt bei "load" liess die Tiles dieser Source in Tests zuverlaessig im
  // Status "errored" haengen (nichts wurde gerendert). Lazy beim ersten
  // Gebrauch angelegt -- genau das Muster, das die Ergebnis-Linie (RESULT_SOURCE_ID
  // in renderResult()) schon zuverlaessig nutzt -- funktioniert einwandfrei.
  map.addSource(OSM_NETZ_SOURCE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({
    id: OSM_NETZ_LINE_LAYER_ID,
    type: "line",
    source: OSM_NETZ_SOURCE_ID,
    layout: { visibility: "none" },
    // 1.6 statt vorher 1.2 -- leichter zu treffen beim Klick auf eine Kante,
    // aber weiterhin duenner als fast alle VFS-Kategorien der Ergebnisnetze
    // (VFS_LINE_WIDTH_PX oben), damit OSM-Netz und Ergebnisnetze auf den
    // ersten Blick unterscheidbar bleiben.
    paint: { "line-color": osmNetzLinienFarbeAusdruck(), "line-width": 1.6 },
  });
  map.addLayer({
    id: OSM_NETZ_LABEL_LAYER_ID,
    type: "symbol",
    source: OSM_NETZ_SOURCE_ID,
    layout: {
      visibility: "none",
      "symbol-placement": "line",
      "text-field": ["to-string", ["get", "osm_id"]],
      "text-size": 11,
      // Ohne explizite text-font schlaegt die Glyph-Aufloesung fehl und die
      // GESAMTE Tile (inkl. der Linien-Layer, gleiche Source) landet im
      // Status "errored" -- verifiziert, kein kosmetisches Detail. Muss zu
      // einem Font passen, den der aktuelle Kartenstil per "glyphs"-URL
      // tatsaechlich bereitstellt (OpenFreeMap "liberty": Noto Sans *).
      "text-font": ["Noto Sans Regular"],
    },
    paint: { "text-color": "#333333", "text-halo-color": "#ffffff", "text-halo-width": 1.2 },
  });

  map.on("mouseenter", OSM_NETZ_LINE_LAYER_ID, () => { map.getCanvas().style.cursor = "pointer"; });
  map.on("mouseleave", OSM_NETZ_LINE_LAYER_ID, () => { map.getCanvas().style.cursor = ""; });
  map.on("click", OSM_NETZ_LINE_LAYER_ID, (e) => {
    if (!e.features || e.features.length === 0) return;
    const osmId = e.features[0].properties.osm_id;
    addOsmIdToNetzanpassungField(osmId);
    setStatus(`OSM-Way-ID ${osmId} zur Netzanpassung hinzugefügt.`, "ok");
  });
}

function updateOsmNetz() {
  const hint = document.getElementById("osm-netz-hint");
  const enabled = document.getElementById("osm-netz-toggle").checked;

  ensureOsmNetzLayer();
  document.getElementById("osm-netz-legende").style.display = enabled ? "block" : "none";

  if (!enabled) {
    map.setLayoutProperty(OSM_NETZ_LINE_LAYER_ID, "visibility", "none");
    map.setLayoutProperty(OSM_NETZ_LABEL_LAYER_ID, "visibility", "none");
    hint.textContent = "";
    return;
  }

  if (map.getZoom() < OSM_NETZ_MIN_ZOOM) {
    map.setLayoutProperty(OSM_NETZ_LINE_LAYER_ID, "visibility", "none");
    map.setLayoutProperty(OSM_NETZ_LABEL_LAYER_ID, "visibility", "none");
    hint.textContent = "Bitte weiter in die Karte reinzoomen, um OSM-Way-IDs zu sehen.";
    return;
  }

  map.setLayoutProperty(OSM_NETZ_LINE_LAYER_ID, "visibility", "visible");
  map.setLayoutProperty(OSM_NETZ_LABEL_LAYER_ID, "visibility", "visible");

  const b = map.getBounds();
  const params = new URLSearchParams({
    min_lon: b.getWest(),
    min_lat: b.getSouth(),
    max_lon: b.getEast(),
    max_lat: b.getNorth(),
  });

  const token = ++osmNetzFetchToken;
  fetch(`/api/osm_netz?${params}`)
    .then((r) => r.json())
    .then((geojson) => {
      if (token !== osmNetzFetchToken) return; // veraltete Antwort, Kartenausschnitt hat sich schon geaendert
      map.getSource(OSM_NETZ_SOURCE_ID).setData(geojson);
      const count = geojson.features.length;
      hint.textContent = geojson.truncated
        ? `${count} Kanten angezeigt (Ausschnitt enthaelt mehr, bitte weiter reinzoomen).`
        : `${count} Kanten angezeigt.`;
    })
    .catch(() => {
      hint.textContent = "OSM-Netz konnte nicht geladen werden.";
    });
}

let osmNetzDebounceTimer = null;
function updateOsmNetzDebounced() {
  clearTimeout(osmNetzDebounceTimer);
  osmNetzDebounceTimer = setTimeout(updateOsmNetz, 300);
}

document.getElementById("osm-netz-toggle").addEventListener("change", updateOsmNetz);
map.on("moveend", updateOsmNetzDebounced);

// Statisch (nur die 3 Kategorien Gesamt/Sensibel/Unsensibel), daher
// einmalig aufgebaut. "Gesamtes Netz" startet angehakt (Default-Ansicht,
// siehe osmNetzSensibelAuswahl oben), die anderen beiden unmarkiert.
document.getElementById("osm-netz-legende-eintraege").innerHTML = [
  ["gesamt", "Gesamtes Netz", OSM_NETZ_GRAU],
  ["sensibel", "Sensibel", OSM_NETZ_SENSIBEL_FARBE],
  ["unsensibel", "Unsensibel", OSM_NETZ_UNSENSIBEL_FARBE],
].map(([wert, name, farbe]) => `
    <label class="legende-eintrag">
      <input type="checkbox" ${wert === "gesamt" ? "checked" : ""} data-sensibel="${wert}" />
      <span class="legende-swatch" style="background:${farbe}"></span>${escapeHtml(name)}
    </label>`)
  .join("");
document.getElementById("osm-netz-legende-eintraege").addEventListener("change", (e) => {
  const wert = e.target.dataset.sensibel;
  if (!wert) return;
  if (e.target.checked) osmNetzSensibelAuswahl.add(wert);
  else osmNetzSensibelAuswahl.delete(wert);
  // "Gesamtes Netz" und Sensibel/Unsensibel schliessen sich gegenseitig aus
  // (zwei getrennte Modi statt Kombinationen) -- auf Nutzerwunsch, damit auf
  // einen Blick klar bleibt, ob gerade gefiltert oder das komplette Netz
  // gezeigt wird.
  if (e.target.checked) {
    const auszuschliessende = wert === "gesamt" ? ["sensibel", "unsensibel"] : ["gesamt"];
    auszuschliessende.forEach((andererWert) => {
      osmNetzSensibelAuswahl.delete(andererWert);
      const checkbox = document.querySelector(`#osm-netz-legende-eintraege input[data-sensibel="${andererWert}"]`);
      if (checkbox) checkbox.checked = false;
    });
  }
  aktualisiereOsmNetzDarstellung();
});

// Adresssuche (Nominatim-Style) ueber der Karte, ansichtsuebergreifend.
// Eigene, sonst ungenutzte Farbe fuer den temporaeren Auswahl-Marker --
// alle anderen Akzentfarben sind bereits an konkrete Datenkategorien
// gebunden (CAPTURE_COLORS, VERKEHRSART_FARBEN, OSM_NETZ_*) oder, wie
// Schwarz, an die Segmentierungs-Kanten-Hervorhebung. Der Suchmarker ist
// keine erfasste Kategorie, sondern nur eine Orientierungshilfe.
const SUCHE_MARKER_FARBE = "#e7298a";
let sucheFetchToken = 0;
let sucheDebounceTimer = null;
let sucheErgebnisse = [];
let sucheHighlightIndex = -1;
let sucheMarker = null;

const sucheInput = document.getElementById("suche-input");
const sucheDropdown = document.getElementById("suche-ergebnisse");

function entferneSucheMarker() {
  if (sucheMarker) {
    sucheMarker.remove();
    sucheMarker = null;
  }
}

function schliesseSucheDropdown() {
  sucheDropdown.hidden = true;
  sucheDropdown.innerHTML = "";
  sucheErgebnisse = [];
  sucheHighlightIndex = -1;
}

function renderSucheDropdown() {
  if (sucheErgebnisse.length === 0) {
    sucheDropdown.innerHTML = '<li class="suche-leer">Keine Treffer</li>';
    sucheDropdown.hidden = false;
    return;
  }
  sucheDropdown.innerHTML = sucheErgebnisse
    .map((ergebnis, index) => `<li data-index="${index}" class="${index === sucheHighlightIndex ? "suche-highlighted" : ""}">${ergebnis.display_name}</li>`)
    .join("");
  sucheDropdown.hidden = false;
}

async function fuehreSucheAus(query) {
  const token = ++sucheFetchToken;
  try {
    const resp = await fetch(`/api/geocode?q=${encodeURIComponent(query)}`);
    if (token !== sucheFetchToken) return; // veraltete Antwort, Eingabe hat sich schon geaendert
    if (!resp.ok) {
      schliesseSucheDropdown();
      return;
    }
    sucheErgebnisse = await resp.json();
    sucheHighlightIndex = -1;
    renderSucheDropdown();
  } catch (err) {
    if (token === sucheFetchToken) schliesseSucheDropdown();
  }
}

function sucheDebounced() {
  const query = sucheInput.value.trim();
  clearTimeout(sucheDebounceTimer);
  if (!query) {
    schliesseSucheDropdown();
    return;
  }
  sucheDebounceTimer = setTimeout(() => fuehreSucheAus(query), 300);
}

function waehleSucheErgebnis(ergebnis) {
  const [south, north, west, east] = ergebnis.boundingbox.map(parseFloat);
  map.fitBounds([[west, south], [east, north]], { padding: 40, maxZoom: 17 });
  entferneSucheMarker();
  sucheMarker = new maplibregl.Marker({ color: SUCHE_MARKER_FARBE })
    .setLngLat([parseFloat(ergebnis.lon), parseFloat(ergebnis.lat)])
    .addTo(map);
  sucheInput.value = ergebnis.display_name;
  schliesseSucheDropdown();
}

sucheInput.addEventListener("input", () => {
  if (!sucheInput.value.trim()) entferneSucheMarker();
  sucheDebounced();
});

sucheInput.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") {
    e.preventDefault();
    if (sucheErgebnisse.length === 0) return;
    sucheHighlightIndex = (sucheHighlightIndex + 1) % sucheErgebnisse.length;
    renderSucheDropdown();
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    if (sucheErgebnisse.length === 0) return;
    sucheHighlightIndex = (sucheHighlightIndex - 1 + sucheErgebnisse.length) % sucheErgebnisse.length;
    renderSucheDropdown();
  } else if (e.key === "Enter") {
    e.preventDefault();
    if (sucheDropdown.hidden) {
      const query = sucheInput.value.trim();
      if (query) {
        clearTimeout(sucheDebounceTimer);
        fuehreSucheAus(query);
      }
      return;
    }
    if (sucheErgebnisse.length === 0) return;
    const index = sucheHighlightIndex >= 0 ? sucheHighlightIndex : 0;
    waehleSucheErgebnis(sucheErgebnisse[index]);
  } else if (e.key === "Escape") {
    schliesseSucheDropdown();
  }
});

sucheDropdown.addEventListener("click", (e) => {
  const li = e.target.closest("li[data-index]");
  if (!li) return;
  waehleSucheErgebnis(sucheErgebnisse[Number(li.dataset.index)]);
});

sucheInput.addEventListener("blur", () => {
  setTimeout(schliesseSucheDropdown, 150);
});

let restriktionPopup = null; // per Klick geoeffnet, bleibt stehen
let sevasHoverSchliessen = () => {};

// Nur die Zeichen der getroffenen Strasse: im Fangbereich koennen auch Zeichen
// einer Nachbarstrasse liegen. Massgeblich ist die OSM-Way-ID der naechsten Linie.
function sevasPopupHtml(point, lngLat) {
  const { x, y } = point;
  const treffer = map.queryRenderedFeatures([[x - 4, y - 4], [x + 4, y + 4]], { layers: [SEVAS_LAYER_ID] });
  if (!treffer.length) return "";
  const kx = 111320 * Math.cos((lngLat.lat * Math.PI) / 180);
  const inMetern = (c) => [(c[0] - lngLat.lng) * kx, (c[1] - lngLat.lat) * 110540];
  const abstand = (f) => {
    const linien = f.geometry.type === "MultiLineString" ? f.geometry.coordinates : [f.geometry.coordinates];
    return Math.min(...linien.flatMap((linie) => {
      const punkte = linie.map(inMetern);
      return punkte.slice(1).map((q, i) => abstandZumSegment([0, 0], punkte[i], q));
    }));
  };
  const naechste = treffer.reduce((a, b) => (abstand(b) < abstand(a) ? b : a)).properties;
  const eigene = treffer.map((f) => f.properties).filter((p) => p.osm_id === naechste.osm_id);
  return vzPopupHtml(naechste.name, eigene);
}

// Gibt false zurueck, wenn keine Restriktion getroffen wurde.
function zeigeRestriktion(e) {
  if (!layerVisible(SEVAS_LAYER_ID)) return false;
  const html = sevasPopupHtml(e.point, e.lngLat);
  if (!html) return false;
  sevasHoverSchliessen();
  restriktionPopup?.remove();
  const popup = new maplibregl.Popup({ closeOnClick: true })
    .setLngLat(e.lngLat)
    .setHTML(html)
    .addTo(map);
  popup.on("close", () => { if (restriktionPopup === popup) restriktionPopup = null; });
  restriktionPopup = popup;
  return true;
}

function ensureSevasLayer() {
  if (map.getLayer(SEVAS_LAYER_ID)) return;
  map.addSource(SEVAS_SOURCE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  addLayerOrdered({
    id: SEVAS_LAYER_ID,
    type: "line",
    source: SEVAS_SOURCE_ID,
    layout: { visibility: "none" },
    paint: { "line-color": SEVAS_FARBE, "line-width": 2 },
  });

  // Hover statt Klick, da die Restriktion selbst (nicht wie bei der
  // Segmentierung eine anklickbare Auswahl) im Vordergrund steht -- ein
  // Popup, das dem Mauszeiger folgt, genuegt.
  const sevasHoverPopup = new maplibregl.Popup({ closeButton: false, closeOnClick: false });
  map.on("mouseenter", SEVAS_LAYER_ID, () => { map.getCanvas().style.cursor = "pointer"; });
  map.on("mouseleave", SEVAS_LAYER_ID, () => {
    map.getCanvas().style.cursor = "";
    sevasHoverPopup.remove();
  });
  map.on("mousemove", SEVAS_LAYER_ID, (e) => {
    if (restriktionPopup) return;
    const html = sevasPopupHtml(e.point, e.lngLat);
    if (html) sevasHoverPopup.setLngLat(e.lngLat).setHTML(html).addTo(map);
  });
  sevasHoverSchliessen = () => sevasHoverPopup.remove();
}

// Welche Nutzungsarten aktuell in der Legende angehakt sind -- steuert den
// Layer-Filter (nicht nur die Farbe), damit abgewaehlte Flaechen auch aus
// dem Hit-Testing (Klick/Rendering) verschwinden statt nur unsichtbar
// eingefaerbt zu werden. Alle 6 initial aktiv.
const alkisAktiveNutzarten = new Set(Object.keys(ALKIS_NUTZARTEN_FARBEN));

function applyAlkisFilter() {
  if (!map.getLayer(ALKIS_FILL_LAYER_ID)) return;
  const filter = ["in", ["get", "nutzart"], ["literal", [...alkisAktiveNutzarten]]];
  map.setFilter(ALKIS_FILL_LAYER_ID, filter);
  map.setFilter(ALKIS_LABEL_LAYER_ID, filter);
}

function ensureAlkisLayer() {
  if (map.getLayer(ALKIS_FILL_LAYER_ID)) return;
  map.addSource(ALKIS_SOURCE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  const matchExpr = ["match", ["get", "nutzart"]];
  for (const [nutzart, farbe] of Object.entries(ALKIS_NUTZARTEN_FARBEN)) matchExpr.push(nutzart, farbe);
  matchExpr.push("#999999");
  addLayerOrdered({
    id: ALKIS_FILL_LAYER_ID,
    type: "fill",
    source: ALKIS_SOURCE_ID,
    layout: { visibility: "none" },
    paint: { "fill-color": matchExpr, "fill-opacity": 0.5, "fill-outline-color": matchExpr },
  });
  addLayerOrdered({
    id: ALKIS_LABEL_LAYER_ID,
    type: "symbol",
    source: ALKIS_SOURCE_ID,
    minzoom: ALKIS_BEZ_MIN_ZOOM,
    layout: {
      visibility: "none",
      // 1:1 aus dem Label-Ausdruck in lkw_netzplanung_dialog.py: "bez",
      // falls gesetzt, sonst Fallback auf "nutzart" -- bei manchen
      // Nutzungsarten (z. B. Wohnbauflaeche) ist "bez" in ALKIS
      // regelmaessig leer, ohne Fallback bliebe die Flaeche unbeschriftet.
      "text-field": ["case", ["==", ["get", "bez"], ""], ["get", "nutzart"], ["coalesce", ["get", "bez"], ["get", "nutzart"]]],
      "text-size": 11,
      "text-font": ["Noto Sans Regular"],
    },
    paint: { "text-color": "#222222", "text-halo-color": "#ffffff", "text-halo-width": 1.2 },
  });
  applyAlkisFilter();
}

// Gemeinsame Update-Logik fuer beide WFS-Referenzlayer -- viewport-begrenzt
// wie updateOsmNetz() oben, siehe Kommentar bei SEVAS_SOURCE_ID.
function updateWfsLayer({ toggleId, hintId, layerIds, sourceId, apiPath, ensureLayer, tokenRef }) {
  const hint = document.getElementById(hintId);
  const enabled = document.getElementById(toggleId).checked;

  ensureLayer();

  if (!enabled) {
    layerIds.forEach((id) => map.setLayoutProperty(id, "visibility", "none"));
    hint.textContent = "";
    return;
  }
  layerIds.forEach((id) => map.setLayoutProperty(id, "visibility", "visible"));

  const b = map.getBounds();
  const params = new URLSearchParams({
    min_lon: b.getWest(), min_lat: b.getSouth(), max_lon: b.getEast(), max_lat: b.getNorth(),
  });

  const token = ++tokenRef.wert;
  fetch(`${apiPath}?${params}`)
    .then((r) => {
      if (!r.ok) return r.json().then((data) => { throw new Error(data.detail || "Unbekannter Fehler."); });
      return r.json();
    })
    .then((geojson) => {
      if (token !== tokenRef.wert) return; // veraltete Antwort, Kartenausschnitt hat sich schon geaendert
      map.getSource(sourceId).setData(geojson);
      const count = geojson.features.length;
      hint.textContent = geojson.truncated
        ? `${count} Objekte angezeigt (Ausschnitt enthaelt mehr, bitte weiter reinzoomen).`
        : `${count} Objekte angezeigt.`;
    })
    .catch((err) => {
      hint.textContent = String(err.message || err);
    });
}

let sevasFetchToken = { wert: 0 };
function updateSevas() {
  updateWfsLayer({
    toggleId: "sevas-toggle", hintId: "sevas-hint", layerIds: [SEVAS_LAYER_ID], sourceId: SEVAS_SOURCE_ID,
    apiPath: "/api/sevas_wfs", ensureLayer: ensureSevasLayer, tokenRef: sevasFetchToken,
  });
}
let sevasDebounceTimer = null;
function updateSevasDebounced() {
  clearTimeout(sevasDebounceTimer);
  sevasDebounceTimer = setTimeout(updateSevas, 300);
}
document.getElementById("sevas-toggle").addEventListener("change", updateSevas);
map.on("moveend", updateSevasDebounced);

function ensureVg250GemLayer() {
  if (map.getLayer(VG250_GEM_LINE_LAYER_ID)) return;
  map.addSource(VG250_GEM_SOURCE_ID, {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
    attribution: VG250_ATTRIBUTION,
  });
  addLayerOrdered({
    id: VG250_GEM_LINE_LAYER_ID,
    type: "line",
    source: VG250_GEM_SOURCE_ID,
    layout: { visibility: "none" },
    paint: { "line-color": VG250_GEM_FARBE, "line-width": 1.2, "line-dasharray": [3, 2] },
  });
  addLayerOrdered({
    id: VG250_GEM_LABEL_LAYER_ID,
    type: "symbol",
    source: VG250_GEM_SOURCE_ID,
    layout: {
      visibility: "none",
      "symbol-placement": "line",
      "text-field": ["get", "gen"],
      "text-size": 11,
      "text-font": ["Noto Sans Regular"],
    },
    paint: { "text-color": "#333333", "text-halo-color": "#ffffff", "text-halo-width": 1.2 },
  });
}

let vg250GemFetchToken = { wert: 0 };
function updateVg250Gem() {
  updateWfsLayer({
    toggleId: "vg250-gem-toggle", hintId: "vg250-gem-hint",
    layerIds: [VG250_GEM_LINE_LAYER_ID, VG250_GEM_LABEL_LAYER_ID], sourceId: VG250_GEM_SOURCE_ID,
    apiPath: "/api/vg250_gem_wfs", ensureLayer: ensureVg250GemLayer, tokenRef: vg250GemFetchToken,
  });
}
let vg250GemDebounceTimer = null;
function updateVg250GemDebounced() {
  clearTimeout(vg250GemDebounceTimer);
  vg250GemDebounceTimer = setTimeout(updateVg250Gem, 300);
}
document.getElementById("vg250-gem-toggle").addEventListener("change", updateVg250Gem);
map.on("moveend", updateVg250GemDebounced);

// Statisch (die 6 Nutzungsarten stehen fest, unabhaengig vom geladenen
// Kartenausschnitt), daher einmalig statt bei jedem Fetch neu aufgebaut. Jede
// Zeile ist ein Checkbox-Label statt eines reinen Textes, damit sich
// einzelne Flaechenarten ab-/auswaehlen lassen (siehe applyAlkisFilter()).
document.getElementById("alkis-legende-eintraege").innerHTML = Object.entries(ALKIS_NUTZARTEN_FARBEN)
  .map(([nutzart, farbe]) => `
    <label class="legende-eintrag">
      <input type="checkbox" checked data-nutzart="${escapeHtml(nutzart)}" />
      <span class="legende-swatch" style="background:${farbe}"></span>${escapeHtml(nutzart)}
    </label>`)
  .join("");
document.getElementById("alkis-legende-eintraege").addEventListener("change", (e) => {
  const nutzart = e.target.dataset.nutzart;
  if (!nutzart) return;
  if (e.target.checked) alkisAktiveNutzarten.add(nutzart);
  else alkisAktiveNutzarten.delete(nutzart);
  applyAlkisFilter();
});

let alkisFetchToken = { wert: 0 };
function updateAlkis() {
  document.getElementById("alkis-legende").style.display = document.getElementById("alkis-toggle").checked ? "block" : "none";
  updateWfsLayer({
    toggleId: "alkis-toggle", hintId: "alkis-hint", layerIds: [ALKIS_FILL_LAYER_ID, ALKIS_LABEL_LAYER_ID], sourceId: ALKIS_SOURCE_ID,
    apiPath: "/api/alkis_wfs", ensureLayer: ensureAlkisLayer, tokenRef: alkisFetchToken,
  });
}
let alkisDebounceTimer = null;
function updateAlkisDebounced() {
  clearTimeout(alkisDebounceTimer);
  alkisDebounceTimer = setTimeout(updateAlkis, 300);
}
// Beim Einschalten ist die Legende gleich aufgeklappt (nicht bei jedem
// Verschieben der Karte, sonst liesse sie sich nicht zuklappen).
document.getElementById("alkis-toggle").addEventListener("change", (ev) => {
  if (ev.target.checked) document.getElementById("alkis-legende").open = true;
  updateAlkis();
});
map.on("moveend", updateAlkisDebounced);

// Vorschau der rohen Verflechtungsmatrix als Luftlinien vor der Umlegung,
// analog zum "Verflechtungsmatrix anzeigen"-Button im QGIS-Plugin -- eigener
// Endpunkt (core/relations.py direkt, kein GraphHopper noetig), daher separat
// vom Berechnen-Ablauf und ohne GraphHopper-Abhaengigkeit nutzbar. Wie
// Segmentierung/Auswertung eine Momentaufnahme, kein Live-Update bei
// Aenderung der Punkte/Verkehrsarten -- erneut umschalten zum Aktualisieren.
let verflechtungsmatrixAktiv = false;

function ensureVerflechtungsmatrixLayer() {
  if (map.getLayer(VERFLECHTUNGSMATRIX_LAYER_ID)) return;
  map.addSource(VERFLECHTUNGSMATRIX_SOURCE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  addLayerOrdered({
    id: VERFLECHTUNGSMATRIX_LAYER_ID,
    type: "line",
    source: VERFLECHTUNGSMATRIX_SOURCE_ID,
    layout: { visibility: "none", "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": [
        "match", ["get", "verkehrsart"],
        "quell_ziel", VERKEHRSART_FARBEN.quell_ziel,
        "binnen", VERKEHRSART_FARBEN.binnen,
        "durchgang", VERKEHRSART_FARBEN.durchgang,
        "#999999",
      ],
      "line-width": 1.5,
      "line-dasharray": [2, 2],
    },
  });
}

function updateVerflechtungsmatrix() {
  const hint = document.getElementById("verflechtungsmatrix-hint");
  const btn = document.getElementById("verflechtungsmatrix-btn");
  ensureVerflechtungsmatrixLayer();

  if (!verflechtungsmatrixAktiv) {
    map.setLayoutProperty(VERFLECHTUNGSMATRIX_LAYER_ID, "visibility", "none");
    hint.textContent = "";
    btn.textContent = "Verflechtungsmatrix anzeigen";
    return;
  }
  btn.textContent = "Verflechtungsmatrix ausblenden";

  if (state.zentralitaeten.length === 0) {
    map.setLayoutProperty(VERFLECHTUNGSMATRIX_LAYER_ID, "visibility", "none");
    hint.textContent = "Mindestens eine Innergemeindliche Zentralität erforderlich.";
    return;
  }

  hint.textContent = "Berechne...";
  fetch("/api/verflechtungsmatrix", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      zentralitaeten: state.zentralitaeten.map((p) => ({ name: p.name, hierarchiestufe: p.hierarchiestufe, lon: p.lon, lat: p.lat })),
      anbindungspunkte: state.anbindungspunkte.map((p) => ({ name: p.name, strassenklasse: p.strassenklasse, lon: p.lon, lat: p.lat })),
      include_quell_ziel: document.getElementById("include-quell-ziel").checked,
      include_binnen: document.getElementById("include-binnen").checked,
      include_durchgang: document.getElementById("include-durchgang").checked,
      verflechtungsregeln: state.verflechtungsregeln,
    }),
  })
    .then((r) => r.json().then((data) => ({ ok: r.ok, data })))
    .then(({ ok, data }) => {
      if (!ok) throw new Error(data.detail || "Unbekannter Fehler.");
      map.getSource(VERFLECHTUNGSMATRIX_SOURCE_ID).setData(data);
      map.setLayoutProperty(VERFLECHTUNGSMATRIX_LAYER_ID, "visibility", "visible");
      hint.textContent = `${data.features.length} Relation(en) angezeigt.`;
    })
    .catch((err) => {
      hint.textContent = String(err.message || err);
    });
}

document.getElementById("verflechtungsmatrix-btn").addEventListener("click", () => {
  verflechtungsmatrixAktiv = !verflechtungsmatrixAktiv;
  updateVerflechtungsmatrix();
});

document.getElementById("saq-select").innerHTML = state.config.saq_options.map((o) => `<option value="${o}">${o}</option>`).join("");
document.querySelectorAll('input[name="mode"]').forEach((el) => {
  el.addEventListener("change", () => {
    document.getElementById("saq-select").disabled = document.querySelector('input[name="mode"]:checked').value !== "planfall";
  });
});
populateNetzanpassungAktionSelect();

fetch("/api/config")
  .then((r) => r.json())
  .then((cfg) => {
    state.config = cfg;
    const saqSelect = document.getElementById("saq-select");
    const gewaehlt = saqSelect.value;
    saqSelect.innerHTML = cfg.saq_options.map((o) => `<option value="${o}">${o}</option>`).join("");
    if (cfg.saq_options.includes(gewaehlt)) saqSelect.value = gewaehlt;
    populateNetzanpassungAktionSelect();
    zeigeRegelStatus();
  })
  .catch(() => {
    // Fallback bleiben die eingebauten Default-Kategorien aus state.config.
  });

function setStatus(text, kind) {
  const el = document.getElementById("status");
  el.textContent = text;
  el.className = kind || "";
}

// Auswertung/Import & Export ersetzen die Bedienoberflaeche im selben Panel
// statt in eigenen Browser-Fenstern -- "Hauptfenster" im Sinne des
// Nutzerwunschs ist eine von drei Ansichten an derselben Stelle, umschaltbar
// per Nav-Leiste (analog zum bestehenden Absolut/Relativ-Toggle-Muster).
// --- Schritte der Hauptseite (Akkordeon, immer nur einer offen) --------------
function oeffneSchritt(nr) {
  document.getElementById(`schritt-${nr}`).open = true;
}
document.querySelectorAll("[data-weiter]").forEach((b) =>
  b.addEventListener("click", () => oeffneSchritt(b.dataset.weiter)));
document.getElementById("zur-auswertung-btn").addEventListener("click", () =>
  document.getElementById("nav-auswertung-btn").click());

const ANSICHTEN = ["bedienung", "auswertung", "export", "anleitung"];
let ansichtAktuell = "bedienung";

function updateAnsicht() {
  ANSICHTEN.forEach((a) => {
    document.getElementById(`${a}-ansicht`).style.display = a === ansichtAktuell ? "" : "none";
    document.getElementById(`nav-${a}-btn`).classList.toggle("modus-aktiv", a === ansichtAktuell);
  });
}

ANSICHTEN.forEach((a) => {
  document.getElementById(`nav-${a}-btn`).addEventListener("click", () => {
    ansichtAktuell = a;
    updateAnsicht();
  });
});

function renderAuswertungTable(container, headers, rows) {
  if (!rows || rows.length === 0) {
    container.innerHTML = "";
    return;
  }
  const thead = `<thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead>`;
  const tbody = `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("")}</tbody>`;
  container.innerHTML = `<table>${thead}${tbody}</table>`;
}

// Farben der Ergebnisnetze, in Karte, Listen und Diagrammen dieselben: die 8
// Slots der validierten Standardpalette (dataviz-Skill) in fester Reihenfolge,
// darueber hinaus aufgehellt bzw. abgedunkelt.
const DIAGRAMM_FARBEN = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#4a3aa7", "#e34948"];
const NETZ_FARBEN = [0, 0.4, -0.4].flatMap((anteil) => DIAGRAMM_FARBEN.map((f) => (anteil ? hexSchattierung(f, anteil) : f)));

// Erste noch nicht belegte Farbe. Ein Netz behaelt seine Farbe, auch wenn
// andere geloescht oder umsortiert werden.
function freieNetzFarbe(belegt) {
  return NETZ_FARBEN.find((f) => !belegt.includes(f)) || NETZ_FARBEN[belegt.length % NETZ_FARBEN.length];
}

// Fuer geladene Staende: aeltere Projekte haben Farben je Netzzustand, die sich
// wiederholen koennen.
function vereinheitlicheNetzFarben(ergebnisse) {
  const belegt = [];
  ergebnisse.forEach((e) => {
    if (!NETZ_FARBEN.includes(e.farbe) || belegt.includes(e.farbe)) e.farbe = freieNetzFarbe(belegt);
    belegt.push(e.farbe);
  });
}

// Farbe einer Diagramm-Serie: die des gleichnamigen Netzes.
function diagrammFarbeFuer(index, name, farben) {
  return (farben && farben.get(name)) || DIAGRAMM_FARBEN[index % DIAGRAMM_FARBEN.length];
}

function diagrammLegende(namen, farben) {
  return `<div class="diagramm-legende">${namen
    .map((n, i) => `<span class="legende-eintrag"><span class="legende-swatch" style="background:${diagrammFarbeFuer(i, n, farben)}"></span>${escapeHtml(n)}</span>`)
    .join("")}</div>`;
}

// Gruppiertes Balkendiagramm: eine Kategorie-Gruppe je Eintrag in
// `kategorien`, je Gruppe ein Balken pro Serie (serien[].werte gleicher
// Laenge wie kategorien). Passend fuer Verbindungsbezogen (Kategorien =
// SAQ-Stufen, Serien = Netzzustaende). `einheit` (z. B. "%") wird an jedem
// Y-Achsen-Tick und im Tooltip angehaengt. Bewusst KEIN Wertelabel je Balken
// (zu unruhig bei vielen Serien) -- stattdessen mehrere Y-Achsen-Ticks mit
// Gitterlinien, damit Balkenhoehen trotzdem ablesbar bleiben; genaue Werte
// weiterhin per Hover-Tooltip.
function renderGruppiertesBalkendiagramm(container, kategorien, serien, einheit, farben) {
  if (!serien || serien.length === 0 || !kategorien || kategorien.length === 0) {
    container.innerHTML = "";
    return;
  }
  const einheitSuffix = einheit || "";
  const width = 280;
  const height = 170;
  const marginLeft = 26;
  const marginBottom = 16;
  const marginTop = 12;
  const marginRight = 4;
  const plotW = width - marginLeft - marginRight;
  const plotH = height - marginTop - marginBottom;
  const maxWert = Math.max(1, ...serien.flatMap((s) => s.werte));
  const gruppenBreite = plotW / kategorien.length;
  const balkenBreite = Math.max(2, (gruppenBreite - 6) / serien.length);

  let balken = "";
  kategorien.forEach((kat, ki) => {
    serien.forEach((serie, si) => {
      const wert = serie.werte[ki] || 0;
      const barH = (wert / maxWert) * plotH;
      const x = marginLeft + ki * gruppenBreite + 3 + si * balkenBreite;
      const y = marginTop + plotH - barH;
      balken += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(0, balkenBreite - 1).toFixed(1)}" height="${Math.max(0, barH).toFixed(1)}" rx="2" fill="${diagrammFarbeFuer(si, serie.name, farben)}"><title>${escapeHtml(serie.name)}, ${escapeHtml(String(kat))}: ${wert}${einheitSuffix}</title></rect>`;
    });
  });

  let xBeschriftung = "";
  kategorien.forEach((kat, ki) => {
    const x = marginLeft + ki * gruppenBreite + gruppenBreite / 2;
    xBeschriftung += `<text x="${x.toFixed(1)}" y="${height - marginBottom + 11}" font-size="9" text-anchor="middle" fill="#52514e">${escapeHtml(String(kat))}</text>`;
  });

  // 5 Ticks (0/25/50/75/100 % von maxWert) statt vorher nur 0 und Maximum --
  // mit Gitterlinien, damit Balkenhoehen auch ohne Wertelabel gut ablesbar
  // sind.
  const TICK_ANTEILE = [0, 0.25, 0.5, 0.75, 1];
  let yAchse = "";
  TICK_ANTEILE.forEach((anteil) => {
    const tickWert = maxWert * anteil;
    const y = marginTop + plotH - anteil * plotH;
    const tickText = Number.isInteger(tickWert) ? String(tickWert) : tickWert.toFixed(1);
    yAchse += `<text x="${(marginLeft - 3).toFixed(1)}" y="${(y + 3).toFixed(1)}" font-size="7" text-anchor="end" fill="#52514e">${tickText}${einheitSuffix}</text>`;
    if (anteil > 0) {
      yAchse += `<line x1="${marginLeft}" y1="${y.toFixed(1)}" x2="${width - marginRight}" y2="${y.toFixed(1)}" stroke="#e5e4dc" stroke-width="1"/>`;
    }
  });

  const basislinie = `<line x1="${marginLeft}" y1="${marginTop + plotH}" x2="${width - marginRight}" y2="${marginTop + plotH}" stroke="#c3c2b7" stroke-width="1"/>`;

  container.innerHTML = `<svg viewBox="0 0 ${width} ${height}" width="100%" style="max-width:${width}px; display:block;">${basislinie}${yAchse}${balken}${xBeschriftung}</svg>${diagrammLegende(serien.map((s) => s.name), farben)}`;
}

// Kleine Vielfache: ein Mini-Balkendiagramm je Kennzahl-Zeile, mit eigener
// Skala (die Zeilen haben unterschiedliche Einheiten -- km, Anzahl, %, Summe
// -- ein gemeinsamer Massstab waere irrefuehrend). Passend fuer Netzbezogen.
function renderKleineVielfache(container, netzzustaende, zeilen, farben) {
  if (!zeilen || zeilen.length === 0 || !netzzustaende || netzzustaende.length === 0) {
    container.innerHTML = "";
    return;
  }
  const width = 260;
  const marginLeft = 4;
  const wertBreite = 34;
  const barMaxW = width - marginLeft - wertBreite;
  const zeilenHoehe = 16;

  let html = "";
  zeilen.forEach((zeile) => {
    const maxWert = Math.max(1, ...zeile.werte.map((w) => Math.abs(w)));
    const height = zeilenHoehe * netzzustaende.length + 4;
    let balken = "";
    netzzustaende.forEach((nz, i) => {
      const wert = zeile.werte[i] || 0;
      const barW = (Math.abs(wert) / maxWert) * barMaxW;
      const y = 2 + i * zeilenHoehe;
      balken += `<rect x="${marginLeft}" y="${y}" width="${Math.max(0, barW).toFixed(1)}" height="${zeilenHoehe - 3}" rx="2" fill="${diagrammFarbeFuer(i, nz, farben)}"><title>${escapeHtml(nz)}: ${wert}</title></rect>`;
      balken += `<text x="${marginLeft + barMaxW + 4}" y="${y + zeilenHoehe - 5}" font-size="9" fill="#0b0b0b">${wert}</text>`;
    });
    html += `<div class="kleine-vielfache-eintrag"><div class="kleine-vielfache-titel">${escapeHtml(zeile.label)}</div><svg viewBox="0 0 ${width} ${height}" width="100%" style="max-width:${width}px; display:block;">${balken}</svg></div>`;
  });
  html = `<div class="kleine-vielfache">${html}${diagrammLegende(netzzustaende, farben)}</div>`;
  container.innerHTML = html;
}

function csvFeldEscape(value) {
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(filename, headers, rows) {
  const zeilen = [headers, ...rows].map((r) => r.map(csvFeldEscape).join(","));
  const blob = new Blob(["﻿" + zeilen.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function downloadBlobResponse(response, fallbackFilename) {
  const disposition = response.headers.get("Content-Disposition") || "";
  const match = disposition.match(/filename="?([^"]+)"?/);
  const filename = match ? match[1] : fallbackFilename;
  return response.blob().then((blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });
}

document.getElementById("punkte-gpkg-export-btn").addEventListener("click", () => {
  const hint = document.getElementById("punkte-gpkg-export-hint");
  if (state.zentralitaeten.length === 0 && state.anbindungspunkte.length === 0) {
    hint.textContent = "Keine Innergemeindlichen Zentralitäten oder Anbindungspunkte erfasst.";
    return;
  }
  hint.textContent = "Exportiere...";
  fetch("/api/export/punkte", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      zentralitaeten: state.zentralitaeten.map((p) => ({ name: p.name, hierarchiestufe: p.hierarchiestufe, lon: p.lon, lat: p.lat })),
      anbindungspunkte: state.anbindungspunkte.map((p) => ({ name: p.name, strassenklasse: p.strassenklasse, lon: p.lon, lat: p.lat })),
      dateiname: document.getElementById("punkte-gpkg-export-dateiname").value.trim() || null,
    }),
  })
    .then((r) => {
      if (!r.ok) return r.json().then((data) => { throw new Error(data.detail || "Unbekannter Fehler."); });
      return downloadBlobResponse(r, "eingabedaten.gpkg");
    })
    .then(() => { hint.textContent = ""; })
    .catch((err) => { hint.textContent = String(err.message || err); });
});

// Import ergaenzt die aktuell erfassten Punkte (kein Ersetzen) -- einfacher
// und weniger ueberraschend als ein stilles Verwerfen des bisherigen Stands;
// nicht mehr benoetigte alte Punkte koennen einzeln ueber die Listen entfernt
// werden.
// Buttons statt der Dateifelder des Browsers: der Klick oeffnet direkt den Dateidialog.
document.querySelectorAll("[data-datei]").forEach((btn) => {
  btn.addEventListener("click", () => document.getElementById(btn.dataset.datei).click());
});

document.getElementById("punkte-gpkg-import-input").addEventListener("change", (ev) => {
  const hint = document.getElementById("punkte-gpkg-import-hint");
  const datei = ev.target.files[0];
  if (!datei) return;
  hint.textContent = "Importiere...";
  const formData = new FormData();
  formData.append("datei", datei);
  fetch("/api/import/punkte", { method: "POST", body: formData })
    .then((r) => r.json().then((data) => ({ ok: r.ok, data })))
    .then(({ ok, data }) => {
      if (!ok) throw new Error(data.detail || "Unbekannter Fehler.");
      data.zentralitaeten.forEach((p) => addPoint("zentralitaet", p.name, p.hierarchiestufe, p.lon, p.lat));
      data.anbindungspunkte.forEach((p) => addPoint("anbindungspunkt", p.name, p.strassenklasse, p.lon, p.lat));
      zoomeAufPunkte([...data.zentralitaeten, ...data.anbindungspunkte]);
      hint.textContent = `${data.zentralitaeten.length} Innergemeindliche Zentralität(en) und ${data.anbindungspunkte.length} Anbindungspunkt(e) importiert.`;
    })
    .catch((err) => {
      hint.textContent = String(err.message || err);
    })
    .finally(() => {
      ev.target.value = "";
    });
});

function zoomeAufPunkte(punkte) {
  if (!punkte.length) return;
  const grenzen = new maplibregl.LngLatBounds();
  punkte.forEach((p) => grenzen.extend([p.lon, p.lat]));
  // rechts Platz fuer den Kasten "Kartenebenen"
  map.fitBounds(grenzen, { padding: { top: 60, bottom: 60, left: 60, right: 260 }, maxZoom: 14 });
}

// Beispieldatensatz: dieselbe GeoPackage-Datei und derselbe Import wie oben.
// Bereits vorhandene Punkte (gleicher Name) werden nicht doppelt angelegt.
document.getElementById("beispiel-btn").addEventListener("click", async (ev) => {
  const hint = document.getElementById("beispiel-hint");
  const btn = ev.currentTarget;
  btn.disabled = true;
  hint.textContent = "Lade Beispieldatensatz...";
  try {
    const quelle = await fetch("beispieldaten/wuppertal.gpkg");
    if (!quelle.ok) throw new Error("Beispieldatensatz nicht gefunden.");
    const formData = new FormData();
    formData.append("datei", await quelle.blob(), "wuppertal.gpkg");
    const response = await fetch("/api/import/punkte", { method: "POST", body: formData });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "Unbekannter Fehler.");
    const neu = (liste, punkte) => punkte.filter((p) => !liste.some((q) => q.name === p.name));
    const zentralitaeten = neu(state.zentralitaeten, data.zentralitaeten);
    const anbindungspunkte = neu(state.anbindungspunkte, data.anbindungspunkte);
    zentralitaeten.forEach((p) => addPoint("zentralitaet", p.name, p.hierarchiestufe, p.lon, p.lat));
    anbindungspunkte.forEach((p) => addPoint("anbindungspunkt", p.name, p.strassenklasse, p.lon, p.lat));
    zoomeAufPunkte([...data.zentralitaeten, ...data.anbindungspunkte]);
    hint.textContent = zentralitaeten.length + anbindungspunkte.length
      ? `${zentralitaeten.length} Zentralität(en) und ${anbindungspunkte.length} Anbindungspunkt(e) geladen.`
      : "Der Beispieldatensatz ist bereits geladen.";
  } catch (err) {
    hint.textContent = String(err.message || err);
  } finally {
    btn.disabled = false;
  }
});

// Momentaufnahme wie Segmentierung/Auswertung (siehe dortige Kommentare): exportiert
// die zum Klick-Zeitpunkt angehakten Ergebnisnetze, nicht reaktiv an spaetere
// Aus-/Anhaken-Aenderungen gekoppelt.
document.getElementById("ergebnisnetze-gpkg-btn").addEventListener("click", () => {
  const hint = document.getElementById("ergebnisnetze-gpkg-hint");
  const sichtbareFeatures = state.ergebnisse.filter((e) => e.visible).flatMap((e) => e.geojson.features);
  if (sichtbareFeatures.length === 0) {
    hint.textContent = "Keine angehakten Ergebnisnetze.";
    return;
  }
  hint.textContent = "Exportiere...";
  fetch("/api/export/gpkg", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      features: sichtbareFeatures,
      dateiname: document.getElementById("ergebnisnetze-gpkg-dateiname").value.trim() || null,
    }),
  })
    .then((r) => {
      if (!r.ok) return r.json().then((data) => { throw new Error(data.detail || "Unbekannter Fehler."); });
      return downloadBlobResponse(r, "lkw_ergebnisnetze.gpkg");
    })
    .then(() => { hint.textContent = ""; })
    .catch((err) => { hint.textContent = String(err.message || err); });
});

// Gemeinsames Verhalten fuer die Verbindungsbezogen-/Netzbezogen-Boxen: eine
// Momentaufnahme wie updateSegmentierung() (siehe dortiger Kommentar zur
// Entkopplung), aber ohne Kartenebene -- nur Tabelle + CSV-Export.
// Jedes Netz bekommt in der Auswertung eine eigene Spalte, auch wenn mehrere
// denselben Netzzustand haben: dazu traegt jedes Feature den Netznamen.
function featuresJeNetz(ergebnisse) {
  return ergebnisse.flatMap((e) => e.geojson.features.map((f) => ({ ...f, properties: { ...f.properties, auswertung_netz: e.label } })));
}

function setupAuswertungBox({
  btnId, hintId, legendeId, tableId, chartId, csvBtnId, csvHintId, modusAbsolutId, modusRelativId,
  ansichtTabelleId, ansichtDiagrammId, chartType, endpoint, csvFilename, aktivLabel, inaktivLabel,
}) {
  let aktiv = false;
  let modus = "absolut"; // "absolut" | "relativ"
  let ansicht = "tabelle"; // "tabelle" | "diagramm"
  let ergebnis = null; // {headers, rows, headers_relativ, rows_relativ, diagramm?, diagramm_relativ?} vom letzten Klick
  let netzzustaendeFuerLegende = []; // Namen der Netze in der aktuellen Momentaufnahme, zum Klick-Zeitpunkt eingefroren

  const btn = document.getElementById(btnId);
  const hint = document.getElementById(hintId);
  const legende = document.getElementById(legendeId);
  const tableContainer = document.getElementById(tableId);
  const chartContainer = document.getElementById(chartId);
  const csvBtn = document.getElementById(csvBtnId);
  // Eigenes Hint-Element, da der CSV-Export jetzt in der separaten
  // Import & Export-Ansicht lebt (siehe unten) -- das Hint-Element der
  // Auswertungs-Box waere dort gar nicht sichtbar.
  const csvHint = document.getElementById(csvHintId);
  const modusAbsolutBtn = document.getElementById(modusAbsolutId);
  const modusRelativBtn = document.getElementById(modusRelativId);
  const ansichtTabelleBtn = document.getElementById(ansichtTabelleId);
  const ansichtDiagrammBtn = document.getElementById(ansichtDiagrammId);

  // Die Auswertung ist eine Momentaufnahme. Weicht die Auswahl davon ab, steht
  // ein Hinweis mit den Netzen da, auf denen die angezeigten Zahlen beruhen.
  let basis = []; // { id, label, farbe } der Netze beim Klick
  const veraltet = document.createElement("p");
  veraltet.className = "auswertung-veraltet";
  veraltet.hidden = true;
  hint.after(veraltet);

  function auswahlSchluessel(liste) {
    return liste.map((e) => e.id).sort((a, b) => a - b).join(",");
  }

  function pruefeAktualitaet() {
    const auswahl = state.ergebnisse.filter((e) => auswertungAuswahl.has(e.id));
    veraltet.hidden = !aktiv || auswahlSchluessel(auswahl) === auswahlSchluessel(basis);
    if (veraltet.hidden) return;
    veraltet.innerHTML =
      `Die ausgewählten Netze haben sich geändert. Die Auswertung basiert aktuell auf: ` +
      `<strong>${escapeHtml(basis.map((e) => e.label).join(", "))}</strong>. ` +
      `<button type="button" class="link">Neu auswerten</button>`;
    veraltet.querySelector("button").onclick = () => {
      aktiv = false;
      btn.click();
    };
  }
  auswertungBoxRefreshers.push(pruefeAktualitaet);

  function hatDaten(headers, rows) {
    return Boolean(rows) && rows.length > 0 && headers.length > 1;
  }

  function aktuelleTabelle() {
    if (!ergebnis) return null;
    return modus === "relativ"
      ? { headers: ergebnis.headers_relativ, rows: ergebnis.rows_relativ }
      : { headers: ergebnis.headers, rows: ergebnis.rows };
  }

  // Diagrammdaten aus der aktuellen Tabelle ableiten (Netzbezogen: "kleine
  // Vielfache" direkt aus den schon vorhandenen Zeilen -- Spalte 0 ist das
  // Kennzahl-Label, Spalten 1+ sind reine Zahl-Strings je Netzzustand, keine
  // Suffix-Textverarbeitung noetig). Verbindungsbezogen bringt eigene, vom
  // Backend schon aufbereitete Diagrammdaten mit (siehe dortigen Kommentar),
  // da die Tabellen-Header dort den Netzzustand als Textsuffix kodieren.
  function aktuellesDiagramm() {
    if (!ergebnis) return null;
    if (chartType === "gruppiert") {
      return modus === "relativ" ? ergebnis.diagramm_relativ : ergebnis.diagramm;
    }
    const tabelle = aktuelleTabelle();
    if (!tabelle) return null;
    const netzzustaende = tabelle.headers.slice(1);
    const zeilen = tabelle.rows.map((r) => ({ label: r[0], werte: r.slice(1).map((w) => parseFloat(w)) }));
    return { netzzustaende, zeilen };
  }

  function render() {
    btn.textContent = aktiv ? inaktivLabel : aktivLabel;
    pruefeAktualitaet();
    modusAbsolutBtn.classList.toggle("modus-aktiv", modus === "absolut");
    modusRelativBtn.classList.toggle("modus-aktiv", modus === "relativ");
    ansichtTabelleBtn.classList.toggle("modus-aktiv", ansicht === "tabelle");
    ansichtDiagrammBtn.classList.toggle("modus-aktiv", ansicht === "diagramm");
    if (!aktiv || !ergebnis) {
      tableContainer.innerHTML = "";
      chartContainer.innerHTML = "";
      legende.textContent = "";
      return;
    }
    legende.textContent = `Vergleich: ${netzzustaendeFuerLegende.join(", ")}`;
    const tabelle = aktuelleTabelle();
    if (ansicht === "diagramm") {
      tableContainer.innerHTML = "";
      const diagrammDaten = aktuellesDiagramm();
      const farben = new Map(basis.map((e) => [e.label, e.farbe]));
      if (chartType === "gruppiert") {
        renderGruppiertesBalkendiagramm(chartContainer, diagrammDaten ? diagrammDaten.kategorien : [], diagrammDaten ? diagrammDaten.serien : [], modus === "relativ" ? "%" : "", farben);
      } else {
        renderKleineVielfache(chartContainer, diagrammDaten ? diagrammDaten.netzzustaende : [], diagrammDaten ? diagrammDaten.zeilen : [], farben);
      }
    } else {
      chartContainer.innerHTML = "";
      renderAuswertungTable(tableContainer, tabelle.headers, tabelle.rows);
    }
  }

  btn.addEventListener("click", () => {
    if (aktiv) {
      aktiv = false;
      hint.textContent = "";
      render();
      return;
    }
    const ausgewaehlteErgebnisse = state.ergebnisse.filter((e) => auswertungAuswahl.has(e.id));
    const ausgewaehlteFeatures = featuresJeNetz(ausgewaehlteErgebnisse);
    if (ausgewaehlteFeatures.length === 0) {
      hint.textContent = "Keine Netze für die Auswertung ausgewählt.";
      return;
    }
    // Legende in derselben Reihenfolge wie die Spalten (Reihenfolge der Ergebnisliste)
    netzzustaendeFuerLegende = ausgewaehlteErgebnisse.map((e) => e.label);
    aktiv = true;
    basis = ausgewaehlteErgebnisse.map((e) => ({ id: e.id, label: e.label, farbe: e.farbe }));
    ergebnis = null;
    hint.textContent = "Berechne...";
    render();
    fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ features: ausgewaehlteFeatures }),
    })
      .then((r) => r.json().then((data) => ({ ok: r.ok, data })))
      .then(({ ok, data }) => {
        if (!ok) throw new Error(data.detail || "Unbekannter Fehler.");
        ergebnis = data;
        hint.textContent = hatDaten(data.headers, data.rows) ? "" : "Keine auswertbaren Daten.";
        render();
      })
      .catch((err) => {
        hint.textContent = String(err.message || err);
        aktiv = false;
        render();
      });
  });

  modusAbsolutBtn.addEventListener("click", () => { modus = "absolut"; render(); });
  modusRelativBtn.addEventListener("click", () => { modus = "relativ"; render(); });
  ansichtTabelleBtn.addEventListener("click", () => { ansicht = "tabelle"; render(); });
  ansichtDiagrammBtn.addEventListener("click", () => { ansicht = "diagramm"; render(); });

  // CSV-Export ist bewusst von der Auswertungs-Auswahl oben entkoppelt und
  // holt sich frisch ALLE bislang gebildeten Netzzustaende -- unabhaengig
  // davon, was gerade in der Tabelle/im Diagramm angezeigt wird.
  function refreshCsvBtn() {
    csvBtn.disabled = state.ergebnisse.length === 0;
  }
  refreshCsvBtn();
  auswertungBoxRefreshers.push(refreshCsvBtn);

  csvBtn.addEventListener("click", () => {
    const alleFeatures = featuresJeNetz(state.ergebnisse);
    if (alleFeatures.length === 0) return;
    csvHint.textContent = "Exportiere...";
    fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ features: alleFeatures }),
    })
      .then((r) => r.json().then((data) => ({ ok: r.ok, data })))
      .then(({ ok, data }) => {
        if (!ok) throw new Error(data.detail || "Unbekannter Fehler.");
        const tabelle = modus === "relativ"
          ? { headers: data.headers_relativ, rows: data.rows_relativ }
          : { headers: data.headers, rows: data.rows };
        const dateiname = modus === "relativ" ? csvFilename.replace(".csv", "-relativ.csv") : csvFilename;
        downloadCsv(dateiname, tabelle.headers, tabelle.rows);
        csvHint.textContent = "";
      })
      .catch((err) => {
        csvHint.textContent = String(err.message || err);
      });
  });
}

// --- Faerbung und Legende der Ergebnisnetze ---------------------------------
// Ein Blau von dunkel nach hell: die Verbindungsstufen sind geordnet.
const VFS_FARBEN = { I: "#0d366b", II: "#1c5cab", III: "#3987e5", IV: "#6da7ec" };
let farbModusWahl = null; // null = automatisch

// Automatisch: ein sichtbares Netz nach Stufe, mehrere nach Netz (sonst waeren
// die Laeufe nicht unterscheidbar).
function farbModus() {
  return farbModusWahl || (state.ergebnisse.filter((e) => e.visible).length > 1 ? "netz" : "vfs");
}

function ergebnisLinienFarbe(modus) {
  return modus === "vfs"
    ? ["match", ["get", "vfs"], ...Object.entries(VFS_FARBEN).flat(), NETZZUSTAND_FARBE_FALLBACK]
    : ["coalesce", ["get", "__farbe"], NETZZUSTAND_FARBE_FALLBACK];
}

function renderNetzLegende() {
  const sichtbar = state.ergebnisse.filter((e) => e.visible);
  const box = document.getElementById("netz-legende");
  box.hidden = sichtbar.length === 0;
  const modus = farbModus();
  box.querySelectorAll("[data-farbmodus]").forEach((b) => b.classList.toggle("modus-aktiv", b.dataset.farbmodus === modus));
  document.getElementById("ergebnisse-list").classList.toggle("ohne-farbpunkt", modus === "vfs");
  const vorhanden = new Set(sichtbar.flatMap((e) => e.geojson.features.map((f) => f.properties.vfs)));
  const zeile = (farbe, hoehe, text) =>
    `<div class="netz-legende-zeile"><span class="netz-legende-linie" style="height:${hoehe}px;background:${farbe}"></span>${escapeHtml(text)}</div>`;
  let html = Object.keys(VFS_FARBEN)
    .filter((vfs) => vorhanden.has(vfs))
    .map((vfs) => zeile(modus === "vfs" ? VFS_FARBEN[vfs] : "#555", Math.max(1, VFS_LINE_WIDTH_PX[vfs]), `VFS ${vfs}`))
    .join("");
  if (modus === "netz") html += `<hr />` + sichtbar.map((e) => zeile(e.farbe, 4, e.label)).join("");
  document.getElementById("netz-legende-eintraege").innerHTML = html;
}

document.querySelectorAll("[data-farbmodus]").forEach((b) =>
  b.addEventListener("click", () => {
    farbModusWahl = b.dataset.farbmodus;
    updateErgebnisLayer();
  }));

function ensureResultLayer() {
  if (map.getLayer(RESULT_LAYER_ID)) return;
  map.addSource(RESULT_SOURCE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  addLayerOrdered({
    id: RESULT_LAYER_ID,
    type: "line",
    source: RESULT_SOURCE_ID,
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": ergebnisLinienFarbe(farbModus()),
      "line-width": ["match", ["get", "vfs"], "I", VFS_LINE_WIDTH_PX.I, "II", VFS_LINE_WIDTH_PX.II, "III", VFS_LINE_WIDTH_PX.III, "IV", VFS_LINE_WIDTH_PX.IV, 1.0],
    },
  });
}

function updateErgebnisLayer() {
  schliesseRelationen();
  ensureResultLayer();
  const merged = {
    type: "FeatureCollection",
    features: state.ergebnisse
      .filter((e) => e.visible)
      .flatMap((e) => e.geojson.features.map((f) => ({ ...f, properties: { ...f.properties, __farbe: e.farbe } }))),
  };
  map.getSource(RESULT_SOURCE_ID).setData(merged);
  map.setPaintProperty(RESULT_LAYER_ID, "line-color", ergebnisLinienFarbe(farbModus()));
  renderNetzLegende();
}

let ergebnisIdCounter = 0;
// Ein Zaehler pro Berechnen-Klick (nicht pro Ergebnisnetz-Eintrag) --
// Nullfall und Planfall aus demselben Planfall-Lauf teilen sich dieselbe
// Lauf-Nummer, damit ihre Zusammengehoerigkeit am Label ablesbar ist.
// Ersetzt eine fruehere getrennte "#2/#3"-Zaehlung je Netzzustand, die bei
// gemischten Nullfall-/Planfall-Laeufen auseinanderlaufen konnte (z. B.
// "Nullfall #3" neben "Planfall (Ziel SAQ C) #2" aus demselben Klick).
let ergebnisLaufCounter = 0;

function ergebnisLabelFor(netzzustandKey, netzanpassungRegeln, netzanpassungLabel, lauf, eigeneRegeln) {
  let label = netzzustandLabelFor(netzzustandKey);
  if (netzanpassungRegeln && netzanpassungRegeln.length > 0) {
    label += ` – ${netzanpassungLabel || "angepasst"}`;
  }
  if (eigeneRegeln) label += " – eigene Regeln";
  label += ` (Lauf ${lauf})`;
  return label;
}

// Eigene Auswahl fuer die Auswertung, bewusst getrennt von e.visible (das
// steuert nur, was auf der Karte gezeichnet wird) -- siehe
// renderAuswertungAuswahlListe(). Neue Ergebnisse werden hier default
// aufgenommen (man will das gerade Berechnete i. d. R. auch auswerten).
const auswertungAuswahl = new Set();
// Von setupAuswertungBox() befuellt: je Box eine Funktion, die den
// CSV-Button-Zustand (aktiviert sobald ueberhaupt Ergebnisse vorhanden sind,
// unabhaengig von der Auswertungs-Auswahl -- der Export umfasst immer alle
// Netzzustaende) neu bewertet.
const auswertungBoxRefreshers = [];

function addErgebnis(geojson, label, netzzustandKey) {
  // label enthaelt bereits die Lauf-Nummer (siehe ergebnisLabelFor()) und
  // ist dadurch garantiert eindeutig -- keine zusaetzliche "#2"-Zaehlung
  // mehr noetig.
  const farbe = freieNetzFarbe(state.ergebnisse.map((e) => e.farbe));
  const id = ++ergebnisIdCounter;
  state.ergebnisse.push({ id, label, geojson, visible: true, netzzustandKey, farbe });
  auswertungAuswahl.add(id);
  oeffneSchritt(4);
  renderErgebnisListe();
  renderAuswertungAuswahlListe();
  renderSegmentierungQuelleOptions();
  auswertungBoxRefreshers.forEach((fn) => fn());
  updateErgebnisLayer();
  // Segmentierung bewusst NICHT automatisch neu berechnen: sie ist eine
  // eigenstaendige, per Knopfdruck erzeugte Momentaufnahme und soll
  // unabhaengig von spaeteren Aenderungen an den Ergebnisnetzen bestehen
  // bleiben (siehe updateSegmentierung()).
}

function removeErgebnis(id) {
  state.ergebnisse = state.ergebnisse.filter((e) => e.id !== id);
  auswertungAuswahl.delete(id);
  renderErgebnisListe();
  renderAuswertungAuswahlListe();
  renderSegmentierungQuelleOptions();
  auswertungBoxRefreshers.forEach((fn) => fn());
  updateErgebnisLayer();
}

// Aendert nur die Reihenfolge in state.ergebnisse -- diese Reihenfolge
// bestimmt sowohl die Anzeige in der Liste als auch die Zeichenreihenfolge
// auf der Karte (siehe updateErgebnisLayer(): die Merge-Reihenfolge der
// Features folgt state.ergebnisse, spaeter gemergte Features liegen bei
// Ueberlappung optisch oben). Betrifft nur die Reihenfolge, keine anderen
// Eigenschaften (Sichtbarkeit/Farbe bleiben unveraendert).
function moveErgebnis(id, richtung) {
  const index = state.ergebnisse.findIndex((e) => e.id === id);
  const neuerIndex = index + richtung;
  if (index < 0 || neuerIndex < 0 || neuerIndex >= state.ergebnisse.length) return;
  const [entry] = state.ergebnisse.splice(index, 1);
  state.ergebnisse.splice(neuerIndex, 0, entry);
  renderErgebnisListe();
  updateErgebnisLayer();
}

function renderAuswertungAuswahlListe() {
  const list = document.getElementById("auswertung-auswahl-list");
  list.innerHTML = "";
  state.ergebnisse.forEach((e) => {
    const li = document.createElement("li");
    const label = document.createElement("label");
    label.style.display = "flex";
    label.style.gap = "6px";
    label.style.alignItems = "center";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = auswertungAuswahl.has(e.id);
    checkbox.onchange = () => {
      if (checkbox.checked) auswertungAuswahl.add(e.id);
      else auswertungAuswahl.delete(e.id);
      auswertungBoxRefreshers.forEach((fn) => fn());
    };
    label.appendChild(checkbox);
    const swatch = document.createElement("span");
    swatch.style.display = "inline-block";
    swatch.style.width = "10px";
    swatch.style.height = "10px";
    swatch.style.borderRadius = "50%";
    swatch.style.background = e.farbe || NETZZUSTAND_FARBE_FALLBACK;
    label.appendChild(swatch);
    const span = document.createElement("span");
    span.textContent = `${e.label} (${e.geojson.features.length})`;
    label.appendChild(span);
    li.appendChild(label);
    list.appendChild(li);
  });
}

// Experimentell: uebergibt ein Ergebnisnetz an die Seite vorrangnetz.html
// (eigenes Fenster) per localStorage. Uebergeben wird nur je Way die hoechste
// VFS (kompakt, ohne Geometrien); Geometrie und Attribute ergaenzt das Backend.
const VORRANG_UEBERGABE_KEY = "lkw_vorrang_uebergabe";

function oeffneVorrangnetz(ergebnis) {
  const rang = { I: 0, II: 1, III: 2, IV: 3 };
  const besteVfs = new Map();
  ergebnis.geojson.features.forEach((f) => {
    const p = f.properties || {};
    if (!(p.vfs in rang)) return;
    (p.osm_way_ids || []).forEach((id) => {
      const alt = besteVfs.get(id);
      if (alt === undefined || rang[p.vfs] < rang[alt]) besteVfs.set(id, p.vfs);
    });
  });
  if (besteVfs.size === 0) {
    alert("Dieses Ergebnisnetz enthält keine OSM-Ways.");
    return;
  }
  const gruppen = {};
  besteVfs.forEach((vfs, id) => {
    (gruppen[vfs] = gruppen[vfs] || []).push(id);
  });
  const features = Object.entries(gruppen).map(([vfs, ids]) => ({
    type: "Feature",
    properties: { vfs, osm_way_ids: ids },
    geometry: null,
  }));
  // Eingangsmatrix: je Relation Start und Ziel der berechneten Route (fuer die
  // Wirkungsanalyse im Vorrangnetz-Fenster)
  const relationen = [];
  const gesehen = new Set();
  ergebnis.geojson.features.forEach((f) => {
    const g = f.geometry;
    const p = f.properties || {};
    if (!g) return;
    const koord = g.type === "LineString" ? g.coordinates : g.type === "MultiLineString" ? g.coordinates.flat() : null;
    if (!koord || koord.length < 2) return;
    if (p.id !== undefined && p.id !== null) {
      if (gesehen.has(p.id)) return;
      gesehen.add(p.id);
    }
    relationen.push({ von: koord[0].slice(0, 2), bis: koord[koord.length - 1].slice(0, 2), verkehrsart: p.verkehrsart || null });
  });
  try {
    localStorage.setItem(VORRANG_UEBERGABE_KEY, JSON.stringify({ label: ergebnis.label, features, relationen }));
  } catch (err) {
    alert("Übergabe an das Fenster „Vorrangrouten“ fehlgeschlagen: " + err.message);
    return;
  }
  window.open("vorrangnetz.html", "lkw_vorrangnetz");
}

function renderErgebnisListe() {
  document.getElementById("ergebnisse-count").textContent = state.ergebnisse.length;
  const list = document.getElementById("ergebnisse-list");
  list.innerHTML = "";
  state.ergebnisse.forEach((e, index) => {
    const li = document.createElement("li");
    const label = document.createElement("label");
    label.style.display = "flex";
    label.style.gap = "6px";
    label.style.alignItems = "center";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = e.visible;
    checkbox.onchange = () => {
      e.visible = checkbox.checked;
      updateErgebnisLayer();
    };
    label.appendChild(checkbox);
    const swatch = document.createElement("span");
    swatch.className = "farbpunkt";
    swatch.style.display = "inline-block";
    swatch.style.width = "10px";
    swatch.style.height = "10px";
    swatch.style.borderRadius = "50%";
    swatch.style.background = e.farbe || NETZZUSTAND_FARBE_FALLBACK;
    label.appendChild(swatch);
    const span = document.createElement("span");
    span.textContent = `${e.label} (${e.geojson.features.length})`;
    label.appendChild(span);
    li.appendChild(label);

    const aktionen = document.createElement("div");
    aktionen.className = "ergebnis-aktionen";

    const hochBtn = document.createElement("button");
    hochBtn.className = "ergebnis-move-btn";
    hochBtn.textContent = "▲";
    hochBtn.title = "Nach oben verschieben";
    hochBtn.disabled = index === 0;
    hochBtn.onclick = () => moveErgebnis(e.id, -1);
    aktionen.appendChild(hochBtn);

    const runterBtn = document.createElement("button");
    runterBtn.className = "ergebnis-move-btn";
    runterBtn.textContent = "▼";
    runterBtn.title = "Nach unten verschieben";
    runterBtn.disabled = index === state.ergebnisse.length - 1;
    runterBtn.onclick = () => moveErgebnis(e.id, 1);
    aktionen.appendChild(runterBtn);

    const btn = document.createElement("button");
    btn.textContent = "×";
    btn.onclick = () => removeErgebnis(e.id);
    aktionen.appendChild(btn);

    li.appendChild(aktionen);

    const vorrangBtn = document.createElement("button");
    vorrangBtn.className = "vorrang-btn";
    vorrangBtn.textContent = "Vorrangrouten ableiten";
    vorrangBtn.title = "Aus diesem Ergebnisnetz Vorrangrouten ableiten (öffnet ein neues Fenster)";
    vorrangBtn.onclick = () => oeffneVorrangnetz(e);
    li.appendChild(vorrangBtn);
    list.appendChild(li);
  });

  if (segmentierungAktiv) {
    const li = document.createElement("li");
    const label = document.createElement("label");
    label.style.display = "flex";
    label.style.gap = "6px";
    label.style.alignItems = "center";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = true;
    checkbox.onchange = () => {
      segmentierungAktiv = false;
      updateSegmentierung();
    };
    label.appendChild(checkbox);
    // Bewusst ein Quadrat statt des runden Punkts der einzelnen Laeufe: macht
    // auf den ersten Blick klar, dass dies eine abgeleitete Ansicht ist, kein
    // eigener Berechnen-Lauf. Einfarbig (statt Farbverlauf/Muster) fuer
    // zuverlaessige Darstellung in jedem Browser.
    const swatch = document.createElement("span");
    swatch.style.display = "inline-block";
    swatch.style.width = "10px";
    swatch.style.height = "10px";
    swatch.style.background = "#555555";
    swatch.style.border = "1px solid #999";
    label.appendChild(swatch);
    const span = document.createElement("span");
    let text = segmentierungQuelleLabel ? `${segmentierungQuelleLabel}_segmentiert` : "Netz in Kanten segmentieren";
    if (segmentierungStatus === "lade") text += " (laedt...)";
    else if (segmentierungStatus) text += ` (${segmentierungStatus.count})`;
    span.textContent = text;
    span.style.fontStyle = "italic";
    label.appendChild(span);
    li.appendChild(label);

    const btn = document.createElement("button");
    btn.textContent = "×";
    btn.onclick = () => {
      segmentierungAktiv = false;
      updateSegmentierung();
    };
    li.appendChild(btn);
    list.appendChild(li);
  }
}

// Anzeigenamen fuer die Nutzart-Flags aus /api/segmentierung (nutzart_<slug>),
// dieselben 6 ALKIS-Nutzungsarten wie ALKIS_NUTZARTEN in auswertung_dialog.py.
const NUTZART_LABELS = {
  nutzart_industrie_gewerbeflaeche: "Industrie-/Gewerbefläche",
  nutzart_flaeche_gemischte_nutzung: "Fläche gemischter Nutzung",
  nutzart_flaeche_besondere_praegung: "Fläche besonderer funktionaler Prägung",
  nutzart_friedhof: "Friedhof",
  nutzart_sport_freizeit_erholung: "Sport-/Freizeit-/Erholungsfläche",
  nutzart_wohnbauflaeche: "Wohnbaufläche",
};

function ensureSegmentierungLayer() {
  if (map.getLayer(SEGMENTIERUNG_LINE_LAYER_ID)) return;
  if (!map.getSource(SEGMENTIERUNG_SOURCE_ID)) {
    map.addSource(SEGMENTIERUNG_SOURCE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  }
  addLayerOrdered({
    id: SEGMENTIERUNG_LINE_LAYER_ID,
    type: "line",
    source: SEGMENTIERUNG_SOURCE_ID,
    layout: { visibility: "none", "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": netzzustandFarbeExpression("netzzustand"),
      "line-width": ["match", ["get", "vfs"], "I", VFS_LINE_WIDTH_PX.I, "II", VFS_LINE_WIDTH_PX.II, "III", VFS_LINE_WIDTH_PX.III, "IV", VFS_LINE_WIDTH_PX.IV, 2.5],
      "line-opacity": 0.45,
    },
  });

  // Hervorhebung der angeklickten Kante: eigener Layer auf derselben Source,
  // per Filter auf genau die geklickte osm_id+netzzustand-Kombination
  // beschraenkt (dieselbe osm_id kann in mehreren Netzzustaenden auftauchen,
  // Filter nur nach osm_id wuerde dann mehrere Kanten gleichzeitig hervorheben).
  addLayerOrdered({
    id: SEGMENTIERUNG_HERVORHEBUNG_LAYER_ID,
    type: "line",
    source: SEGMENTIERUNG_SOURCE_ID,
    filter: ["==", ["get", "osm_id"], -1],
    layout: { visibility: "none", "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": "#000000",
      "line-width": ["+", ["match", ["get", "vfs"], "I", VFS_LINE_WIDTH_PX.I, "II", VFS_LINE_WIDTH_PX.II, "III", VFS_LINE_WIDTH_PX.III, "IV", VFS_LINE_WIDTH_PX.IV, 2.5], 3],
    },
  });

  map.on("mouseenter", SEGMENTIERUNG_LINE_LAYER_ID, () => { map.getCanvas().style.cursor = "pointer"; });
  map.on("mouseleave", SEGMENTIERUNG_LINE_LAYER_ID, () => { map.getCanvas().style.cursor = ""; });
  map.on("click", SEGMENTIERUNG_LINE_LAYER_ID, (e) => {
    if (!e.features || e.features.length === 0) return;
    const props = e.features[0].properties;
    showSegmentierungPopup(e.lngLat, props);
    map.setFilter(SEGMENTIERUNG_HERVORHEBUNG_LAYER_ID, ["all", ["==", ["get", "osm_id"], props.osm_id], ["==", ["get", "netzzustand"], props.netzzustand]]);
    map.setLayoutProperty(SEGMENTIERUNG_HERVORHEBUNG_LAYER_ID, "visibility", "visible");
  });
}

function showSegmentierungPopup(lngLat, p) {
  const nutzartZeilen = Object.keys(NUTZART_LABELS)
    .filter((k) => Number(p[k]) === 1)
    .map((k) => NUTZART_LABELS[k]);
  const zeilen = [
    `<strong>OSM-Way-ID ${escapeHtml(p.osm_id)}</strong>`,
    `Netzzustand: ${escapeHtml(p.netzzustand)}`,
    `Höchste VFS-Stufe: ${escapeHtml(p.vfs || "-")}`,
    `Verbindungen: ${p.anzahl_verbindungen} (VFS I:${p.anzahl_vfs_i} II:${p.anzahl_vfs_ii} III:${p.anzahl_vfs_iii} IV:${p.anzahl_vfs_iv})`,
    `Quell-/Ziel:${p.anzahl_quell_ziel} Binnen:${p.anzahl_binnen} Durchgang:${p.anzahl_durchgang}`,
    `Angebaut/sensibel: ${escapeHtml(p.angebaut_sensibel)}`,
    `Einwohner: ${p.einwohner} (Lärmpunkte: ${p.einwohner_laermpunkte})`,
    `Lkw-Unfälle: ${p.unfall_lkw}, Luftmessstellen: ${p.luft_messstelle}`,
  ];
  if (nutzartZeilen.length > 0) {
    zeilen.push(`Nutzart: ${escapeHtml(nutzartZeilen.join(", "))}`);
  }
  new maplibregl.Popup({ closeOnClick: true })
    .setLngLat(lngLat)
    .setHTML(zeilen.join("<br/>"))
    .addTo(map);
}

let segmentierungAktiv = false;
let segmentierungStatus = null; // null = aus, "lade" = Anfrage laeuft, sonst {count, uebersprungen}
let segmentierungQuelleLabel = ""; // Bezeichnung des Ergebnisnetzes, aus dem die aktuelle Segmentierung gebildet wurde

// Hervorhebung ist an eine konkrete osm_id+netzzustand-Kombination gebunden --
// nach Aus-/Neuberechnung der Segmentierung koennte diese Kante nicht mehr
// existieren, daher hier immer mit zuruecksetzen statt veraltet stehen zu lassen.
function versteckeSegmentierungHervorhebung() {
  if (map.getLayer(SEGMENTIERUNG_HERVORHEBUNG_LAYER_ID)) {
    map.setLayoutProperty(SEGMENTIERUNG_HERVORHEBUNG_LAYER_ID, "visibility", "none");
  }
}

// Auswahl-Dropdown fuer die Segmentierungs-Quelle -- bewusst genau EIN
// Ergebnisnetz (nicht mehrere wie bei Auswertung/GeoPackage-Export), damit
// der Name des Ergebnisses eindeutig "<Ergebnisnetz>_segmentiert" lauten kann.
function renderSegmentierungQuelleOptions() {
  const select = document.getElementById("segmentierung-quelle");
  const vorherigeAuswahl = select.value;
  select.innerHTML = state.ergebnisse.map((e) => `<option value="${e.id}">${escapeHtml(e.label)}</option>`).join("");
  if (state.ergebnisse.some((e) => String(e.id) === vorherigeAuswahl)) {
    select.value = vorherigeAuswahl;
  }
  select.disabled = state.ergebnisse.length === 0;
}

function updateSegmentierung() {
  const hint = document.getElementById("segmentierung-hint");
  const btn = document.getElementById("segmentierung-btn");

  ensureSegmentierungLayer();

  if (!segmentierungAktiv) {
    map.setLayoutProperty(SEGMENTIERUNG_LINE_LAYER_ID, "visibility", "none");
    versteckeSegmentierungHervorhebung();
    hint.textContent = "";
    btn.textContent = "Netz in Kanten segmentieren";
    segmentierungStatus = null;
    renderErgebnisListe();
    return;
  }
  btn.textContent = "Segmentierung ausblenden";

  const quelle = state.ergebnisse.find((e) => String(e.id) === document.getElementById("segmentierung-quelle").value);
  if (!quelle) {
    map.setLayoutProperty(SEGMENTIERUNG_LINE_LAYER_ID, "visibility", "none");
    versteckeSegmentierungHervorhebung();
    hint.textContent = "Bitte ein Ergebnisnetz auswählen.";
    segmentierungStatus = null;
    renderErgebnisListe();
    return;
  }
  segmentierungQuelleLabel = quelle.label;

  hint.textContent = "Berechne Segmentierung...";
  segmentierungStatus = "lade";
  renderErgebnisListe();
  fetch("/api/segmentierung", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ features: quelle.geojson.features }),
  })
    .then((r) => r.json())
    .then((geojson) => {
      map.getSource(SEGMENTIERUNG_SOURCE_ID).setData(geojson);
      map.setLayoutProperty(SEGMENTIERUNG_LINE_LAYER_ID, "visibility", "visible");
      versteckeSegmentierungHervorhebung();
      hint.textContent = geojson.uebersprungen
        ? `${geojson.features.length} Kante(n) segmentiert (${geojson.uebersprungen} nicht im lokalen OSM-Netz gefunden).`
        : `${geojson.features.length} Kante(n) segmentiert.`;
      segmentierungStatus = { count: geojson.features.length, uebersprungen: geojson.uebersprungen };
      renderErgebnisListe();
    })
    .catch(() => {
      hint.textContent = "Segmentierung konnte nicht berechnet werden.";
      segmentierungStatus = null;
      renderErgebnisListe();
    });
}

document.getElementById("segmentierung-btn").addEventListener("click", () => {
  segmentierungAktiv = !segmentierungAktiv;
  updateSegmentierung();
});

setupAuswertungBox({
  btnId: "verbindungsbezogen-btn", hintId: "verbindungsbezogen-hint", legendeId: "verbindungsbezogen-legende",
  tableId: "verbindungsbezogen-table", chartId: "verbindungsbezogen-chart",
  csvBtnId: "verbindungsbezogen-csv-btn", csvHintId: "verbindungsbezogen-csv-hint",
  modusAbsolutId: "verbindungsbezogen-modus-absolut", modusRelativId: "verbindungsbezogen-modus-relativ",
  ansichtTabelleId: "verbindungsbezogen-ansicht-tabelle", ansichtDiagrammId: "verbindungsbezogen-ansicht-diagramm",
  chartType: "gruppiert",
  endpoint: "/api/auswertung/verbindungsbezogen", csvFilename: "verbindungsbezogen.csv",
  aktivLabel: "Auswertung anzeigen", inaktivLabel: "Auswertung ausblenden",
});
setupAuswertungBox({
  btnId: "netzbezogen-btn", hintId: "netzbezogen-hint", legendeId: "netzbezogen-legende",
  tableId: "netzbezogen-table", chartId: "netzbezogen-chart",
  csvBtnId: "netzbezogen-csv-btn", csvHintId: "netzbezogen-csv-hint",
  modusAbsolutId: "netzbezogen-modus-absolut", modusRelativId: "netzbezogen-modus-relativ",
  ansichtTabelleId: "netzbezogen-ansicht-tabelle", ansichtDiagrammId: "netzbezogen-ansicht-diagramm",
  chartType: "kleine_vielfache",
  endpoint: "/api/auswertung/netzbezogen", csvFilename: "netzbezogen.csv",
  aktivLabel: "Auswertung anzeigen", inaktivLabel: "Auswertung ausblenden",
});

document
  .querySelectorAll('input[name="mode"], #include-quell-ziel, #include-binnen, #include-durchgang')
  .forEach((el) => el.addEventListener("change", aktualisiereAufwand));

let berechnungAbbruch = null;
document.getElementById("berechnen-abbrechen-btn").addEventListener("click", () => berechnungAbbruch?.abort());

document.getElementById("berechnen-btn").addEventListener("click", async () => {
  if (state.zentralitaeten.length === 0) {
    setStatus("Mindestens eine Innergemeindliche Zentralität erforderlich.", "error");
    return;
  }

  const mode = document.querySelector('input[name="mode"]:checked').value;
  const body = {
    zentralitaeten: state.zentralitaeten.map((p) => ({ name: p.name, hierarchiestufe: p.hierarchiestufe, lon: p.lon, lat: p.lat })),
    anbindungspunkte: state.anbindungspunkte.map((p) => ({ name: p.name, strassenklasse: p.strassenklasse, lon: p.lon, lat: p.lat })),
    mode,
    vorgabe_saq: mode === "planfall" ? document.getElementById("saq-select").value : null,
    include_quell_ziel: document.getElementById("include-quell-ziel").checked,
    include_binnen: document.getElementById("include-binnen").checked,
    include_durchgang: document.getElementById("include-durchgang").checked,
    netzanpassung_regeln: state.netzanpassungRegeln,
    netzanpassung_label: document.getElementById("netzanpassung-label").value.trim() || null,
    verflechtungsregeln: state.verflechtungsregeln,
  };

  const fortschrittEl = document.getElementById("berechnen-fortschritt");
  const balkenEl = document.getElementById("berechnen-fortschritt-balken");
  setStatus("Berechne...", "");
  document.getElementById("berechnen-btn").disabled = true;
  fortschrittEl.style.display = "";
  balkenEl.style.width = "0%";
  berechnungAbbruch = new AbortController();
  const abbrechenBtn = document.getElementById("berechnen-abbrechen-btn");
  abbrechenBtn.style.display = "";
  let ersterFortschritt = null;
  let relationenGesamt = 0;
  try {
    const resp = await fetch("/api/netzbildung", {
      signal: berechnungAbbruch.signal,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!resp.ok) {
      const data = await resp.json();
      const detail = Array.isArray(data.detail)
        ? data.detail.map((d) => d.msg || JSON.stringify(d)).join("; ")
        : data.detail;
      throw new Error(detail || "Unbekannter Fehler.");
    }

    // Antwort ist ein NDJSON-Stream (siehe WEB_SPEC.md): eine Zeile pro
    // {"type":"progress",...} waehrend der Berechnung, zum Schluss genau
    // eine {"type":"result", geojson:{...}} bzw. bei einem Subprozess-
    // Fehler {"type":"error", detail:"..."} -- ein HTTP-502 wie frueher ist
    // ab Streamingbeginn nicht mehr moeglich, da der Statuscode 200 schon
    // committet ist.
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let geojson = null;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIdx;
      while ((newlineIdx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newlineIdx);
        buffer = buffer.slice(newlineIdx + 1);
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === "progress") {
          const prozent = Math.round((event.current / event.total) * 100);
          balkenEl.style.width = `${prozent}%`;
          relationenGesamt = event.total;
          ersterFortschritt ??= { zeit: performance.now(), current: event.current };
          const erledigt = event.current - ersterFortschritt.current;
          const rest = erledigt > 0
            ? `, noch ca. ${dauerText(((performance.now() - ersterFortschritt.zeit) / 1000 / erledigt) * (event.total - event.current + 1))}`
            : "";
          setStatus(`Berechne... (${event.current}/${event.total}${rest})`, "");
        } else if (event.type === "error") {
          throw new Error(event.detail || "Unbekannter Fehler.");
        } else if (event.type === "result") {
          geojson = event.geojson;
        }
      }
    }
    if (!geojson) {
      throw new Error("Keine Ergebnisdaten empfangen.");
    }
    if (ersterFortschritt && relationenGesamt > 1) {
      const sekunden = (performance.now() - ersterFortschritt.zeit) / 1000;
      sekundenProRelation(mode, sekunden / (relationenGesamt - ersterFortschritt.current + 1));
      aktualisiereAufwand();
    }

    // Planfall liefert je Relation ZWEI Zeilen in einer Antwort (Nullfall +
    // Planfall, siehe netzbildung_batch.py::all_rows) -- nach dem eigenen
    // vorgabe_saq_iterationsschritt-Feld je Feature aufteilen und als
    // getrennte Ergebnisnetze anlegen (sonst laeuft die Nullfall-Route in
    // der Planfall-Faerbung mit und die beiden Netzzustaende sind auf der
    // Karte nicht mehr auseinanderzuhalten).
    const gruppen = new Map();
    for (const feature of geojson.features) {
      const key = feature.properties.vorgabe_saq_iterationsschritt;
      if (!gruppen.has(key)) gruppen.set(key, []);
      gruppen.get(key).push(feature);
    }
    // Eine gemeinsame Lauf-Nummer fuer alle aus diesem Klick entstehenden
    // Ergebnisnetze (siehe ergebnisLaufCounter oben) -- macht bei Planfall
    // sichtbar, dass Nullfall und Planfall zusammengehoeren.
    const lauf = ++ergebnisLaufCounter;
    for (const [netzzustandKey, features] of gruppen) {
      addErgebnis(
        { type: "FeatureCollection", features },
        ergebnisLabelFor(netzzustandKey, state.netzanpassungRegeln, body.netzanpassung_label, lauf, body.verflechtungsregeln),
        netzzustandKey,
      );
    }
    setStatus(`Fertig: ${geojson.features.length} Ergebniszeile(n).`, "ok");
  } catch (err) {
    if (err.name === "AbortError") setStatus("Berechnung abgebrochen.", "");
    else setStatus(String(err.message || err), "error");
  } finally {
    abbrechenBtn.style.display = "none";
    document.getElementById("berechnen-btn").disabled = false;
    fortschrittEl.style.display = "none";
  }
});

renderLists();
renderSegmentierungQuelleOptions();
updateAnsicht();

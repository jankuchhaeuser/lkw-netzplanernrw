// Wirkung auf die Navigation (experimentell) -- Schritt "2 Wirkung" im
// Vorrangnetz-Fenster, siehe WEB_SPEC.md.
//
// Die Relationen des Ergebnisnetzes (Eingangsmatrix) werden im Backend zweimal
// ueber GraphHopper auf das OSM-Netz umgelegt: ohne Vorrangnetz (Nullfall) und
// mit einer Priority auf dem uebrigen Netz. Die Kantenfarbe zeigt die Differenz
// der Relationen je Kante. Greift auf Globals aus vorrangnetz.js zu (map,
// kandidaten, extras, relationen, aktiverTab, fehler, FARBEN, ...).

const EINFLUSS_STANDARD = 0.25; // = Widerstand +33 % auf dem uebrigen Netz (siehe Erlaeuterung in vorrangnetz.html)
const WIRKUNG_MIN_PRIORITY = 0.05; // wie im Backend
const WIRKUNG_FARBEN_PLUS = ["#fcae91", "#fb6a4a", "#de2d26", "#a50f15"]; // Zunahme: hell -> dunkel
const WIRKUNG_FARBEN_MINUS = ["#9ecae1", "#4292c6", "#2171b5", "#08306b"]; // Abnahme: hell -> dunkel
const WIRKUNG_FARBE_GLEICH = "#9e9e9e";
const WIRKUNG_BREITE = [3, 4, 5.5, 7, 9]; // nach |Klasse| 0..4
const WIRKUNG_FARBE_NETZ = "#bdbdbd"; // uebriges OSM-Netz ohne Fahrten
const TAB1_LAYER = ["restriktionen-linien", "osmnetz-linien", "osmnetz-treffer", "kandidaten-linien", "kandidaten-treffer"];
const TAB2_LAYER = ["wirkung-netz-linien", "wirkung-halo", "wirkung-linien", "wirkung-treffer"];

let wirkungErgebnis = null; // letzte Antwort des Backends
let wirkungStand = null; // Vorrangnetz + Einfluss zum Zeitpunkt der Berechnung (Signatur)
let wirkungLaeuft = null; // AbortController waehrend der Berechnung

const zahlDe = (x, stellen = 0) =>
  Number(x).toLocaleString("de-DE", { minimumFractionDigits: stellen, maximumFractionDigits: stellen });
const vorzeichen = (x, stellen = 1) => (x > 0 ? "+" : x < 0 ? "−" : "") + zahlDe(Math.abs(x), stellen);

function einflussWert() {
  return parseFloat(document.getElementById("einfluss").value);
}

function vorrangWayIds() {
  return [...kandidaten, ...extras.values()].filter((f) => f.properties.vorrang).map((f) => f.properties.osm_id);
}

function wirkungSignatur() {
  const ids = vorrangWayIds().sort((a, b) => a - b);
  let h = 7;
  ids.forEach((i) => (h = (h * 31 + i) % 1000000007));
  return `${ids.length}:${h}:${einflussWert()}`;
}

function einflussText(s) {
  if (s === 0) return "Kein Einfluss: Der Widerstand bleibt auf allen Straßen unverändert, die Routen entsprechen dem Nullfall.";
  const p = Math.max(WIRKUNG_MIN_PRIORITY, 1 - s);
  return `Der Widerstand auf Straßen, die nicht zu den Vorrangrouten gehören, wird um ${zahlDe((1 / p - 1) * 100, 0)} % erhöht. Die Vorrangrouten bleiben unverändert.`;
}

function zeigeEinfluss() {
  const s = einflussWert();
  document.getElementById("einfluss-wert").textContent = zahlDe(s, 2);
  document.getElementById("einfluss-erklaerung").textContent = einflussText(s);
}

// Wird am Ende von aktualisiere() (vorrangnetz.js) und bei Reglerbewegung aufgerufen.
function wirkungAktualisiert() {
  const anzahlVorrang = vorrangWayIds().length;
  document.getElementById("wirkung-eingang").textContent =
    `Eingangsmatrix: ${zahlDe(relationen.length)} Relationen · Vorrangrouten: ${zahlDe(anzahlVorrang)} Segmente`;
  // Grund, falls die Berechnung nicht startbar ist (sonst wirkt der Knopf einfach "kaputt")
  let grund = "";
  if (!wirkungLaeuft) {
    if (kandidaten.length === 0) grund = "Das Ergebnisnetz wird geladen oder wurde nicht übergeben.";
    else if (relationen.length === 0) {
      grund = "Für dieses Ergebnisnetz liegt keine Eingangsmatrix vor. Bitte die Hauptseite neu laden und dort bei dem Ergebnisnetz erneut auf „Vorrangrouten ableiten“ klicken.";
    } else if (anzahlVorrang === 0) {
      grund = "Die Vorrangrouten enthalten keine Segmente. In Schritt 1 Kriterien lockern oder Segmente aufnehmen.";
    }
  }
  document.getElementById("wirkung-btn").disabled = !wirkungLaeuft && grund !== "";
  const grundEl = document.getElementById("wirkung-grund");
  grundEl.textContent = grund;
  grundEl.hidden = grund === "";
  document.getElementById("wirkung-veraltet").hidden = !(wirkungErgebnis && wirkungStand !== wirkungSignatur());
}

function waehleTab(name) {
  aktiverTab = name;
  // Kartenebenen und Legende passen sich dem geoeffneten Schritt an
  document.getElementById("ebenen").hidden = name !== "vorrang";
  document.getElementById("vorrang-legende").hidden = name !== "vorrang";
  document.getElementById("wirkung-legende").hidden = name !== "wirkung" || !wirkungErgebnis;
  document.getElementById("karten-legende").hidden = name === "wirkung" && !wirkungErgebnis;
  const sicht = (ids, an) =>
    ids.forEach((id) => map.getLayer(id) && map.setLayoutProperty(id, "visibility", an ? "visible" : "none"));
  sicht(TAB1_LAYER, name === "vorrang");
  sicht(TAB2_LAYER, name === "wirkung");
  fehler("");
  if (name === "vorrang") {
    ladeRestriktionen();
    ladeOsmNetz();
  } else {
    wirkungAktualisiert();
    ladeWirkungNetz();
  }
}

// --- Uebriges OSM-Netz (Hintergrund) ----------------------------------------
let wirkungNetzAnfrage = 0;
let wirkungNetzTimer = null;

function ladeWirkungNetz() {
  const quelle = map.getSource("wirkung-netz");
  if (!quelle || aktiverTab !== "wirkung") return;
  const hinweis = document.getElementById("wirkung-netz-hinweis");
  const nr = ++wirkungNetzAnfrage; // verwirft auch noch laufende Anfragen
  if (map.getZoom() < OSM_NETZ_MIN_ZOOM) {
    quelle.setData({ type: "FeatureCollection", features: [] });
    hinweis.textContent = `Übriges Straßennetz: erst ab Zoomstufe ${OSM_NETZ_MIN_ZOOM} sichtbar.`;
    return;
  }
  const b = map.getBounds();
  const nurHvs = map.getZoom() < OSM_NETZ_ALLE_ZOOM;
  const params = new URLSearchParams({
    min_lon: b.getWest(), min_lat: b.getSouth(), max_lon: b.getEast(), max_lat: b.getNorth(),
    nur_hvs: nurHvs, mit_restriktionen: true,
  });
  fetch(`/api/vorrangnetz/osm_netz?${params}`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Fehler ${r.status}`))))
    .then((geojson) => {
      if (nr !== wirkungNetzAnfrage) return; // veraltete Antwort
      quelle.setData(geojson);
      if (geojson.truncated) hinweis.textContent = "Übriges Straßennetz nur teilweise dargestellt, bitte weiter hineinzoomen.";
      else if (nurHvs) hinweis.textContent = `Übriges Straßennetz: nur Hauptverkehrsstraßen, ab höherer Zoomstufe alle Straßen.`;
      else hinweis.textContent = "";
    })
    .catch((err) => (hinweis.textContent = String(err.message || err)));
}

// --- Klassen und Darstellung ----------------------------------------------
// Je Seite vier Klassen gleicher Breite q (bei kleinen Differenzen q = 1, also
// ein Wert je Klasse); Klasse 0 = unveraendert befahren.
function klasseFuer(diff, q) {
  return diff === 0 ? 0 : Math.sign(diff) * Math.min(4, Math.ceil(Math.abs(diff) / q));
}

function klassenFarbe(k) {
  if (k === 0) return WIRKUNG_FARBE_GLEICH;
  return k > 0 ? WIRKUNG_FARBEN_PLUS[k - 1] : WIRKUNG_FARBEN_MINUS[-k - 1];
}

function klassenLabel(k, q, maxDiff) {
  if (k === 0) return "unverändert befahren";
  const a = Math.abs(k);
  const von = (a - 1) * q + 1;
  const bis = a === 4 ? Math.max(von, maxDiff) : a * q;
  const z = k > 0 ? "+" : "−";
  return von === bis ? `${z}${von}` : `${z}${von} bis ${z}${bis}`;
}

function wirkungFarbAusdruck() {
  const paare = [];
  for (let k = -4; k <= 4; k += 1) paare.push(k, klassenFarbe(k));
  return ["match", ["get", "klasse"], ...paare, WIRKUNG_FARBE_GLEICH];
}

function wirkungBreiteAusdruck() {
  const paare = [];
  for (let k = -4; k <= 4; k += 1) paare.push(k, WIRKUNG_BREITE[Math.abs(k)]);
  return ["match", ["get", "klasse"], ...paare, WIRKUNG_BREITE[0]];
}

function zeigeWirkung(ergebnis) {
  const features = ergebnis.geojson.features;
  const maxDiff = features.reduce((m, f) => Math.max(m, Math.abs(f.properties.diff)), 0);
  const q = Math.max(1, Math.ceil(maxDiff / 4));
  const vorhandeneKlassen = new Set();
  features.forEach((f) => {
    f.properties.klasse = klasseFuer(f.properties.diff, q);
    vorhandeneKlassen.add(f.properties.klasse);
  });
  map.getSource("wirkung").setData(ergebnis.geojson);

  // Kennzahlen
  const k = ergebnis.kennzahlen;
  const anteilDiff = k.vorrang_anteil_vorrang_pct - k.vorrang_anteil_nullfall_pct;
  let html =
    `<div><strong>${zahlDe(k.berechnet)}</strong> Relationen umgelegt, bei <strong>${zahlDe(k.geaendert)}</strong> ` +
    `(${zahlDe(k.berechnet ? (100 * k.geaendert) / k.berechnet : 0)} %) ändert sich die Route.</div>` +
    `<table class="kennzahlen"><tr><th></th><th>Nullfall</th><th>mit Vorrang</th><th>Änderung</th></tr>` +
    `<tr><td>Fahrleistung</td><td>${zahlDe(k.km_nullfall, 1)} km</td><td>${zahlDe(k.km_vorrang, 1)} km</td><td>${vorzeichen(k.km_aenderung_pct)} %</td></tr>` +
    `<tr><td>Fahrzeit</td><td>${zahlDe(k.zeit_nullfall_h, 2)} h</td><td>${zahlDe(k.zeit_vorrang_h, 2)} h</td><td>${vorzeichen(k.zeit_aenderung_pct)} %</td></tr>` +
    `<tr><td>Anteil Vorrangrouten an der Fahrleistung</td><td>${zahlDe(k.vorrang_anteil_nullfall_pct, 1)} %</td><td>${zahlDe(k.vorrang_anteil_vorrang_pct, 1)} %</td><td>${vorzeichen(anteilDiff)} Pp</td></tr>` +
    `</table>` +
    `<div class="hint" style="margin:6px 0 0">Größter Zeitzuschlag einer Relation: ${vorzeichen(k.max_zeitzuschlag_pct, 0)} %</div>`;
  const v = ergebnis.verlagerung;
  const zeile = (titel, [vorher, nachher]) =>
    `<tr><td>${titel}</td><td>${zahlDe(vorher, 1)} km</td><td>${zahlDe(nachher, 1)} km</td><td>${vorzeichen(nachher - vorher)} km</td></tr>`;
  html +=
    `<div style="margin-top:10px"><strong>Verlagerung im gesamten OSM-Straßennetz</strong></div>` +
    `<table class="kennzahlen"><tr><th>Fahrleistung auf</th><th>Nullfall</th><th>mit Vorrang</th><th>Änderung</th></tr>` +
    zeile("Vorrangrouten", v.fahrleistung_vorrang_km) +
    zeile("übrigen Straßen", v.fahrleistung_uebrige_km) +
    zeile("sensiblen Straßen (alle)", v.fahrleistung_sensibel_km) +
    `</table>` +
    `<div class="hint" style="margin:6px 0 0">Mehr Relationen auf ${zahlDe(v.laenge_mehr_km, 1)} km Straße, davon ` +
    `${zahlDe(v.laenge_mehr_ausserhalb_km, 1)} km außerhalb der Vorrangrouten. Weniger Relationen auf ${zahlDe(v.laenge_weniger_km, 1)} km.</div>`;
  if (k.fehlgeschlagen) {
    html += `<div class="hint" style="margin:4px 0 0">${zahlDe(k.fehlgeschlagen)} Relationen ohne Route (nicht berücksichtigt).</div>`;
  }
  if (k.relationen_gekuerzte_liste) {
    html += `<div class="hint" style="margin:4px 0 0">Die Vorrangrouten sind größer, als ein GraphHopper-Custom-Model fasst: je Relation wurden die Segmente nahe der Luftlinie berücksichtigt.</div>`;
  }
  document.getElementById("wirkung-ergebnis").innerHTML = html;

  // Legende nur mit den vorkommenden Klassen
  const reihenfolge = [4, 3, 2, 1, 0, -1, -2, -3, -4].filter((kl) => vorhandeneKlassen.has(kl));
  const zeilen = reihenfolge.map(
    (kl) => `<div><span class="stufe" style="background:${klassenFarbe(kl)}"></span>${klassenLabel(kl, q, maxDiff)}</div>`
  );
  const legende = document.getElementById("wirkung-legende");
  legende.hidden = aktiverTab !== "wirkung";
  document.getElementById("karten-legende").hidden = false;
  legende.innerHTML =
    `<strong>Relationen je Kante gegenüber dem Nullfall</strong>` +
    (reihenfolge.some((kl) => kl > 0) ? "" : `<div class="hint" style="margin:4px 0">Keine Kante nimmt mehr Relationen auf.</div>`) +
    zeilen.join("") +
    `<div><span class="stufe" style="background:${FARBEN.vorrang};opacity:.35"></span>Vorrangrouten (Unterlegung)</div>` +
    `<div><span class="stufe" style="background:${WIRKUNG_FARBE_NETZ}"></span>übriges Straßennetz ohne Fahrten</div>`;
}

// --- Berechnung ---------------------------------------------------------------
async function berechneWirkung() {
  if (wirkungLaeuft) {
    wirkungLaeuft.abort();
    return;
  }
  const ids = vorrangWayIds();
  if (!relationen.length || !ids.length) return;
  const steuerung = new AbortController();
  wirkungLaeuft = steuerung;
  const btn = document.getElementById("wirkung-btn");
  const fortschritt = document.getElementById("wirkung-fortschritt");
  btn.textContent = "Abbrechen";
  btn.disabled = false;
  fortschritt.hidden = false;
  fortschritt.removeAttribute("value"); // unbestimmt, bis die erste Meldung kommt
  fehler("");
  const stand = wirkungSignatur();

  try {
    const response = await fetch("/api/vorrangnetz/wirkung", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        relationen: relationen.map((r) => ({ von: r.von, bis: r.bis })),
        vorrang_way_ids: ids,
        einfluss: einflussWert(),
      }),
      signal: steuerung.signal,
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.detail || `Fehler ${response.status}`);
    }
    const leser = response.body.getReader();
    const decoder = new TextDecoder();
    let puffer = "";
    let ergebnis = null;
    const verarbeite = (zeile) => {
      if (!zeile.trim()) return;
      const meldung = JSON.parse(zeile);
      if (meldung.type === "progress") {
        fortschritt.max = meldung.total;
        fortschritt.value = meldung.current;
      } else if (meldung.type === "error") {
        throw new Error(meldung.detail);
      } else if (meldung.type === "result") {
        ergebnis = meldung;
      }
    };
    for (;;) {
      const { done, value } = await leser.read();
      if (done) break;
      puffer += decoder.decode(value, { stream: true });
      const zeilen = puffer.split("\n");
      puffer = zeilen.pop();
      zeilen.forEach(verarbeite);
    }
    verarbeite(puffer);
    if (!ergebnis) throw new Error("Keine Antwort erhalten.");
    wirkungErgebnis = ergebnis;
    wirkungStand = stand;
    zeigeWirkung(ergebnis);
  } catch (err) {
    if (err.name !== "AbortError") fehler(String(err.message || err));
  } finally {
    wirkungLaeuft = null;
    btn.textContent = "Wirkung berechnen";
    fortschritt.hidden = true;
    wirkungAktualisiert();
  }
}

// --- Karte ----------------------------------------------------------------------
map.on("load", () => {
  const leer = { type: "FeatureCollection", features: [] };
  map.addSource("wirkung", { type: "geojson", data: leer });
  // zuunterst: das uebrige OSM-Netz; befahrene Ways liegen farbig darueber
  map.addSource("wirkung-netz", { type: "geojson", data: leer });
  map.addLayer({
    id: "wirkung-netz-linien",
    type: "line",
    source: "wirkung-netz",
    layout: { visibility: "none", "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": WIRKUNG_FARBE_NETZ,
      "line-width": ["interpolate", ["linear"], ["zoom"], 11, 1.5, 14, 3],
    },
  });
  map.on("moveend", () => {
    clearTimeout(wirkungNetzTimer);
    wirkungNetzTimer = setTimeout(ladeWirkungNetz, 300);
  });
  // Unterlegung: das Vorrangnetz (Quelle "kandidaten" aus vorrangnetz.js)
  map.addLayer({
    id: "wirkung-halo",
    type: "line",
    source: "kandidaten",
    filter: ["==", ["get", "vorrang"], true],
    layout: { visibility: "none", "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": FARBEN.vorrang,
      "line-width": ["interpolate", ["linear"], ["zoom"], 9, 5, 13, 9, 16, 14],
      "line-opacity": 0.3,
    },
  });
  map.addLayer({
    id: "wirkung-linien",
    type: "line",
    source: "wirkung",
    layout: { visibility: "none", "line-cap": "round", "line-join": "round", "line-sort-key": ["abs", ["get", "klasse"]] },
    paint: { "line-color": wirkungFarbAusdruck(), "line-width": wirkungBreiteAusdruck(), "line-opacity": 0.95 },
  });
  map.addLayer({
    id: "wirkung-treffer",
    type: "line",
    source: "wirkung",
    layout: { visibility: "none" },
    paint: { "line-width": 14, "line-opacity": 0.01, "line-color": "#000" },
  });

  const popup = new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "260px" });
  map.on("click", "wirkung-treffer", (e) => {
    // an der Klickstelle koennen mehrere Ways liegen: die mit der groessten Aenderung zuerst, hoechstens drei
    const gesehen = new Set();
    const treffer = e.features
      .filter((f) => !gesehen.has(f.properties.osm_id) && gesehen.add(f.properties.osm_id))
      .sort((a, b) => Math.abs(b.properties.diff) - Math.abs(a.properties.diff))
      .slice(0, 3);
    const block = (p) =>
      `<strong>${[p.name, p.ref].filter(Boolean).join(" / ") || "ohne Namen"}</strong>` +
      `<br>Nullfall: ${p.n0} · mit Vorrangrouten: ${p.n1} Relationen` +
      `<br>Differenz: <strong>${p.diff > 0 ? "+" : p.diff < 0 ? "−" : ""}${Math.abs(p.diff)}</strong>` +
      `<br><small>${p.vorrang === true || p.vorrang === "true" ? "Teil der Vorrangrouten · " : ""}OSM-Way ${p.osm_id}</small>`;
    popup.setLngLat(e.lngLat).setHTML(treffer.map((f) => block(f.properties)).join("<hr style='margin:6px 0;border:0;border-top:1px solid #ddd'>")).addTo(map);
  });
  map.on("mouseenter", "wirkung-treffer", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "wirkung-treffer", () => (map.getCanvas().style.cursor = ""));

  waehleTab(document.getElementById("schritt-wirkung").open ? "wirkung" : "vorrang");
});

// --- Bedienelemente -------------------------------------------------------------
// Schritt "Wirkung" offen = Wirkungskarte, sonst Vorrangnetz-Karte
document.querySelectorAll(".schritt").forEach((d) =>
  d.addEventListener("toggle", () => {
    const name = document.getElementById("schritt-wirkung").open ? "wirkung" : "vorrang";
    if (name !== aktiverTab && map.getLayer("wirkung-linien")) waehleTab(name);
  }));
document.querySelectorAll("[data-weiter]").forEach((b) =>
  b.addEventListener("click", () => (document.getElementById(b.dataset.weiter).open = true)));
document.getElementById("einfluss").addEventListener("input", () => {
  zeigeEinfluss();
  wirkungAktualisiert();
});
document.getElementById("einfluss-standard").onclick = () => {
  document.getElementById("einfluss").value = EINFLUSS_STANDARD;
  zeigeEinfluss();
  wirkungAktualisiert();
};
document.getElementById("wirkung-btn").onclick = berechneWirkung;
document.getElementById("einfluss-standard-wert").textContent = zahlDe(EINFLUSS_STANDARD, 2);
document.getElementById("einfluss").value = EINFLUSS_STANDARD;
zeigeEinfluss();
wirkungAktualisiert();

// "Verflechtungen anzeigen und anpassen": Luftlinien aller Verbindungen vor der
// Umlegung. Ein Klick auf eine Linie stuft die Verbindung hoch oder herab oder
// loescht sie; die Aenderungen gehen in Vorschau, Aufwand und Berechnung ein.
// state.verflechtungsanpassungen: {Schluessel aus dem Backend: VFS}, "" = geloescht.

const VERFLECHTUNG_GEAENDERT_LAYER_ID = "verflechtungsmatrix-geaendert";
const VERFLECHTUNG_HERVORHEBUNG_LAYER_ID = "verflechtungsmatrix-hervorhebung";
const VFS_REIHE = ["I", "II", "III", "IV"]; // I = hoechste Stufe

let verflechtungsmatrixAktiv = false;
let verflechtungsDaten = { type: "FeatureCollection", features: [] };
let verflechtungsToken = 0;
let verflechtungsPopup = null;

function ensureVerflechtungsmatrixLayer() {
  if (map.getLayer(VERFLECHTUNGSMATRIX_LAYER_ID)) return;
  map.addSource(VERFLECHTUNGSMATRIX_SOURCE_ID, { type: "geojson", data: verflechtungsDaten });
  const linie = { type: "line", source: VERFLECHTUNGSMATRIX_SOURCE_ID };
  const layout = { visibility: "none", "line-join": "round", "line-cap": "round" };
  addLayerOrdered({
    ...linie, id: VERFLECHTUNG_GEAENDERT_LAYER_ID, layout,
    filter: ["!=", ["get", "vfs"], ["get", "vfs_regel"]],
    paint: { "line-color": "#ffd400", "line-width": 5, "line-opacity": 0.8 },
  });
  addLayerOrdered({
    ...linie, id: VERFLECHTUNGSMATRIX_LAYER_ID, layout,
    paint: {
      "line-color": [
        "case", ["==", ["get", "vfs"], ""], "#8a8a8a",
        ["match", ["get", "verkehrsart"],
          "quell_ziel", VERKEHRSART_FARBEN.quell_ziel,
          "binnen", VERKEHRSART_FARBEN.binnen,
          "durchgang", VERKEHRSART_FARBEN.durchgang,
          "#999999"],
      ],
      "line-width": 1.5,
      "line-opacity": ["case", ["==", ["get", "vfs"], ""], 0.55, 1],
      "line-dasharray": [2, 2],
    },
  });
  addLayerOrdered({
    ...linie, id: VERFLECHTUNG_HERVORHEBUNG_LAYER_ID, layout,
    filter: ["==", ["get", "schluessel"], ""],
    paint: { "line-color": "#111111", "line-width": 3 },
  });
}

function zeigeVerflechtungsLayer(sichtbar) {
  [VERFLECHTUNG_GEAENDERT_LAYER_ID, VERFLECHTUNGSMATRIX_LAYER_ID, VERFLECHTUNG_HERVORHEBUNG_LAYER_ID]
    .forEach((id) => map.setLayoutProperty(id, "visibility", sichtbar ? "visible" : "none"));
  if (!sichtbar) verflechtungsPopup?.remove();
}

function hebeVerflechtungHervor(schluessel) {
  map.setFilter(VERFLECHTUNG_HERVORHEBUNG_LAYER_ID, ["==", ["get", "schluessel"], schluessel || ""]);
}

// Nur Anpassungen, deren beide Endpunkte noch erfasst sind.
function anzahlAnpassungen(anpassungen) {
  const punkte = new Set([...state.zentralitaeten, ...state.anbindungspunkte]
    .map((p) => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`));
  const aktive = Object.entries(anpassungen || {})
    .filter(([schluessel]) => schluessel.split("|").slice(1).every((ende) => punkte.has(ende)));
  const gestrichen = aktive.filter(([, vfs]) => !vfs).length;
  return { geaendert: aktive.length - gestrichen, gestrichen, gesamt: aktive.length };
}

function anpassungsText() {
  const { geaendert, gestrichen } = anzahlAnpassungen(state.verflechtungsanpassungen);
  return [geaendert && `${geaendert} umgestuft`, gestrichen && `${gestrichen} gelöscht`].filter(Boolean).join(", ");
}

function zeigeAnpassungsStatus() {
  const hint = document.getElementById("verflechtungsmatrix-hint");
  const text = anpassungsText();
  if (verflechtungsmatrixAktiv) {
    const anzahl = verflechtungsDaten.features.filter((f) => f.properties.vfs).length;
    hint.textContent = `${anzahl} Relation(en)${text ? `, ${text}` : ""}. Linie anklicken, um sie anzupassen.`;
  } else {
    hint.textContent = text ? `Angepasste Verbindungen: ${text}.` : "";
  }
  document.getElementById("anpassungen-reset-btn").hidden = !anzahlAnpassungen(state.verflechtungsanpassungen).gesamt;
}

function updateVerflechtungsmatrix() {
  const hint = document.getElementById("verflechtungsmatrix-hint");
  const btn = document.getElementById("verflechtungsmatrix-btn");
  ensureVerflechtungsmatrixLayer();
  const token = ++verflechtungsToken;

  if (!verflechtungsmatrixAktiv) {
    zeigeVerflechtungsLayer(false);
    btn.textContent = "Verflechtungen anzeigen und anpassen";
    zeigeAnpassungsStatus();
    return;
  }
  btn.textContent = "Verflechtungen ausblenden";

  if (state.zentralitaeten.length === 0) {
    zeigeVerflechtungsLayer(false);
    hint.textContent = "Mindestens eine Innergemeindliche Zentralität erforderlich.";
    return;
  }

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
      verflechtungsanpassungen: state.verflechtungsanpassungen,
    }),
  })
    .then((r) => r.json().then((data) => ({ ok: r.ok, data })))
    .then(({ ok, data }) => {
      if (!ok) throw new Error(data.detail || "Unbekannter Fehler.");
      if (token !== verflechtungsToken) return;
      verflechtungsDaten = data;
      map.getSource(VERFLECHTUNGSMATRIX_SOURCE_ID).setData(data);
      zeigeVerflechtungsLayer(true);
      zeigeAnpassungsStatus();
    })
    .catch((err) => {
      if (token !== verflechtungsToken) return;
      zeigeVerflechtungsLayer(false);
      hint.textContent = String(err.message || err);
    });
}

function setzeAnpassung(p, vfs) {
  if (vfs === p.vfs_regel) delete state.verflechtungsanpassungen[p.schluessel];
  else state.verflechtungsanpassungen[p.schluessel] = vfs;
  p.vfs = vfs;
  verflechtungsDaten.features
    .filter((f) => f.properties.schluessel === p.schluessel)
    .forEach((f) => { f.properties.vfs = vfs; });
  map.getSource(VERFLECHTUNGSMATRIX_SOURCE_ID).setData(verflechtungsDaten);
  zeigeAnpassungsStatus();
  aktualisiereAufwand();
}

function verflechtungsZeile(p) {
  const zeile = document.createElement("div");
  zeile.className = "verflechtung-zeile";
  const zeichne = () => {
    const stand = p.vfs ? `VFS ${p.vfs}` : "gelöscht";
    zeile.innerHTML = `<b>${escapeHtml(p.von_name)} – ${escapeHtml(p.bis_name)}</b>` +
      `<div>${VERKEHRSART_NAMEN[p.verkehrsart]} · ${stand}</div><div class="verflechtung-knoepfe"></div>`;
    const knoepfe = zeile.querySelector(".verflechtung-knoepfe");
    const knopf = (text, vfs, aus = false) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.disabled = aus;
      b.addEventListener("click", (ev) => {
        ev.stopPropagation();
        setzeAnpassung(p, vfs);
        zeichne();
      });
      knoepfe.appendChild(b);
    };
    if (!p.vfs) {
      knopf("Wiederherstellen", p.vfs_regel);
      return;
    }
    const i = VFS_REIHE.indexOf(p.vfs);
    knopf("▲ Hochstufen", VFS_REIHE[i - 1], i === 0);
    knopf("▼ Herabstufen", VFS_REIHE[i + 1], i === VFS_REIHE.length - 1);
    knopf("Löschen", "");
    if (p.vfs !== p.vfs_regel) knopf("Zurücksetzen", p.vfs_regel);
  };
  zeichne();
  zeile.addEventListener("mouseenter", () => hebeVerflechtungHervor(p.schluessel));
  zeile.addEventListener("mouseleave", () => hebeVerflechtungHervor(null));
  return zeile;
}

// Gibt false zurueck, wenn keine Verbindungslinie getroffen wurde.
function zeigeVerflechtungen(e) {
  if (!verflechtungsmatrixAktiv || !layerVisible(VERFLECHTUNGSMATRIX_LAYER_ID)) return false;
  const { x, y } = e.point;
  const treffer = map.queryRenderedFeatures([[x - 5, y - 5], [x + 5, y + 5]], { layers: [VERFLECHTUNGSMATRIX_LAYER_ID] });
  if (!treffer.length) return false;
  const schluessel = [...new Set(treffer.map((f) => f.properties.schluessel))];
  const verbindungen = schluessel.map((s) => verflechtungsDaten.features.find((f) => f.properties.schluessel === s))
    .filter(Boolean).map((f) => ({ ...f.properties }));

  const box = document.createElement("div");
  box.className = "verflechtung-popup";
  box.innerHTML = `<strong>${verbindungen.length === 1 ? "Verbindung" : `${verbindungen.length} Verbindungen an dieser Stelle`}</strong>`;
  const liste = document.createElement("div");
  liste.className = "verflechtung-liste";
  verbindungen.forEach((p) => liste.appendChild(verflechtungsZeile(p)));
  box.appendChild(liste);

  verflechtungsPopup?.remove();
  const popup = new maplibregl.Popup({ closeOnClick: true, maxWidth: "320px" })
    .setLngLat(e.lngLat)
    .setDOMContent(box)
    .addTo(map);
  popup.on("close", () => {
    hebeVerflechtungHervor(null);
    if (verflechtungsPopup === popup) verflechtungsPopup = null;
  });
  verflechtungsPopup = popup;
  if (verbindungen.length === 1) hebeVerflechtungHervor(verbindungen[0].schluessel);
  return true;
}

document.getElementById("verflechtungsmatrix-btn").addEventListener("click", () => {
  verflechtungsmatrixAktiv = !verflechtungsmatrixAktiv;
  updateVerflechtungsmatrix();
});

document.getElementById("anpassungen-reset-btn").addEventListener("click", () => {
  state.verflechtungsanpassungen = {};
  verflechtungsPopup?.remove();
  aktualisiereAufwand(); // laedt auch eine sichtbare Vorschau neu
  updateVerflechtungsmatrix();
});

map.on("mouseenter", VERFLECHTUNGSMATRIX_LAYER_ID, () => { map.getCanvas().style.cursor = "pointer"; });
map.on("mouseleave", VERFLECHTUNGSMATRIX_LAYER_ID, () => { map.getCanvas().style.cursor = ""; });

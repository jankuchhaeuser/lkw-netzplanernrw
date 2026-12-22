// Klick auf eine Strecke eines sichtbaren Ergebnisnetzes: welche Verbindungen
// laufen darueber? Ausgewertet werden die Routengeometrien im Browser, dafuer
// braucht es weder das Backend noch osm_network.csv.

const RELATION_SOURCE_ID = "relation-hervorhebung";
const RELATION_KLICK_PX = 7; // Fangbereich um die Linie
const RELATION_TOLERANZ_M = 2; // gemeinsame Strecken haben identische Stuetzpunkte
const VERKEHRSART_NAMEN = { quell_ziel: "Quell-/Zielverkehr", binnen: "Binnenverkehr", durchgang: "Durchgangsverkehr" };

let relationenPopup = null;

// Abstand (in Metern) eines Punkts zu einem Liniensegment, lokal eben gerechnet.
function abstandZumSegment(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const laenge2 = dx * dx + dy * dy;
  const t = laenge2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / laenge2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

// Liefert je sichtbarem Netz die Verbindungen ueber die angeklickte Kante,
// oder null, wenn neben alle Linien geklickt wurde.
function verbindungenAnStelle(lngLat) {
  const kx = 111320 * Math.cos((lngLat.lat * Math.PI) / 180);
  const inMetern = (c) => [(c[0] - lngLat.lng) * kx, (c[1] - lngLat.lat) * 110540];
  const netze = state.ergebnisse.filter((e) => e.visible).map((netz) => ({
    netz,
    routen: netz.geojson.features
      .filter((f) => f.geometry && f.geometry.type === "LineString")
      .map((f) => ({ f, punkte: f.geometry.coordinates.map(inMetern) })),
  }));

  let naechstes = null;
  netze.forEach(({ routen }) => routen.forEach(({ punkte }) => {
    for (let i = 1; i < punkte.length; i++) {
      const abstand = abstandZumSegment([0, 0], punkte[i - 1], punkte[i]);
      if (!naechstes || abstand < naechstes.abstand) naechstes = { abstand, a: punkte[i - 1], b: punkte[i] };
    }
  }));
  const meterJePixel = (40075016 * Math.cos((lngLat.lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
  if (!naechstes || naechstes.abstand > RELATION_KLICK_PX * meterJePixel) return null;

  // Mitte des Segments statt Klickpunkt: liegt nie auf einer Kreuzung, sodass
  // querende Routen nicht mitgezaehlt werden.
  const mitte = [(naechstes.a[0] + naechstes.b[0]) / 2, (naechstes.a[1] + naechstes.b[1]) / 2];
  return netze
    .map(({ netz, routen }) => ({
      netz,
      verbindungen: routen
        .filter(({ punkte }) => punkte.some((q, i) => i > 0 && abstandZumSegment(mitte, punkte[i - 1], q) <= RELATION_TOLERANZ_M))
        .map(({ f }) => f),
    }))
    .filter((g) => g.verbindungen.length > 0);
}

function hebeVerbindungHervor(feature) {
  const daten = { type: "FeatureCollection", features: feature ? [feature] : [] };
  if (!map.getSource(RELATION_SOURCE_ID)) {
    if (!feature) return;
    map.addSource(RELATION_SOURCE_ID, { type: "geojson", data: daten });
    const linie = (id, farbe, breite) => map.addLayer({
      id, type: "line", source: RELATION_SOURCE_ID,
      layout: { "line-join": "round", "line-cap": "round" },
      paint: { "line-color": farbe, "line-width": breite },
    });
    linie("relation-hervorhebung-rand", "#ffffff", 9);
    linie("relation-hervorhebung-linie", "#111111", 5);
    return;
  }
  map.getSource(RELATION_SOURCE_ID).setData(daten);
}

function schliesseRelationen() {
  if (relationenPopup) relationenPopup.remove();
}

function relationName(p, seite) {
  return p[`${seite}_name`] || String(p[`${seite}_id`] ?? "?");
}

// Gibt false zurueck, wenn keine Strecke getroffen wurde.
function zeigeRelationen(lngLat) {
  const gruppen = verbindungenAnStelle(lngLat);
  if (!gruppen) return false;
  schliesseRelationen();

  const alle = gruppen.flatMap((g) => g.verbindungen);
  const jeArt = Object.entries(VERKEHRSART_NAMEN)
    .map(([art, name]) => [name, alle.filter((f) => f.properties.verkehrsart === art).length])
    .filter(([, anzahl]) => anzahl > 0)
    .map(([name, anzahl]) => `${anzahl} × ${name}`);

  const box = document.createElement("div");
  box.className = "relationen-popup";
  box.innerHTML = `<strong>${alle.length} Verbindung${alle.length === 1 ? "" : "en"} über diese Strecke</strong>` +
    `<div class="hint">${jeArt.join(" · ")}<br>Zum Anzeigen der Route eine Verbindung anklicken.</div>`;
  const liste = document.createElement("div");
  liste.className = "relationen-liste";
  gruppen.forEach(({ netz, verbindungen }) => {
    const kopf = document.createElement("div");
    kopf.className = "relationen-netz";
    kopf.innerHTML = `<span class="legende-swatch" style="background:${netz.farbe}"></span>${escapeHtml(netz.label)} (${verbindungen.length})`;
    liste.appendChild(kopf);
    // hoechste VFS zuerst: sie bestimmt die Stufe der Strecke
    const rang = { I: 1, II: 2, III: 3, IV: 4 };
    [...verbindungen].sort((a, b) => rang[a.properties.vfs] - rang[b.properties.vfs]).forEach((f) => {
      const p = f.properties;
      const eintrag = document.createElement("button");
      eintrag.type = "button";
      const angaben = [VERKEHRSART_NAMEN[p.verkehrsart] || p.verkehrsart, `VFS ${p.vfs}`];
      if (p.saq_ll_geschw) angaben.push(`SAQ ${p.saq_ll_geschw}`);
      eintrag.innerHTML = `${escapeHtml(relationName(p, "von"))} – ${escapeHtml(relationName(p, "bis"))}` +
        `<small>${escapeHtml(angaben.join(" · "))}</small>`;
      eintrag.addEventListener("click", () => {
        liste.querySelectorAll("button").forEach((b) => b.classList.toggle("aktiv", b === eintrag));
        hebeVerbindungHervor(f);
      });
      liste.appendChild(eintrag);
    });
  });
  box.appendChild(liste);

  const erfassen = document.createElement("button");
  erfassen.type = "button";
  erfassen.className = "relationen-erfassen";
  erfassen.textContent = "Stattdessen hier einen Punkt erfassen";
  erfassen.addEventListener("click", (ev) => {
    ev.stopPropagation();
    schliesseRelationen();
    oeffneErfassenPopup(lngLat);
  });
  box.appendChild(erfassen);

  const popup = new maplibregl.Popup({ closeOnClick: true, maxWidth: "320px" })
    .setLngLat(lngLat)
    .setDOMContent(box)
    .addTo(map);
  popup.on("close", () => {
    hebeVerbindungHervor(null);
    if (relationenPopup === popup) relationenPopup = null;
  });
  relationenPopup = popup;
  return true;
}

map.on("mouseenter", RESULT_LAYER_ID, () => { map.getCanvas().style.cursor = "pointer"; });
map.on("mouseleave", RESULT_LAYER_ID, () => { map.getCanvas().style.cursor = ""; });

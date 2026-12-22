// Verkehrszeichen fuer die Restriktions-Popups, gemeinsam fuer Hauptseite und
// Vorrangrouten: Piktogramm (selbst gezeichnet, vereinfacht), Nummer, Bedeutung.
// Quelle der Zeichen ist SEVAS (Feld typ = Zeichennummer nach StVO).

const VZ_BEDEUTUNG = {
  "244.1": () => "Fahrradstraße",
  250: () => "Verbot für Fahrzeuge aller Art",
  251: () => "Verbot für Kraftwagen",
  253: () => "Verbot für Kraftfahrzeuge über 3,5 t",
  260: () => "Verbot für Kraftfahrzeuge",
  261: () => "Verbot für kennzeichnungspflichtige Fahrzeuge mit gefährlichen Gütern",
  262: (w) => `Verbot für Fahrzeuge über ${w} t tatsächliche Masse`,
  263: (w) => `Verbot für Fahrzeuge über ${w} t tatsächliche Achslast`,
  264: (w) => `Verbot für Fahrzeuge über ${w} m Breite`,
  265: (w) => `Verbot für Fahrzeuge über ${w} m Höhe`,
  266: (w) => `Verbot für Fahrzeuge und Züge über ${w} m Länge`,
  269: () => "Verbot für Fahrzeuge mit wassergefährdender Ladung",
};

// Nur Zusatzzeichen mit gesicherter Bedeutung; andere erscheinen mit Nummer.
const VZ_ZUSATZ = {
  "1020-12": "Radfahrer und Anlieger frei",
  "1020-30": "Anlieger frei",
  "1026-32": "Linienverkehr frei",
  "1026-35": "Lieferverkehr frei",
  "1026-36": "Landwirtschaftlicher Verkehr frei",
  "1026-37": "Forstwirtschaftlicher Verkehr frei",
  "1026-38": "Land- und forstwirtschaftlicher Verkehr frei",
};

// Ohne Zeichen im SEVAS-Verzeichnis (Restriktion nur aus OpenStreetMap)
const VZ_OHNE_ZEICHEN = {
  verbot: "Durchfahrtsverbot",
  anlieger: "Anlieger frei",
  richtung: "Durchfahrtsverbot in eine Richtung",
  begrenzung: "Gewichts- oder Maßbeschränkung",
};

function vzEsc(s) {
  return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function vzSymbol(typ, wert) {
  const ring = '<circle cx="20" cy="20" r="17.5" fill="#fff" stroke="#c1121c" stroke-width="4.5"/>';
  const lkw = (dy = 0) => `<g transform="translate(0 ${dy})" fill="#111"><rect x="8.5" y="13" width="15" height="11"/>` +
    '<path d="M25 16h4l3 4.5V24h-7z"/><circle cx="13" cy="26" r="2.4"/><circle cx="28" cy="26" r="2.4"/></g>';
  const auto = (dy = 0) => `<g transform="translate(0 ${dy})" fill="#111"><path d="M9 25v-5l3-1 3-5h10l3 5 3 1v5z"/>` +
    '<circle cx="14" cy="25.5" r="2.4"/><circle cx="26" cy="25.5" r="2.4"/></g>';
  const zahl = (text, y = 24.5, groesse = 12) =>
    `<text x="20" y="${y}" text-anchor="middle" font-family="Arial,sans-serif" font-weight="700" font-size="${groesse}" fill="#111">${vzEsc(text)}</text>`;
  const w = wert || "";
  const inhalt = {
    250: "",
    251: auto(),
    253: lkw(),
    260: `<g stroke="#111" stroke-width="1.6" fill="none"><circle cx="14" cy="14" r="2.6"/><circle cx="26" cy="14" r="2.6"/><path d="M14 14l5-4h3l4 4"/></g>${auto(4)}`,
    261: `${lkw()}<rect x="11" y="18.5" width="10" height="4" fill="#f28c00"/>`,
    262: zahl(`${w} t`),
    263: `${zahl(`${w} t`, 21)}<g fill="#111"><rect x="11" y="27" width="18" height="1.6"/><circle cx="13" cy="27.8" r="2.6"/><circle cx="27" cy="27.8" r="2.6"/></g>`,
    264: `${zahl(`${w} m`, 23, 8.5)}<path d="M4.5 16.5l3.5 3.5-3.5 3.5zM35.5 16.5l-3.5 3.5 3.5 3.5z" fill="#111"/>`,
    265: `${zahl(`${w} m`, 24, 11)}<path d="M15 5.5h10l-5 6zM15 34.5h10l-5-6z" fill="#111"/>`,
    266: `${lkw(-5)}${zahl(`${w} m`, 33, 9)}`,
    269: `${lkw(-4)}<path d="M9 29q2.75-3 5.5 0t5.5 0 5.5 0 5.5 0" stroke="#111" stroke-width="1.8" fill="none"/>`,
  }[typ];
  if (typ === "244.1") {
    return '<svg viewBox="0 0 40 40" width="34" height="34" aria-hidden="true"><circle cx="20" cy="20" r="19" fill="#0a5bb0"/>' +
      '<g stroke="#fff" stroke-width="1.8" fill="none"><circle cx="12" cy="25" r="5.5"/><circle cx="28" cy="25" r="5.5"/>' +
      '<path d="M12 25l6-10h8l2 10M18 15l5 10H12M24 12h4"/></g></svg>';
  }
  if (inhalt === undefined) return "";
  return `<svg viewBox="0 0 40 40" width="34" height="34" aria-hidden="true">${ring}${inhalt}</svg>`;
}

// zeichen: [{typ, wert, zusatz: "1020-30,1026-35"}]
function vzPopupHtml(titel, zeichen) {
  const gesehen = new Set();
  // gleiche Reihenfolge auf beiden Seiten: nach Zeichennummer
  const sortiert = [...zeichen].sort((x, y) => Number(x.typ) - Number(y.typ) || parseFloat(x.wert) - parseFloat(y.wert) || 0);
  const zeilen = sortiert.map((z) => {
    const typ = String(z.typ ?? "");
    const wert = z.wert === null || z.wert === undefined || z.wert === "null" ? "" : String(z.wert);
    const zusatz = String(z.zusatz || "").split(",").filter(Boolean);
    const schluessel = [typ, wert, zusatz.join()].join("|");
    if (!typ || gesehen.has(schluessel)) return "";
    gesehen.add(schluessel);
    const bedeutung = VZ_BEDEUTUNG[typ] ? VZ_BEDEUTUNG[typ](vzEsc(wert)) : "";
    const tafeln = zusatz.map((nr) =>
      `<div class="vz-zusatz">${VZ_ZUSATZ[nr] ? `<span class="vz-tafel">${VZ_ZUSATZ[nr]}</span>` : ""}<small>Zusatzzeichen ${vzEsc(nr)}</small></div>`).join("");
    return `<div class="vz-zeile">${vzSymbol(typ, wert)}<div><b>Zeichen ${vzEsc(typ)}</b><br>${bedeutung}${tafeln}</div></div>`;
  }).join("");
  return `<div class="vz-popup">${titel ? `<strong>${vzEsc(titel)}</strong>` : ""}${zeilen}</div>`;
}

function vzOhneZeichenHtml(titel, codes) {
  const texte = String(codes || "").split(",").filter(Boolean).map((c) => VZ_OHNE_ZEICHEN[c] || vzEsc(c));
  return `<div class="vz-popup">${titel ? `<strong>${vzEsc(titel)}</strong>` : ""}` +
    `<div class="vz-zeile"><div>${texte.join("<br>")}<br><small>Kein Zeichen im SEVAS-Verzeichnis</small></div></div></div>`;
}

document.head.insertAdjacentHTML("beforeend", `<style>
  .vz-popup { font-size: 12px; max-width: 240px; }
  .vz-zeile { display: flex; gap: 8px; align-items: flex-start; margin-top: 6px; }
  .vz-zeile svg { flex: none; }
  .vz-zusatz { margin-top: 3px; }
  .vz-zusatz small { display: block; color: #666; }
  .vz-tafel { display: inline-block; border: 1.5px solid #111; border-radius: 3px; padding: 0 5px; background: #fff; }
</style>`);

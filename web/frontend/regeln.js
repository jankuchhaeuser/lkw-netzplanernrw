// Dialog "Verflechtungsregeln". Die Regeln selbst stehen in core/relations.py;
// der Standard kommt ueber /api/config. state.verflechtungsregeln ist null,
// solange der Standard gilt.

const REGEL_STUFEN = ["A", "B", "C", "D"];
const REGEL_KLASSEN = ["Bundesstrasse", "Landesstrasse", "Kreisstrasse", "Sonstige_HVS"];
const REGEL_VFS = ["I", "II", "III", "IV"];

// Je Tabelle: Zeilen, Spalten und wo der Wert einer Zelle in den Regeln steht.
const REGEL_TABELLEN = [
  { art: "quell_ziel", ecke: "Zentralität", zeilen: REGEL_STUFEN, spalten: REGEL_KLASSEN, symmetrisch: false },
  { art: "binnen", ecke: "Zentralität", zeilen: REGEL_STUFEN, spalten: REGEL_STUFEN, symmetrisch: true },
  { art: "durchgang", ecke: "Anbindungspunkt", zeilen: REGEL_KLASSEN, spalten: REGEL_KLASSEN, symmetrisch: true },
];

function regelName(wert) {
  return REGEL_KLASSEN.includes(wert) ? strassenklasseAnzeige(wert) : wert;
}

function regelWert(regeln, art, zeile, spalte) {
  if (art === "quell_ziel") return (regeln[art][zeile] || {})[spalte] || "";
  return regeln[art][`${zeile}/${spalte}`] || "";
}

function setzeRegelWert(regeln, art, zeile, spalte, wert) {
  if (art === "quell_ziel") {
    regeln[art][zeile] = regeln[art][zeile] || {};
    regeln[art][zeile][spalte] = wert;
  } else {
    regeln[art][`${zeile}/${spalte}`] = wert;
  }
}

function regelZellen(tabelle) {
  return tabelle.zeilen.flatMap((zeile, i) =>
    tabelle.spalten.filter((_, j) => !tabelle.symmetrisch || j >= i).map((spalte) => [zeile, spalte]));
}

function anzahlAbweichungen(regeln) {
  const standard = state.config.verflechtungsregeln_standard;
  if (!regeln || !standard) return 0;
  return REGEL_TABELLEN.reduce((summe, t) => summe + regelZellen(t).filter(
    ([z, s]) => regelWert(regeln, t.art, z, s) !== regelWert(standard, t.art, z, s)).length, 0);
}

function zeigeRegelStatus() {
  const anzahl = anzahlAbweichungen(state.verflechtungsregeln);
  const hint = document.getElementById("regeln-hint");
  if (!state.verflechtungsregeln) hint.textContent = "Standard nach Dissertation.";
  else hint.textContent = anzahl
    ? `Eigene Regeln: ${anzahl} Abweichung${anzahl === 1 ? "" : "en"} vom Standard.`
    : "Eigene Regeln.";
}

function markiereRegelFeld(feld) {
  const { art, zeile, spalte } = feld.dataset;
  const standard = regelWert(state.config.verflechtungsregeln_standard, art, zeile, spalte);
  feld.classList.toggle("geaendert", feld.value !== standard);
  feld.title = `Standard: ${standard || "keine Verbindung"}`;
}

function baueRegelTabellen(regeln) {
  REGEL_TABELLEN.forEach((t) => {
    const tabelle = document.getElementById(`regeln-tabelle-${t.art}`);
    const kopf = `<tr><th>${t.ecke}</th>${t.spalten.map((s) => `<th>${regelName(s)}</th>`).join("")}</tr>`;
    const zeilen = t.zeilen.map((zeile, i) => `<tr><th>${regelName(zeile)}</th>${t.spalten.map((spalte, j) => {
      if (t.symmetrisch && j < i) return "<td></td>";
      const optionen = ["", ...REGEL_VFS].map((v) => `<option value="${v}">${v || "–"}</option>`).join("");
      return `<td><select data-art="${t.art}" data-zeile="${zeile}" data-spalte="${spalte}" ` +
        `aria-label="${regelName(zeile)} mit ${regelName(spalte)}">${optionen}</select></td>`;
    }).join("")}</tr>`).join("");
    tabelle.innerHTML = kopf + zeilen;
    tabelle.querySelectorAll("select").forEach((feld) => {
      feld.value = regelWert(regeln, feld.dataset.art, feld.dataset.zeile, feld.dataset.spalte);
      markiereRegelFeld(feld);
      feld.onchange = () => markiereRegelFeld(feld);
    });
  });
}

// Nach jeder Aenderung: Anzeige, Aufwand und eine sichtbare Luftlinien-Vorschau.
function uebernehmeRegeln(regeln) {
  // Ohne geladenen Standard (z. B. beim Wiederherstellen) nichts verwerfen.
  const istStandard = state.config.verflechtungsregeln_standard && anzahlAbweichungen(regeln) === 0;
  state.verflechtungsregeln = istStandard ? null : regeln;
  zeigeRegelStatus();
  aktualisiereAufwand();
  if (verflechtungsmatrixAktiv) updateVerflechtungsmatrix();
}

const regelnDialog = document.getElementById("regeln-dialog");

document.getElementById("regeln-btn").addEventListener("click", () => {
  const standard = state.config.verflechtungsregeln_standard;
  if (!standard) {
    setStatus("Die Standardregeln konnten nicht geladen werden. Bitte die Seite neu laden.", "error");
    return;
  }
  baueRegelTabellen(state.verflechtungsregeln || standard);
  regelnDialog.showModal();
  regelnDialog.scrollTop = 0;
});

document.getElementById("regeln-standard-btn").addEventListener("click", () =>
  baueRegelTabellen(state.config.verflechtungsregeln_standard));

document.getElementById("regeln-abbrechen-btn").addEventListener("click", () => regelnDialog.close());

document.getElementById("regeln-ok-btn").addEventListener("click", () => {
  const regeln = { quell_ziel: {}, binnen: {}, durchgang: {} };
  regelnDialog.querySelectorAll("select").forEach((feld) => {
    if (feld.value) setzeRegelWert(regeln, feld.dataset.art, feld.dataset.zeile, feld.dataset.spalte, feld.value);
  });
  uebernehmeRegeln(regeln);
  regelnDialog.close();
});

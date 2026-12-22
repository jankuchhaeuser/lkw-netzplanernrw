// Projekt speichern, laden und zwischenspeichern. Nutzt die globalen Variablen
// aus app.js (state, addPoint, die Render-Funktionen ...).
//
// Zwischenspeicher: IndexedDB dieses Browsers (localStorage waere fuer die
// Ergebnisnetze zu klein). Statt jede Aenderungsstelle einzeln zu verdrahten,
// wird alle zwei Sekunden verglichen, ob sich etwas geaendert hat.
// Nicht enthalten: Segmentierung und Auswertungstabellen (aus den Ergebnisnetzen
// neu erzeugbar) sowie Handaenderungen im Fenster "Vorrangnetz".

const PROJEKT_FORMAT = "lkw-netzplaner-projekt";
const PROJEKT_VERSION = 1;
const PROJEKT_MELDUNG_KEY = "lkw_projekt_meldung";

function projektDaten() {
  const feld = (id) => document.getElementById(id);
  return {
    format: PROJEKT_FORMAT,
    version: PROJEKT_VERSION,
    zentralitaeten: state.zentralitaeten.map((p) => ({ name: p.name, hierarchiestufe: p.hierarchiestufe, lon: p.lon, lat: p.lat })),
    anbindungspunkte: state.anbindungspunkte.map((p) => ({ name: p.name, strassenklasse: p.strassenklasse, lon: p.lon, lat: p.lat })),
    netzanpassungRegeln: state.netzanpassungRegeln,
    verflechtungsregeln: state.verflechtungsregeln,
    verflechtungsanpassungen: state.verflechtungsanpassungen,
    einstellungen: {
      netzanpassungLabel: feld("netzanpassung-label").value,
      mode: document.querySelector('input[name="mode"]:checked').value,
      saq: feld("saq-select").value,
      quellZiel: feld("include-quell-ziel").checked,
      binnen: feld("include-binnen").checked,
      durchgang: feld("include-durchgang").checked,
    },
    ergebnisse: state.ergebnisse,
    auswertungAuswahl: [...auswertungAuswahl],
    zaehler: { ergebnis: ergebnisIdCounter, lauf: ergebnisLaufCounter },
  };
}

// Vergleichswert ohne Geometrien: ein Ergebnisnetz aendert sich nach dem Anlegen nicht.
function projektSignatur() {
  const daten = projektDaten();
  return JSON.stringify({ ...daten, ergebnisse: daten.ergebnisse.map(({ geojson, ...rest }) => rest) });
}

function hatInhalt(p) {
  return p.zentralitaeten.length + p.anbindungspunkte.length + p.netzanpassungRegeln.length + p.ergebnisse.length > 0 || Boolean(p.verflechtungsregeln) ||
    Object.keys(p.verflechtungsanpassungen || {}).length > 0;
}

function pruefeProjekt(p) {
  const listen = ["zentralitaeten", "anbindungspunkte", "netzanpassungRegeln", "ergebnisse", "auswertungAuswahl"];
  if (!p || p.format !== PROJEKT_FORMAT) throw new Error("Das ist keine Projektdatei des Lkw-Netzplaners.");
  if (p.version !== PROJEKT_VERSION) throw new Error(`Unbekannte Projektversion ${p.version}.`);
  if (!listen.every((name) => Array.isArray(p[name])) || !p.einstellungen || !p.zaehler) {
    throw new Error("Die Projektdatei ist unvollständig.");
  }
  return p;
}

function uebernehmeProjekt(p) {
  const feld = (id) => document.getElementById(id);
  p.zentralitaeten.forEach((q) => addPoint("zentralitaet", q.name, q.hierarchiestufe, q.lon, q.lat));
  p.anbindungspunkte.forEach((q) => addPoint("anbindungspunkt", q.name, q.strassenklasse, q.lon, q.lat));
  state.netzanpassungRegeln = p.netzanpassungRegeln;
  renderNetzanpassungList();
  state.verflechtungsanpassungen = { ...(p.verflechtungsanpassungen || {}) };
  uebernehmeRegeln(p.verflechtungsregeln || null); // fehlt in aelteren Projektdateien

  const e = p.einstellungen;
  feld("netzanpassung-label").value = e.netzanpassungLabel;
  feld("include-quell-ziel").checked = e.quellZiel;
  feld("include-binnen").checked = e.binnen;
  feld("include-durchgang").checked = e.durchgang;
  feld("saq-select").value = e.saq;
  const mode = document.querySelector(`input[name="mode"][value="${e.mode}"]`);
  mode.checked = true;
  mode.dispatchEvent(new Event("change"));

  state.ergebnisse = p.ergebnisse;
  vereinheitlicheNetzFarben(state.ergebnisse);
  p.auswertungAuswahl.forEach((id) => auswertungAuswahl.add(id));
  ergebnisIdCounter = p.zaehler.ergebnis;
  ergebnisLaufCounter = p.zaehler.lauf;
  renderErgebnisListe();
  renderAuswertungAuswahlListe();
  renderSegmentierungQuelleOptions();
  auswertungBoxRefreshers.forEach((fn) => fn());
  if (p.ergebnisse.length) updateErgebnisLayer();
  zoomeAufPunkte([...p.zentralitaeten, ...p.anbindungspunkte]);
}

// --- IndexedDB ---------------------------------------------------------------
function zwischenspeicher(modus, aktion) {
  return new Promise((erfuellt, abgelehnt) => {
    const oeffnen = indexedDB.open("lkw-netzplaner", 1);
    oeffnen.onupgradeneeded = () => oeffnen.result.createObjectStore("projekt");
    oeffnen.onerror = () => abgelehnt(oeffnen.error);
    oeffnen.onsuccess = () => {
      const db = oeffnen.result;
      const vorgang = db.transaction("projekt", modus);
      const anfrage = aktion(vorgang.objectStore("projekt"));
      vorgang.oncomplete = () => { db.close(); erfuellt(anfrage.result); };
      vorgang.onabort = vorgang.onerror = () => { db.close(); abgelehnt(vorgang.error); };
    };
  });
}

let gespeicherteSignatur = null; // null = noch nicht bereit, nichts ueberschreiben

async function speichereBeiAenderung() {
  if (gespeicherteSignatur === null) return;
  const signatur = projektSignatur();
  if (signatur === gespeicherteSignatur) return;
  gespeicherteSignatur = signatur;
  try {
    await zwischenspeicher("readwrite", (s) => s.put(projektDaten(), "aktuell"));
  } catch (err) {
    setStatus(`Zwischenspeichern nicht möglich (${err && err.message}). Bitte das Projekt als Datei speichern.`, "error");
  }
}

async function stelleWiederHer() {
  let meldung = sessionStorage.getItem(PROJEKT_MELDUNG_KEY);
  sessionStorage.removeItem(PROJEKT_MELDUNG_KEY);
  try {
    const stand = await zwischenspeicher("readonly", (s) => s.get("aktuell"));
    if (stand && hatInhalt(pruefeProjekt(stand))) {
      uebernehmeProjekt(stand);
      meldung = meldung || "Zwischengespeicherter Stand wiederhergestellt. Neu beginnen unter „Import & Export“.";
    }
    gespeicherteSignatur = projektSignatur();
    if (meldung) setStatus(meldung, "ok");
  } catch (err) {
    // Zwischenspeicher bleibt unangetastet (gespeicherteSignatur bleibt null)
    setStatus(`Der zwischengespeicherte Stand konnte nicht geladen werden: ${err && err.message}`, "error");
  }
}

map.once("load", stelleWiederHer);
setInterval(speichereBeiAenderung, 2000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") speichereBeiAenderung();
});

// --- Bedienelemente (Ansicht "Import & Export") ------------------------------
document.getElementById("projekt-speichern-btn").addEventListener("click", () => {
  const hint = document.getElementById("projekt-hint");
  const daten = projektDaten();
  if (!hatInhalt(daten)) {
    hint.textContent = "Es gibt noch nichts zu speichern.";
    return;
  }
  let name = document.getElementById("projekt-dateiname").value.trim().replace(/[\\/:*?"<>|]/g, "_");
  name = name || `lkw_projekt_${new Date().toISOString().slice(0, 10)}`;
  if (!name.toLowerCase().endsWith(".json")) name += ".json";
  const url = URL.createObjectURL(new Blob([JSON.stringify(daten)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
  hint.textContent = `Gespeichert als ${name}.`;
});

// Zwischenstand ersetzen und neu laden: so beginnt die Seite in beiden Faellen sauber.
async function ersetzeStandUndLadeNeu(projekt, meldung) {
  gespeicherteSignatur = null;
  await zwischenspeicher("readwrite", (s) => (projekt ? s.put(projekt, "aktuell") : s.delete("aktuell")));
  if (meldung) sessionStorage.setItem(PROJEKT_MELDUNG_KEY, meldung);
  location.reload();
}

document.getElementById("projekt-laden-input").addEventListener("change", async (ev) => {
  const hint = document.getElementById("projekt-hint");
  const datei = ev.target.files[0];
  if (!datei) return;
  try {
    const projekt = pruefeProjekt(JSON.parse(await datei.text()));
    await ersetzeStandUndLadeNeu(projekt, `Projekt „${datei.name}“ geladen.`);
  } catch (err) {
    hint.textContent = err instanceof SyntaxError ? "Die Datei ist kein gültiges JSON." : String(err.message || err);
    ev.target.value = "";
  }
});

// Zweiter Klick als Bestaetigung: der Zwischenstand ist danach weg.
let neuBestaetigung = null;
document.getElementById("projekt-neu-btn").addEventListener("click", async (ev) => {
  const btn = ev.currentTarget;
  if (!neuBestaetigung) {
    btn.textContent = "Wirklich alles verwerfen? Nochmal klicken";
    neuBestaetigung = setTimeout(() => {
      btn.textContent = "Neues Projekt";
      neuBestaetigung = null;
    }, 4000);
    return;
  }
  clearTimeout(neuBestaetigung);
  await ersetzeStandUndLadeNeu(null);
});

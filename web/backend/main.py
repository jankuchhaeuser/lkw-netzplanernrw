# -*- coding: utf-8 -*-
"""
FastAPI-Backend der Website-Variante des Lkw-NetzplanerNRW -- siehe
WEB_SPEC.md fuer Architektur/API-Referenz, WEB_ANLEITUNG.md fuer den
Nutzer-Workflow.

Ruft core/netzbildung_batch.py per Subprozess auf (dasselbe Skript wie das
QGIS-Plugin), mit denselben Requirements wie core/ installiert -- die
Subprozess-Aufrufe laufen daher im selben Interpreter (sys.executable), kein
separat konfigurierter externer Interpreter wie im Plugin noetig.

Start (Entwicklung):
    uvicorn main:app --reload
"""

import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import threading
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Literal, Optional

import numpy as np
import geopandas as gpd
import pandas as pd
import requests
import shapely
from shapely.geometry import box, mapping, Point, shape as shapely_shape

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from starlette.concurrency import iterate_in_threadpool
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, model_validator
from starlette.background import BackgroundTask

CORE_DIR = Path(__file__).resolve().parent.parent.parent / "core"
NETZBILDUNG_SCRIPT = CORE_DIR / "netzbildung_batch.py"
FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"

# relations.py ist bewusst frei von geopandas/pandas (siehe dortiger Docstring),
# genau damit es -- wie hier -- ohne Subprozess direkt importiert werden kann.
sys.path.insert(0, str(CORE_DIR))
from relations import (  # noqa: E402
    build_verflechtungsmatrix, pruefe_anpassungen, pruefe_regeln, standard_regeln, verbindungs_schluessel,
)

# Spaeter (zentrales Hosting) per Umgebungsvariable auf den echten Server
# zeigen; Default deckt sich mit dem Plugin-Default fuer den lokalen Fall.
GH_URL = os.environ.get("LKW_GH_URL", "http://localhost:8988")

# Manueller Postgres-Export (osm_id, geom_25832 als EWKB-Hex, ...), dieselbe
# Quelle, die die Auswertungsseite im Plugin als "Netzattribute-CSV" nutzt
# (siehe auswertung_dialog.py). Nur zum Anzeigen der OSM-Way-IDs im
# sichtbaren Kartenausschnitt -- zu gross (600k+ Zeilen), um komplett an den
# Browser geschickt zu werden. Default liegt im Repo-Root selbst (drei statt
# vier Verzeichnisse ueber main.py) -- bewusst so seit die Datei dorthin
# verschoben wurde, damit der Pfad nicht mehr von der Position dieses Repos
# relativ zu einem anderen Projekt abhaengt (siehe WEB_SPEC.md). In
# .gitignore ausgeschlossen, landet also nicht im Repo.
OSM_NETWORK_CSV = Path(os.environ.get(
    "LKW_OSM_NETWORK_CSV",
    str(Path(__file__).resolve().parent.parent.parent / "osm_network.csv"),
))
OSM_NETWORK_MAX_FEATURES = 5000
# Zusaetzlich zu osm_id/geom_25832/len_m: dieselben Umfeldnutzungs-Spalten,
# die auswertung_dialog.py im Plugin fuer die Netzsegmentierung nutzt.
OSM_NETWORK_ATTRIBUTE_COLUMNS = [
    "nutzart", "einwohner", "einwohner_laermpunkte", "angebaut_sensibel", "unfall_lkw", "luft_messstelle",
]

# Attributtabelle je OSM-Way (erzeugt von netz_bauen/way_attribute.py im Projekt
# hgv-routing-testing-ground): Strassenklasse, Restriktionen fuer den
# Bemessungs-Lkw, Anbaufreiheit, Geometrie. Grundlage der Vorrangnetz-Ableitung.
WAY_ATTRIBUTE_CSV = Path(os.environ.get(
    "LKW_WAY_ATTRIBUTE_CSV",
    str(Path(__file__).resolve().parent.parent.parent / "way_attribute.csv"),
))
# Hauptverkehrsstrassen: Autobahn bis Kreisstrasse (OSM motorway ... tertiary)
HVS_HIGHWAYS = {
    "motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link",
    "secondary", "secondary_link", "tertiary", "tertiary_link",
}

HIERARCHIESTUFEN = ["A", "B", "C", "D"]
STRASSENKLASSEN = ["Bundesstrasse", "Landesstrasse", "Kreisstrasse", "Sonstige_HVS"]
SAQ_OPTIONS = ["A", "B", "C", "D", "E", "F"]
NETZANPASSUNG_AKTIONEN = ["sperren", "geschwindigkeit_begrenzen", "prioritaet_aendern"]
NETZANPASSUNG_AKTIONEN_MIT_WERT = {"geschwindigkeit_begrenzen", "prioritaet_aendern"}

# Portiert aus plugin/lkw_netzplanung/auswertung_dialog.py (Netzsegmentierung,
# Kapitel 6.4.1 der Dissertation) -- dieselbe Berechnung, hier gegen das
# bereits im Speicher gehaltene osm_network-GeoDataFrame statt gegen eine vom
# Nutzer separat geladene CSV/GeoPackage.
VFS_WERTE = ["I", "II", "III", "IV"]
VERKEHRSART_WERTE = ["quell_ziel", "binnen", "durchgang"]
SAQ_GRADES = ["A", "B", "C", "D", "E", "F"]
ALKIS_NUTZARTEN = [
    ("Industrie- und Gewerbefläche", "industrie_gewerbeflaeche"),
    ("Fläche gemischter Nutzung", "flaeche_gemischte_nutzung"),
    ("Fläche besonderer funktionaler Prägung", "flaeche_besondere_praegung"),
    ("Friedhof", "friedhof"),
    ("Sport-, Freizeit- und Erholungsfläche", "sport_freizeit_erholung"),
    ("Wohnbaufläche", "wohnbauflaeche"),
]
# Fuer die Netzbezogene Auswertung ohne Friedhof (auf Nutzerwunsch) -- die
# Segmentierung (nutzart_<slug>-Flags im Kanten-Popup) nutzt weiterhin die
# vollstaendige ALKIS_NUTZARTEN-Liste oben, unveraendert.
ALKIS_NUTZARTEN_AUSWERTUNG = [t for t in ALKIS_NUTZARTEN if t[1] != "friedhof"]
_WAHR_WERTE = {"true", "t", "1", "yes", "ja"}

# Referenzlayer aus amtlichen WFS-Diensten (NRW), 1:1 uebernommen aus
# lkw_netzplanung_dialog.py::_on_toggle_sevas_layer/_on_toggle_alkis_layer --
# dort per QGIS-eigenem WFS-Provider geladen, hier per eigenem GetFeature-
# Request + GML-Parsing (siehe _wfs_getfeature unten), weil der Browser
# selbst mangels CORS-Freigabe der Dienste nicht direkt fragen kann.
SEVAS_WFS_URL = "https://sevas.nrw.de/osm/sevas"
SEVAS_TYPENAME = "ms:restriktionen_segmente"
SEVAS_MAX_FEATURES = 3000

ALKIS_WFS_URL = "https://www.wfs.nrw.de/geobasis/wfs_nw_alkis_vereinfacht"
ALKIS_TYPENAME = "ave:Nutzung"
ALKIS_MAX_FEATURES = 3000

# Bundesweiter WFS (BKG, nicht NRW-spezifisch wie die beiden obigen) --
# Verwaltungsgebiete 1:250.000, hier nur die Gemeinde-Ebene (vg250_gem).
# Lizenz "Datenlizenz Deutschland Namensnennung 2.0" (dl-de/by-2-0) verlangt
# verlinkte Namensnennung von BKG und Lizenz -- umgesetzt ueber die
# "attribution" der MapLibre-Source in app.js (erscheint automatisch in der
# Karten-Attribution), nicht hier serverseitig.
VG250_WFS_URL = "https://sgx.geodatenzentrum.de/wfs_vg250"
VG250_GEM_TYPENAME = "vg250:vg250_gem"
VG250_GEM_MAX_FEATURES = 2000


def _wfs_getfeature(url, typename, bbox, achsreihenfolge, max_features):
    """GetFeature-Request (WFS 2.0.0, KVP) gegen einen der beiden NRW-Dienste,
    Ergebnis als GML geparst. Beide Dienste verlangen fuer EPSG:4326 im BBOX-
    Parameter zwingend lat,lon-Reihenfolge (ISO-19128-Achsreihenfolge fuer
    dieses CRS) -- empirisch ermittelt, nicht aus einer Doku: lon,lat wird
    kommentarlos mit `numberReturned=0` beantwortet statt mit einem Fehler.
    achsreihenfolge bleibt trotzdem ein Parameter statt hartkodiert, falls ein
    kuenftig hinzugefuegter dritter WFS-Dienst sich anders verhaelt."""
    min_lon, min_lat, max_lon, max_lat = bbox
    bbox_teile = (
        (min_lon, min_lat, max_lon, max_lat) if achsreihenfolge == "lonlat"
        else (min_lat, min_lon, max_lat, max_lon)
    )
    params = {
        "SERVICE": "WFS", "VERSION": "2.0.0", "REQUEST": "GetFeature",
        "TYPENAMES": typename, "SRSNAME": "EPSG:4326",
        "BBOX": "{0},{1},{2},{3},EPSG:4326".format(*bbox_teile),
        "COUNT": str(max_features),
    }
    response = requests.get(url, params=params, timeout=30)
    response.raise_for_status()
    return gpd.read_file(io.BytesIO(response.content))


def _wfs_getfeature_geojson(url, typename, bbox, max_features):
    """Wie _wfs_getfeature(), aber fuer WFS-Dienste, die outputFormat=
    application/json direkt unterstuetzen (hier: der GeoServer-basierte
    VG250-Dienst) -- kein GML-Umweg noetig, und dieser Dienst akzeptiert im
    BBOX-Parameter die uebliche lon,lat-Reihenfolge (anders als die beiden
    NRW-Dienste oben, siehe _wfs_getfeature())."""
    min_lon, min_lat, max_lon, max_lat = bbox
    params = {
        "SERVICE": "WFS", "VERSION": "2.0.0", "REQUEST": "GetFeature",
        "TYPENAMES": typename, "SRSNAME": "EPSG:4326", "OUTPUTFORMAT": "application/json",
        "BBOX": "{0},{1},{2},{3},EPSG:4326".format(min_lon, min_lat, max_lon, max_lat),
        "COUNT": str(max_features),
    }
    response = requests.get(url, params=params, timeout=30)
    response.raise_for_status()
    return response.json()


def _ist_wahr(wert):
    return str(wert).strip().lower() in _WAHR_WERTE


def _umfeldnutzung_zahl(wert):
    if wert in (None, ""):
        return 0
    try:
        return int(round(float(wert)))
    except ValueError:
        return 1


def _dominante_vfs(werte):
    for vfs in VFS_WERTE:
        if werte["anzahl_vfs_{0}".format(vfs.lower())] > 0:
            return vfs
    return None


class Zentralitaet(BaseModel):
    name: str
    hierarchiestufe: Literal["A", "B", "C", "D"]
    lon: float
    lat: float


class Anbindungspunkt(BaseModel):
    name: str
    strassenklasse: Literal["Bundesstrasse", "Landesstrasse", "Kreisstrasse", "Sonstige_HVS"]
    lon: float
    lat: float


class NetzanpassungRegel(BaseModel):
    osm_ids: list[int] = Field(min_length=1)
    aktion: Literal["sperren", "geschwindigkeit_begrenzen", "prioritaet_aendern"]
    wert: Optional[float] = None

    @model_validator(mode="after")
    def _wert_bei_wertbasierten_aktionen_erforderlich(self):
        if self.aktion in NETZANPASSUNG_AKTIONEN_MIT_WERT and self.wert is None:
            raise ValueError("wert ist bei Aktion '{0}' erforderlich.".format(self.aktion))
        return self


class NetzbildungRequest(BaseModel):
    zentralitaeten: list[Zentralitaet]
    anbindungspunkte: list[Anbindungspunkt]
    mode: Literal["nullfall", "planfall"]
    vorgabe_saq: Optional[Literal["A", "B", "C", "D", "E", "F"]] = None
    include_quell_ziel: bool = True
    include_binnen: bool = True
    include_durchgang: bool = True
    netzanpassung_regeln: list[NetzanpassungRegel] = []
    netzanpassung_label: Optional[str] = None
    verflechtungsregeln: Optional[dict] = None  # None = Standard nach Dissertation
    verflechtungsanpassungen: Optional[dict] = None  # einzelne Verbindungen, "" = gestrichen


_osm_network_gdf = None  # lazy-geladenes GeoDataFrame, siehe lifespan()
_way_gdf = None  # alle befahrbaren Ways (EPSG:4326) mit Kriterienwerten und Raumindex, siehe lifespan()
_restriktionen_gdf = None  # Teilmenge: nur Ways mit Restriktion
VORRANG_RESTRIKTIONEN_MAX_FEATURES = 5000
VORRANG_OSM_NETZ_MAX_FEATURES = 8000
VORRANG_OSM_NETZ_HVS_MAX_FEATURES = 15000


def _load_way_gdf():
    df = pd.read_csv(WAY_ATTRIBUTE_CSV, dtype=str, keep_default_na=False)
    geoms = shapely.from_wkb(df["geom_25832"].map(bytes.fromhex).to_numpy())
    gdf = gpd.GeoDataFrame(
        {
            "osm_id": df["osm_id"].astype("int64").to_numpy(),
            "highway": df["highway"].to_numpy(),
            "name": df["name"].to_numpy(),
            "ref": df["ref"].to_numpy(),
            "len_m": df["len_m"].astype(float).to_numpy(),
            "restriktion": df["restriktion"].to_numpy(),
            "restriktionsfrei": (df["restriktionsfrei"] == "ja").to_numpy(),
            "unsensibel": (~df["angebaut_sensibel"].map(_ist_wahr)).to_numpy(),
            "anbaufrei": (df["anbaufrei"] == "ja").to_numpy(),
            "hvs": df["highway"].isin(HVS_HIGHWAYS).to_numpy(),
        },
        geometry=geoms, crs="EPSG:25832",
    ).to_crs(4326)
    gdf = gdf.set_index("osm_id", drop=False)
    gdf.sindex  # Raumindex beim Start aufbauen
    return gdf


def _way_feature(row, geometry, vfs=None):
    return {
        "type": "Feature",
        "properties": {
            "osm_id": int(row["osm_id"]),
            "vfs": vfs,
            "highway": row["highway"],
            "name": row["name"],
            "ref": row["ref"],
            "len_m": float(row["len_m"]),
            "restriktion": row["restriktion"],
            "restriktionsfrei": bool(row["restriktionsfrei"]),
            "unsensibel": bool(row["unsensibel"]),
            "anbaufrei": bool(row["anbaufrei"]),
            "hvs": bool(row["hvs"]),
        },
        "geometry": mapping(geometry),
    }
def _load_osm_network():
    columns = ["osm_id", "geom_25832", "len_m"] + OSM_NETWORK_ATTRIBUTE_COLUMNS
    # keep_default_na=False + dtype=str fuer die Attributspalten: leere Zellen
    # bleiben "" statt NaN, exakt wie csv.DictReader es im Plugin liefert --
    # _ist_wahr()/_umfeldnutzung_zahl() sind auf dieses Verhalten angewiesen.
    df = pd.read_csv(
        OSM_NETWORK_CSV, usecols=columns,
        dtype={c: str for c in OSM_NETWORK_ATTRIBUTE_COLUMNS},
        keep_default_na=False,
    )
    geoms = shapely.from_wkb(df["geom_25832"].map(bytes.fromhex).to_numpy())
    gdf = gpd.GeoDataFrame(
        df[["osm_id", "len_m"] + OSM_NETWORK_ATTRIBUTE_COLUMNS],
        geometry=geoms, crs="EPSG:25832",
    )
    gdf = gdf.to_crs(4326)
    gdf = gdf.set_index("osm_id", drop=False)
    gdf.sindex  # erzwingt den Aufbau des raeumlichen Index beim Start statt bei der ersten Anfrage
    return gdf


# Portiert aus auswertung_dialog.py::_aggregiere_spalte/_spalten_modus fuer
# die Netzbezogene Auswertung. Anders als im Plugin (freie CSV mit
# nutzergewaehlten Spalten) ist das Schema hier fix -- dieselben
# Umfeldnutzungs-Spalten wie bei der Netzsegmentierung, ohne Auswahl-UI.
NETZBEZOGEN_EXTRA_SPALTEN = ["einwohner", "einwohner_laermpunkte", "unfall_lkw", "luft_messstelle"]
NETZBEZOGEN_SPALTEN_LABELS = {
    "einwohner": "Einwohner",
    "einwohner_laermpunkte": "Einwohner (Lärmpunkte)",
    "unfall_lkw": "Lkw-Unfälle",
    "luft_messstelle": "Luftmessstellen",
}

_extra_spalten_modus = {}  # {spalte: "Summe"|"Anzahl"}, einmalig in lifespan() berechnet


def _spalten_modus_aus_gdf(gdf, spalte):
    """Portiert aus auswertung_dialog.py::_spalten_modus -- 'Summe', falls
    alle nicht-leeren Werte numerisch sind, sonst 'Anzahl'. Haengt nur von der
    Spalte selbst ab (nicht von einer Way-ID-Auswahl), daher einmalig ueber
    das komplette GeoDataFrame berechenbar statt je Anfrage neu."""
    nicht_leer = gdf[spalte][gdf[spalte] != ""]
    if len(nicht_leer) == 0:
        return "Summe"
    numerisch = pd.to_numeric(nicht_leer, errors="coerce")
    return "Anzahl" if numerisch.isna().any() else "Summe"


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _osm_network_gdf, _extra_spalten_modus, _way_gdf, _restriktionen_gdf
    if OSM_NETWORK_CSV.exists():
        _osm_network_gdf = _load_osm_network()
        _extra_spalten_modus = {s: _spalten_modus_aus_gdf(_osm_network_gdf, s) for s in NETZBEZOGEN_EXTRA_SPALTEN}
    if WAY_ATTRIBUTE_CSV.exists():
        _way_gdf = _load_way_gdf()
        _restriktionen_gdf = _way_gdf[_way_gdf["restriktion"] != ""]
    yield


app = FastAPI(title="Lkw-NetzplanerNRW Web", lifespan=lifespan)


@app.middleware("http")
async def _keine_asset_caches_waehrend_entwicklung(request, call_next):
    """Ohne dies liefern manche Browser (u. a. die Vorschau-Umgebung dieses
    Tools) index.html/app.js beharrlich aus dem Disk-Cache, auch nach einer
    einfachen Neuladen -- StaticFiles setzt von sich aus keine
    Cache-Control-Header. Fuer den lokalen Entwicklungsserver unproblematisch."""
    response = await call_next(request)
    if not request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


def _write_points_geojson(path, points, attribute_field):
    features = [
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [p.lon, p.lat]},
            "properties": {"id": idx, "name": p.name, attribute_field: getattr(p, attribute_field)},
        }
        for idx, p in enumerate(points, start=1)
    ]
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "features": features}, f)


@app.get("/api/config")
def config():
    return {
        "hierarchiestufen": HIERARCHIESTUFEN,
        "strassenklassen": STRASSENKLASSEN,
        "saq_options": SAQ_OPTIONS,
        "netzanpassung_aktionen": NETZANPASSUNG_AKTIONEN,
        "netzanpassung_aktionen_mit_wert": sorted(NETZANPASSUNG_AKTIONEN_MIT_WERT),
        "verflechtungsregeln_standard": standard_regeln(),
    }


@app.get("/api/osm_netz")
def osm_netz(min_lon: float, min_lat: float, max_lon: float, max_lat: float):
    if _osm_network_gdf is None:
        raise HTTPException(503, "OSM-Netz nicht verfügbar (Datei {0} nicht gefunden).".format(OSM_NETWORK_CSV))

    idx = list(_osm_network_gdf.sindex.intersection((min_lon, min_lat, max_lon, max_lat)))
    subset = _osm_network_gdf.iloc[idx]
    subset = subset[subset.geometry.intersects(box(min_lon, min_lat, max_lon, max_lat))]

    truncated = len(subset) > OSM_NETWORK_MAX_FEATURES
    if truncated:
        subset = subset.iloc[:OSM_NETWORK_MAX_FEATURES]

    geojson = json.loads(subset.to_json())
    # angebaut_sensibel kommt aus der CSV als beliebige Roh-String-Schreibweise
    # (siehe _WAHR_WERTE) -- fuers Frontend (Sensibel/Unsensibel-Filter der
    # OSM-Netz-Legende) einmalig hier zu einem echten JSON-Boolean normalisiert,
    # statt _ist_wahr()-Logik in JS zu duplizieren.
    for feature in geojson.get("features", []):
        props = feature.get("properties") or {}
        if "angebaut_sensibel" in props:
            props["angebaut_sensibel"] = _ist_wahr(props["angebaut_sensibel"])
    geojson["truncated"] = truncated
    return JSONResponse(geojson)


@app.get("/api/sevas_wfs")
def sevas_wfs(min_lon: float, min_lat: float, max_lon: float, max_lat: float):
    try:
        gdf = _wfs_getfeature(
            SEVAS_WFS_URL, SEVAS_TYPENAME, (min_lon, min_lat, max_lon, max_lat),
            achsreihenfolge="latlon", max_features=SEVAS_MAX_FEATURES,
        )
    except requests.RequestException:
        raise HTTPException(502, "SEVAS-WFS (sevas.nrw.de) nicht erreichbar.")

    if gdf.empty:
        return JSONResponse({"type": "FeatureCollection", "features": [], "truncated": False})

    truncated = len(gdf) >= SEVAS_MAX_FEATURES
    # Nur die im Popup gebrauchten Felder. Die gesetzten vz_*-Flags
    # (Zusatzzeichen) werden zu einer Liste "1020-30,1026-35" zusammengefasst;
    # Verwaltungsfelder (gemeinde/kreis/regbezirk) entfallen.
    flags = [c for c in gdf.columns if c.startswith("vz_")]
    gdf["zusatz"] = [
        ",".join(f[3:].replace("_", "-") for f in flags if str(werte[f]).lower() == "true")
        for _, werte in gdf[flags].iterrows()
    ]
    spalten = [c for c in ("typ", "wert", "name", "osm_id", "zusatz", "geometry") if c in gdf.columns]
    geojson = json.loads(gdf[spalten].to_json())
    geojson["truncated"] = truncated
    return JSONResponse(geojson)


@app.get("/api/alkis_wfs")
def alkis_wfs(min_lon: float, min_lat: float, max_lon: float, max_lat: float):
    try:
        gdf = _wfs_getfeature(
            ALKIS_WFS_URL, ALKIS_TYPENAME, (min_lon, min_lat, max_lon, max_lat),
            achsreihenfolge="latlon", max_features=ALKIS_MAX_FEATURES,
        )
    except requests.RequestException:
        raise HTTPException(502, "ALKIS-Vereinfacht-WFS (wfs.nrw.de) nicht erreichbar.")

    truncated = len(gdf) >= ALKIS_MAX_FEATURES
    # 1. Gliederungsebene wie im Plugin (setSubsetString() dort): nur die 6
    # Nutzungsarten, die auch im OSM-Netzgraphen als sensibel gelten.
    if not gdf.empty and "nutzart" in gdf.columns:
        alkis_namen = {name for name, _ in ALKIS_NUTZARTEN}
        gdf = gdf[gdf["nutzart"].isin(alkis_namen)]

    if gdf.empty:
        return JSONResponse({"type": "FeatureCollection", "features": [], "truncated": truncated})

    spalten = [c for c in ("nutzart", "bez", "geometry") if c in gdf.columns]
    geojson = json.loads(gdf[spalten].to_json())
    geojson["truncated"] = truncated
    return JSONResponse(geojson)


@app.get("/api/vg250_gem_wfs")
def vg250_gem_wfs(min_lon: float, min_lat: float, max_lon: float, max_lat: float):
    try:
        geojson = _wfs_getfeature_geojson(
            VG250_WFS_URL, VG250_GEM_TYPENAME, (min_lon, min_lat, max_lon, max_lat),
            max_features=VG250_GEM_MAX_FEATURES,
        )
    except requests.RequestException:
        raise HTTPException(502, "VG250-WFS (BKG) nicht erreichbar.")

    truncated = len(geojson.get("features", [])) >= VG250_GEM_MAX_FEATURES
    for feature in geojson.get("features", []):
        props = feature.get("properties") or {}
        # Nur die im Frontend genutzten Felder durchreichen (gen =
        # Gemeindename, bez = Bezeichnung der Gemeindeebene, z.B. "Stadt")
        # statt der gut 20 statistischen Schluesselfelder des VG250-Schemas.
        feature["properties"] = {"gen": props.get("gen"), "bez": props.get("bez")}
    geojson["truncated"] = truncated
    return JSONResponse(geojson)


# Adresssuche ueber den oeffentlichen Nominatim-Dienst (OpenStreetMap
# Foundation). Serverseitig statt direkt vom Browser aus, weil Nominatims
# Nutzungsrichtlinie einen aussagekraeftigen User-Agent verlangt -- Browser
# ignorieren/ueberschreiben einen selbst gesetzten User-Agent-Header aus
# Sicherheitsgruenden, ein Client-seitiger fetch() kann die Vorgabe also gar
# nicht erfuellen. Bewusst KEIN email-Parameter mit der privaten Adresse des
# Nutzers (Nominatim akzeptiert das als Alternative zur Identifikation) --
# der beschreibende User-Agent mit Repo-Verweis erfuellt denselben Zweck,
# ohne eine private Adresse an einen Drittanbieter zu senden.
NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
NOMINATIM_USER_AGENT = "Lkw-NetzplanerNRW/1.0 (+https://git.uni-wuppertal.de/kuchhaeuser/lkwnetzplanernrw-webapp)"
NOMINATIM_MAX_RESULTS = 5
# Grober NRW-Ausschnitt (lon_min, lat_min, lon_max, lat_max) als Bias
# (bounded=0 -- schliesst Treffer ausserhalb nicht aus, bevorzugt sie nur).
NOMINATIM_VIEWBOX_NRW = (5.6, 50.3, 9.5, 52.6)
# Nominatims Nutzungsrichtlinie verlangt max. 1 Anfrage/Sekunde -- das
# 300ms-Debounce im Frontend allein garantiert das nicht (schnelles Tippen,
# mehrere Tabs gegen dieselbe Backend-Instanz), daher zusaetzlich hier ueber
# einen modul-globalen Zeitstempel gedrosselt.
NOMINATIM_MIN_INTERVAL_S = 1.0
_nominatim_last_request_ts = 0.0


def _nominatim_throttle():
    """Blockiert, bis seit der letzten Nominatim-Anfrage mindestens
    NOMINATIM_MIN_INTERVAL_S vergangen ist. Unbedenklich blockierend, da
    FastAPI sync def-Routen ohnehin in einem Threadpool ausfuehrt --
    time.sleep() haelt hier nur den anfragenden Thread an, nicht den
    Event-Loop."""
    global _nominatim_last_request_ts
    elapsed = time.monotonic() - _nominatim_last_request_ts
    wartezeit = NOMINATIM_MIN_INTERVAL_S - elapsed
    if wartezeit > 0:
        time.sleep(wartezeit)
    _nominatim_last_request_ts = time.monotonic()


@app.get("/api/geocode")
def geocode(q: str):
    q = q.strip()
    if not q:
        return JSONResponse([])

    _nominatim_throttle()

    params = {
        "q": q,
        "format": "jsonv2",
        "addressdetails": 0,
        "limit": NOMINATIM_MAX_RESULTS,
        "countrycodes": "de",
        "viewbox": ",".join(str(v) for v in NOMINATIM_VIEWBOX_NRW),
        "bounded": 0,
    }
    try:
        resp = requests.get(
            NOMINATIM_URL, params=params,
            headers={"User-Agent": NOMINATIM_USER_AGENT}, timeout=10,
        )
        resp.raise_for_status()
    except requests.RequestException:
        raise HTTPException(502, "Adresssuche (Nominatim) nicht erreichbar.")

    ergebnisse = [
        {
            "display_name": item.get("display_name"),
            "lat": item.get("lat"),
            "lon": item.get("lon"),
            "boundingbox": item.get("boundingbox"),
            "typ": item.get("type"),
            "klasse": item.get("class"),
        }
        for item in resp.json()
    ]
    return JSONResponse(ergebnisse)


class SegmentierungRequest(BaseModel):
    features: list[dict]  # rohe GeoJSON-Features aus den aktuell sichtbaren Ergebnisnetzen


def _netzzustand_von_properties(props):
    """Portiert aus auswertung_dialog.py::_netzzustand_und_grade -- hier nur
    fuer netz_ergebnis-Schema (vorgabe_saq_iterationsschritt), da die Website
    keinen Einzelverbindungs-Modus kennt."""
    merged = props.get("vorgabe_saq_iterationsschritt")
    if not merged:
        return None
    if merged == "nullfall":
        return "Nullfall"
    return "Planfall (Ziel SAQ {0})".format(merged.split("_", 1)[1].upper())


def _netzzustand_sortkey(label):
    """Portiert aus auswertung_dialog.py::_netzzustand_sortkey -- Nullfall
    immer zuerst, danach alphabetisch."""
    return (0, "") if label == "Nullfall" else (1, label)


def _spalte_von_properties(props):
    """Spalte der Auswertung: das Netz, falls die Website es benennt
    (auswertung_netz, je ausgewaehltem Ergebnisnetz), sonst der Netzzustand."""
    netzzustand = _netzzustand_von_properties(props)
    if netzzustand is None:
        return None
    return props.get("auswertung_netz") or netzzustand


def _spalten_reihenfolge(gruppen, features):
    """Benannte Netze bleiben in der Reihenfolge der Anfrage (= Ergebnisliste),
    reine Netzzustaende werden wie bisher sortiert."""
    if any((f.get("properties") or {}).get("auswertung_netz") for f in features):
        return list(gruppen)
    return sorted(gruppen, key=_netzzustand_sortkey)


@app.post("/api/segmentierung")
def segmentierung(req: SegmentierungRequest):
    if _osm_network_gdf is None:
        raise HTTPException(503, "OSM-Netz nicht verfügbar (Datei {0} nicht gefunden).".format(OSM_NETWORK_CSV))

    # Portiert aus auswertung_dialog.py::_netzzustand_kantendaten -- Vereinigung
    # der befahrenen Way-IDs je Netzzustand, gezaehlt nach VFS/Verkehrsart.
    kanten = {}
    for feature in req.features:
        props = feature.get("properties") or {}
        netzzustand = _netzzustand_von_properties(props)
        if netzzustand is None:
            continue
        way_ids = props.get("osm_way_ids") or []
        vfs = props.get("vfs")
        verkehrsart = props.get("verkehrsart")
        for way_id in way_ids:
            way_id = int(way_id)
            eintrag = kanten.setdefault(netzzustand, {}).setdefault(way_id, {
                "anzahl_verbindungen": 0,
                "anzahl_vfs_i": 0, "anzahl_vfs_ii": 0, "anzahl_vfs_iii": 0, "anzahl_vfs_iv": 0,
                "anzahl_quell_ziel": 0, "anzahl_binnen": 0, "anzahl_durchgang": 0,
            })
            eintrag["anzahl_verbindungen"] += 1
            if vfs in VFS_WERTE:
                eintrag["anzahl_vfs_{0}".format(vfs.lower())] += 1
            if verkehrsart in VERKEHRSART_WERTE:
                eintrag["anzahl_{0}".format(verkehrsart)] += 1

    # Portiert aus auswertung_dialog.py::_schreibe_segmentiertes_netz --
    # Geometrie + Umfeldnutzungs-Attribute kommen hier direkt aus dem bereits
    # geladenen osm_network-GeoDataFrame statt aus einer separat hochgeladenen CSV.
    features_out = []
    uebersprungen = 0
    for netzzustand, kanten_by_id in kanten.items():
        for way_id, werte in kanten_by_id.items():
            if way_id not in _osm_network_gdf.index:
                uebersprungen += 1
                continue
            row = _osm_network_gdf.loc[way_id]

            eigenschaften = {
                "netzzustand": netzzustand,
                "osm_id": way_id,
                "vfs": _dominante_vfs(werte),
                "anzahl_verbindungen": werte["anzahl_verbindungen"],
                "anzahl_vfs_i": werte["anzahl_vfs_i"],
                "anzahl_vfs_ii": werte["anzahl_vfs_ii"],
                "anzahl_vfs_iii": werte["anzahl_vfs_iii"],
                "anzahl_vfs_iv": werte["anzahl_vfs_iv"],
                "anzahl_quell_ziel": werte["anzahl_quell_ziel"],
                "anzahl_binnen": werte["anzahl_binnen"],
                "anzahl_durchgang": werte["anzahl_durchgang"],
                "angebaut_sensibel": "Ja" if _ist_wahr(row["angebaut_sensibel"]) else "Nein",
                "einwohner": _umfeldnutzung_zahl(row["einwohner"]),
                "einwohner_laermpunkte": _umfeldnutzung_zahl(row["einwohner_laermpunkte"]),
                "unfall_lkw": _umfeldnutzung_zahl(row["unfall_lkw"]),
                "luft_messstelle": _umfeldnutzung_zahl(row["luft_messstelle"]),
            }
            roh_nutzart = row["nutzart"] or ""
            for name, slug in ALKIS_NUTZARTEN:
                eigenschaften["nutzart_{0}".format(slug)] = 1 if name in roh_nutzart else 0

            features_out.append({
                "type": "Feature",
                "properties": eigenschaften,
                "geometry": mapping(row.geometry),
            })

    return JSONResponse({"type": "FeatureCollection", "features": features_out, "uebersprungen": uebersprungen})


# Dieselbe Spaltenreihenfolge wie netzbildung_batch.py::columns -- das
# Frontend haelt die Ergebnisnetze exakt in diesem Schema (roher
# --output_format geojson-Output des Skripts), hier nur wieder zu einer
# einzelnen GeoPackage-Datei zusammengefuehrt.
ERGEBNIS_GPKG_COLUMNS = [
    "id", "vfs", "verkehrsart", "von_id", "bis_id", "von_name", "bis_name",
    "distance_km", "vorgabe_saq_iterationsschritt", "netzanpassung", "ll_geschw", "umwegfk",
    "saq_ll_geschw", "saq_umwegfk", "osm_way_ids", "geometry",
]

_DATEINAME_VERBOTENE_ZEICHEN = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


def _sichere_dateiname(roh, standard):
    """Nutzerdefinierter Dateiname fuer GeoPackage-Exporte, oder `standard`
    bei leerer/ungueltiger Eingabe. Landet sowohl als echter Pfadbestandteil
    (Path(tmpdir) / dateiname) als auch im Content-Disposition-Header, daher:
    Verzeichnisanteile entfernt (os.path.basename, nach Normalisierung von
    Backslashes), verbotene/steuernde Zeichen ersetzt, abschliessende
    Punkte/Leerzeichen entfernt (unter Windows unzulaessig), und die Endung
    immer exakt einmal ".gpkg" (Gross-/Kleinschreibung vereinheitlicht,
    nicht verdoppelt)."""
    if roh is None or not roh.strip():
        return standard
    name = os.path.basename(roh.strip().replace("\\", "/"))
    name = _DATEINAME_VERBOTENE_ZEICHEN.sub("_", name)
    name = name.rstrip(" .")
    if not name or name in (".", ".."):
        return standard
    if name.lower().endswith(".gpkg"):
        name = name[: -len(".gpkg")] + ".gpkg"
    else:
        name += ".gpkg"
    return name


class ExportGpkgRequest(BaseModel):
    features: list[dict]  # rohe GeoJSON-Features aus den aktuell sichtbaren Ergebnisnetzen
    dateiname: Optional[str] = None


@app.post("/api/export/gpkg")
def export_gpkg(req: ExportGpkgRequest):
    """Fuehrt die aktuell angehakten Ergebnisnetze (eine Momentaufnahme, wie
    Segmentierung/Auswertung) zu einer einzelnen GeoPackage-Datei zusammen --
    dasselbe Spaltenschema wie der GPKG-Default-Output von
    netzbildung_batch.py, damit die Datei sich wie ein Plugin-Ergebnis
    weiterverarbeiten laesst (z. B. in QGIS oeffnen)."""
    if not req.features:
        raise HTTPException(400, "Keine Ergebnisnetze zum Exportieren.")

    rows = []
    for idx, feature in enumerate(req.features, start=1):
        props = feature.get("properties") or {}
        row = {col: props.get(col) for col in ERGEBNIS_GPKG_COLUMNS if col != "geometry"}
        # ueber alle kombinierten Laeufe neu vergeben (jeder Lauf startet fuer
        # sich bei 1) -- vermeidet doppelte ids beim Zusammenfuehren mehrerer
        # Ergebnisnetze in eine Datei.
        row["id"] = idx
        row["osm_way_ids"] = json.dumps(row.get("osm_way_ids") or [])
        row["geometry"] = shapely_shape(feature["geometry"])
        rows.append(row)

    gdf = gpd.GeoDataFrame(rows, geometry="geometry", crs="EPSG:4326")[ERGEBNIS_GPKG_COLUMNS]

    dateiname = _sichere_dateiname(req.dateiname, "lkw_ergebnisnetze.gpkg")
    tmpdir = tempfile.mkdtemp(prefix="lkw_export_")
    path = Path(tmpdir) / dateiname
    gdf.to_file(path, layer="ergebnisnetze", driver="GPKG")

    return FileResponse(
        path,
        media_type="application/geopackage+sqlite3",
        filename=dateiname,
        background=BackgroundTask(shutil.rmtree, tmpdir, ignore_errors=True),
    )


class PunkteExportRequest(BaseModel):
    zentralitaeten: list[Zentralitaet] = []
    anbindungspunkte: list[Anbindungspunkt] = []
    dateiname: Optional[str] = None


@app.post("/api/export/punkte")
def export_punkte(req: PunkteExportRequest):
    """Exportiert die aktuell erfassten Innergemeindlichen Zentralitaeten und
    Anbindungspunkte als GeoPackage mit den Layern "zentralitaeten"/
    "anbindungspunkte" -- exakt das Eingabeformat, das
    core/netzbildung_batch.py per --zentralitaeten/--anbindungspunkte
    erwartet (siehe CLAUDE.md-Beispielaufruf), damit die Datei sich auch
    ausserhalb der Web-App weiterverwenden laesst (CLI, QGIS-Plugin)."""
    if not req.zentralitaeten and not req.anbindungspunkte:
        raise HTTPException(400, "Keine Innergemeindlichen Zentralitäten oder Anbindungspunkte zum Exportieren.")

    tmpdir = tempfile.mkdtemp(prefix="lkw_punkte_export_")
    standard_dateiname = f"eingabedaten_{datetime.now():%d_%H-%M}.gpkg"
    dateiname = _sichere_dateiname(req.dateiname, standard_dateiname)
    path = Path(tmpdir) / dateiname

    if req.zentralitaeten:
        gdf = gpd.GeoDataFrame(
            [{"id": i, "name": p.name, "hierarchiestufe": p.hierarchiestufe} for i, p in enumerate(req.zentralitaeten, start=1)],
            geometry=[Point(p.lon, p.lat) for p in req.zentralitaeten],
            crs="EPSG:4326",
        )
        gdf.to_file(path, layer="zentralitaeten", driver="GPKG")

    if req.anbindungspunkte:
        gdf = gpd.GeoDataFrame(
            [{"id": i, "name": p.name, "strassenklasse": p.strassenklasse} for i, p in enumerate(req.anbindungspunkte, start=1)],
            geometry=[Point(p.lon, p.lat) for p in req.anbindungspunkte],
            crs="EPSG:4326",
        )
        gdf.to_file(path, layer="anbindungspunkte", driver="GPKG", mode="a" if req.zentralitaeten else "w")

    return FileResponse(
        path,
        media_type="application/geopackage+sqlite3",
        filename=dateiname,
        background=BackgroundTask(shutil.rmtree, tmpdir, ignore_errors=True),
    )


@app.post("/api/import/punkte")
async def import_punkte(datei: UploadFile = File(...)):
    """Liest eine hochgeladene GeoPackage-Datei mit den Layern
    "zentralitaeten"/"anbindungspunkte" (siehe export_punkte oben, dasselbe
    Format wie core/netzbildung_batch.py) und liefert die enthaltenen Punkte
    als JSON zurueck -- das Frontend erfasst sie darauf wie per Kartenklick."""
    with tempfile.TemporaryDirectory(prefix="lkw_punkte_import_") as tmpdir:
        pfad = Path(tmpdir) / "hochgeladen.gpkg"
        inhalt = await datei.read()
        with open(pfad, "wb") as f:
            f.write(inhalt)

        try:
            vorhandene_layer = set(gpd.list_layers(pfad)["name"])
        except Exception as e:
            raise HTTPException(400, "Datei konnte nicht als GeoPackage gelesen werden: {0}".format(e))

        zentralitaeten = []
        if "zentralitaeten" in vorhandene_layer:
            gdf = gpd.read_file(pfad, layer="zentralitaeten")
            if gdf.crs is None:
                raise HTTPException(400, "Layer 'zentralitaeten' hat kein CRS gesetzt.")
            gdf = gdf.to_crs(epsg=4326)
            for idx, row in gdf.iterrows():
                if row.geometry is None or row.geometry.is_empty:
                    continue
                hierarchiestufe = row.get("hierarchiestufe")
                if hierarchiestufe not in HIERARCHIESTUFEN:
                    raise HTTPException(
                        400,
                        "Layer 'zentralitaeten', Objekt {0}: ungültiger Wert '{1}' im Feld 'hierarchiestufe' (erlaubt: {2}).".format(
                            idx, hierarchiestufe, HIERARCHIESTUFEN
                        ),
                    )
                zentralitaeten.append({
                    "name": str(row.get("name") or ""),
                    "hierarchiestufe": hierarchiestufe,
                    "lon": row.geometry.x,
                    "lat": row.geometry.y,
                })

        anbindungspunkte = []
        if "anbindungspunkte" in vorhandene_layer:
            gdf = gpd.read_file(pfad, layer="anbindungspunkte")
            if gdf.crs is None:
                raise HTTPException(400, "Layer 'anbindungspunkte' hat kein CRS gesetzt.")
            gdf = gdf.to_crs(epsg=4326)
            for idx, row in gdf.iterrows():
                if row.geometry is None or row.geometry.is_empty:
                    continue
                strassenklasse = row.get("strassenklasse")
                if strassenklasse not in STRASSENKLASSEN:
                    raise HTTPException(
                        400,
                        "Layer 'anbindungspunkte', Objekt {0}: ungültiger Wert '{1}' im Feld 'strassenklasse' (erlaubt: {2}).".format(
                            idx, strassenklasse, STRASSENKLASSEN
                        ),
                    )
                anbindungspunkte.append({
                    "name": str(row.get("name") or ""),
                    "strassenklasse": strassenklasse,
                    "lon": row.geometry.x,
                    "lat": row.geometry.y,
                })

    if not zentralitaeten and not anbindungspunkte:
        raise HTTPException(400, "Kein Layer 'zentralitaeten' oder 'anbindungspunkte' mit gültigen Objekten in der Datei gefunden.")

    return {"zentralitaeten": zentralitaeten, "anbindungspunkte": anbindungspunkte}


@app.post("/api/auswertung/verbindungsbezogen")
def auswertung_verbindungsbezogen(req: SegmentierungRequest):
    """Portiert aus auswertung_dialog.py::_saq_verteilung -- Verteilung der
    SAQ-Stufen (saq_ll_geschw) je Netz bzw. Netzzustand. Braucht kein osm_network_gdf,
    daher (anders als Netzsegmentierung/Netzbezogen) kein 503-Guard."""
    counts = {}
    totals = {}
    for feature in req.features:
        props = feature.get("properties") or {}
        netzzustand = _spalte_von_properties(props)
        if netzzustand is None:
            continue
        counts.setdefault(netzzustand, {g: 0 for g in SAQ_GRADES})
        totals[netzzustand] = totals.get(netzzustand, 0) + 1
        grade = props.get("saq_ll_geschw")
        if grade in SAQ_GRADES:
            counts[netzzustand][grade] += 1

    netzzustaende = _spalten_reihenfolge(counts, req.features)

    # Absolut: reine Anzahl je SAQ-Stufe. Relativ: dieselben Zahlen als Anteil
    # (relative Haeufigkeit) an der Gesamtzahl des jeweiligen Netzzustands --
    # zwei getrennte, einzeln anzeigbare Tabellen statt Anzahl+Anteil
    # nebeneinander in einer Tabelle.
    headers = ["SAQ-Stufe"] + ["{0} – Anzahl".format(nz) for nz in netzzustaende]
    headers_relativ = ["SAQ-Stufe"] + ["{0} – Anteil %".format(nz) for nz in netzzustaende]

    rows = []
    rows_relativ = []
    for grade in SAQ_GRADES:
        row = [grade]
        row_relativ = [grade]
        for nz in netzzustaende:
            anzahl = counts[nz][grade]
            gesamt = totals[nz]
            anteil = round(100.0 * anzahl / gesamt, 1) if gesamt else 0.0
            row.append(str(anzahl))
            row_relativ.append("{0:.1f}".format(anteil))
        rows.append(row)
        rows_relativ.append(row_relativ)

    if netzzustaende:
        rows.append(["Gesamt (n)"] + [str(totals[nz]) for nz in netzzustaende])
        rows_relativ.append(["Gesamt (n)"] + ["{0:.1f}".format(100.0 if totals[nz] else 0.0) for nz in netzzustaende])

    # Fuers Diagramm zusaetzlich reine Zahlenreihen (die Tabellen-Header
    # kodieren den Netzzustand als Text-Suffix "<NZ> – Anzahl"/"<NZ> – Anteil
    # %", das waere im Frontend fragil zurueckzuparsen; hier stattdessen
    # direkt die vom Frontend-Balkendiagramm erwartete Form).
    diagramm = {
        "kategorien": SAQ_GRADES,
        "serien": [{"name": nz, "werte": [counts[nz][g] for g in SAQ_GRADES]} for nz in netzzustaende],
    }
    diagramm_relativ = {
        "kategorien": SAQ_GRADES,
        "serien": [
            {
                "name": nz,
                "werte": [round(100.0 * counts[nz][g] / totals[nz], 1) if totals[nz] else 0.0 for g in SAQ_GRADES],
            }
            for nz in netzzustaende
        ],
    }

    return {
        "headers": headers, "rows": rows, "headers_relativ": headers_relativ, "rows_relativ": rows_relativ,
        "diagramm": diagramm, "diagramm_relativ": diagramm_relativ,
    }


@app.post("/api/auswertung/netzbezogen")
def auswertung_netzbezogen(req: SegmentierungRequest):
    """Portiert aus auswertung_dialog.py::_netzzustand_way_ids (Vereinigung
    befahrener Way-IDs je Netzzustand, mehrfach befahrene Kante zaehlt
    netzbezogen einmal), _laenge_kennzahlen (Laenge Gesamtnetz/sensibles Netz)
    und _aggregiere_spalte (Summe/Anzahl je Zusatzspalte)."""
    if _osm_network_gdf is None:
        raise HTTPException(503, "OSM-Netz nicht verfügbar (Datei {0} nicht gefunden).".format(OSM_NETWORK_CSV))

    way_ids_by_netzzustand = {}
    for feature in req.features:
        props = feature.get("properties") or {}
        netzzustand = _spalte_von_properties(props)
        if netzzustand is None:
            continue
        way_ids = props.get("osm_way_ids") or []
        way_ids_by_netzzustand.setdefault(netzzustand, set()).update(int(w) for w in way_ids)

    netzzustaende = _spalten_reihenfolge(way_ids_by_netzzustand, req.features)

    kennzahlen = {}
    for nz in netzzustaende:
        way_ids = list(way_ids_by_netzzustand[nz])
        gueltige_ids = [w for w in way_ids if w in _osm_network_gdf.index]
        subset = _osm_network_gdf.loc[gueltige_ids] if gueltige_ids else _osm_network_gdf.iloc[0:0]

        if len(subset):
            gesamt_km = float(subset["len_m"].astype(float).sum()) / 1000.0
            sensibel_maske = subset["angebaut_sensibel"].map(_ist_wahr)
            sensibel_km = float(subset.loc[sensibel_maske, "len_m"].astype(float).sum()) / 1000.0
        else:
            gesamt_km = 0.0
            sensibel_km = 0.0

        extra = {}
        for spalte in NETZBEZOGEN_EXTRA_SPALTEN:
            modus = _extra_spalten_modus.get(spalte, "Anzahl")
            werte = subset[spalte][subset[spalte] != ""] if len(subset) else subset[spalte]
            extra[spalte] = float(werte.astype(float).sum()) if modus == "Summe" else len(werte)

        # Nutzart einzeln je ALKIS-Nutzungsart auszaehlen (Substring-Match wie
        # bei der Netzsegmentierung, siehe dort) statt nur einer einzelnen
        # "hat ueberhaupt eine Nutzart"-Zaehlung -- eine Kante kann mehrere
        # Nutzungsarten gleichzeitig haben, daher keine sich gegenseitig
        # ausschliessenden Kategorien.
        if len(subset):
            nutzart_serie = subset["nutzart"]
            nutzart_counts = {slug: int(nutzart_serie.str.contains(name, regex=False).sum()) for name, slug in ALKIS_NUTZARTEN}
        else:
            nutzart_counts = {slug: 0 for _, slug in ALKIS_NUTZARTEN}

        kennzahlen[nz] = {
            "anzahl_kanten": len(way_ids), "gesamt_km": gesamt_km, "sensibel_km": sensibel_km,
            "extra": extra, "nutzart_counts": nutzart_counts,
        }

    headers = ["Kennzahl"] + netzzustaende
    rows = [
        ["Anzahl Kanten (eindeutig)"] + [str(kennzahlen[nz]["anzahl_kanten"]) for nz in netzzustaende],
        ["Länge Gesamtnetz (km)"] + ["{0:.2f}".format(kennzahlen[nz]["gesamt_km"]) for nz in netzzustaende],
        ["Länge sensibles Netz (km)"] + ["{0:.2f}".format(kennzahlen[nz]["sensibel_km"]) for nz in netzzustaende],
    ]
    for name, slug in ALKIS_NUTZARTEN_AUSWERTUNG:
        row = ["Nutzart: {0} (Anzahl)".format(name)]
        for nz in netzzustaende:
            row.append(str(kennzahlen[nz]["nutzart_counts"][slug]))
        rows.append(row)

    for spalte in NETZBEZOGEN_EXTRA_SPALTEN:
        modus = _extra_spalten_modus.get(spalte, "Anzahl")
        label = "{0} ({1})".format(NETZBEZOGEN_SPALTEN_LABELS.get(spalte, spalte), modus)
        row = [label]
        for nz in netzzustaende:
            wert = kennzahlen[nz]["extra"][spalte]
            row.append("{0:.1f}".format(wert) if modus == "Summe" else str(int(wert)))
        rows.append(row)

    # Relative Sicht: "Anzahl"-Modus-Groessen (Zaehlungen) als Anteil an einer
    # natuerlichen Bezugsgroesse (Anzahl Kanten bzw. Laenge Gesamtnetz) in
    # Prozent. "Summe"-Modus-Spalten (z. B. Einwohner) bleiben unveraendert
    # absolut -- eine "relative Haeufigkeit" ist fuer eine aufsummierte
    # Personenzahl kein sinnvoller Begriff, anders als fuer eine Zaehlung.
    headers_relativ = headers
    rows_relativ = [
        ["Anzahl Kanten (eindeutig)"] + [str(kennzahlen[nz]["anzahl_kanten"]) for nz in netzzustaende],
        ["Länge Gesamtnetz (km)"] + ["{0:.2f}".format(kennzahlen[nz]["gesamt_km"]) for nz in netzzustaende],
    ]
    sensibel_row = ["Anteil sensibles Netz (%)"]
    for nz in netzzustaende:
        gesamt_km = kennzahlen[nz]["gesamt_km"]
        anteil = round(100.0 * kennzahlen[nz]["sensibel_km"] / gesamt_km, 1) if gesamt_km else 0.0
        sensibel_row.append("{0:.1f}".format(anteil))
    rows_relativ.append(sensibel_row)

    for name, slug in ALKIS_NUTZARTEN_AUSWERTUNG:
        row = ["Nutzart: {0} (Anteil %)".format(name)]
        for nz in netzzustaende:
            anzahl_kanten = kennzahlen[nz]["anzahl_kanten"]
            wert = kennzahlen[nz]["nutzart_counts"][slug]
            anteil = round(100.0 * wert / anzahl_kanten, 1) if anzahl_kanten else 0.0
            row.append("{0:.1f}".format(anteil))
        rows_relativ.append(row)

    for spalte in NETZBEZOGEN_EXTRA_SPALTEN:
        modus = _extra_spalten_modus.get(spalte, "Anzahl")
        basisname = NETZBEZOGEN_SPALTEN_LABELS.get(spalte, spalte)
        if spalte == "einwohner_laermpunkte":
            # Sonderfall: die einzige sinnvolle Bezugsgroesse fuer eine
            # aufsummierte Personenzahl ist eine andere Personenzahl, keine
            # Kantenzaehlung -- Anteil an der Einwohner-Summe (nicht an
            # Anzahl Kanten wie bei den echten "Anzahl"-Modus-Spalten).
            # "einwohner" selbst bleibt bewusst als Bezugsgroesse absolut
            # (siehe unten, faellt in den "Summe"-Zweig wie im Absolut-Fall).
            row = ["{0} -- Anteil an Einwohnern (%)".format(basisname)]
            for nz in netzzustaende:
                einwohner = kennzahlen[nz]["extra"]["einwohner"]
                wert = kennzahlen[nz]["extra"][spalte]
                anteil = round(100.0 * wert / einwohner, 1) if einwohner else 0.0
                row.append("{0:.1f}".format(anteil))
        elif modus == "Anzahl":
            row = ["{0} (Anteil %)".format(basisname)]
            for nz in netzzustaende:
                anzahl_kanten = kennzahlen[nz]["anzahl_kanten"]
                wert = kennzahlen[nz]["extra"][spalte]
                anteil = round(100.0 * wert / anzahl_kanten, 1) if anzahl_kanten else 0.0
                row.append("{0:.1f}".format(anteil))
        else:
            row = ["{0} (Summe)".format(basisname)] + ["{0:.1f}".format(kennzahlen[nz]["extra"][spalte]) for nz in netzzustaende]
        rows_relativ.append(row)

    return {"headers": headers, "rows": rows, "headers_relativ": headers_relativ, "rows_relativ": rows_relativ}


# Fortschritts-Parsing fuer den NDJSON-Stream unten -- passend zu den
# bereits vorhandenen, sofort geflushten print()-Zeilen in
# netzbildung_batch.py (nicht dort veraendert, nur hier ausgewertet).
_NETZBILDUNG_TOTAL_RE = re.compile(r"^\[INFO\] (\d+) Relation\(en\) abgeleitet\.$")
_NETZBILDUNG_PROGRESS_RE = re.compile(r"^\[INFO\] Relation (\d+):")


class _AbbrechbarerStream(StreamingResponse):
    """Schliesst den Generator auch bei Client-Abbruch, damit dessen finally
    den Rechen-Subprozess beendet. Starlette selbst laesst ihn sonst offen."""

    def __init__(self, generator, **kwargs):
        super().__init__(iterate_in_threadpool(generator), **kwargs)
        self._generator = generator

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            self._generator.close()


@app.post("/api/netzbildung")
def netzbildung(req: NetzbildungRequest):
    if not req.zentralitaeten:
        raise HTTPException(400, "Mindestens eine Innergemeindliche Zentralität erforderlich.")
    # Kein Anbindungspunkt-Zwang: ohne Anbindungspunkte liefert
    # build_verflechtungsmatrix() nur Binnenverkehr-Relationen (siehe
    # relations.py) -- eine reine Netzbildung zwischen Zentralitaeten ist ein
    # gueltiger Anwendungsfall. netzbildung_batch.py meldet von sich aus
    # einen klaren Fehler, falls dabei ueberhaupt keine Relation entsteht
    # (z. B. nur 1 Zentralitaet und 0 Anbindungspunkte).
    if req.mode == "planfall" and req.vorgabe_saq is None:
        raise HTTPException(400, "vorgabe_saq ist bei mode=planfall erforderlich.")
    if not (req.include_quell_ziel or req.include_binnen or req.include_durchgang):
        raise HTTPException(400, "Mindestens eine Verkehrsart muss aktiv sein.")
    try:
        pruefe_regeln(req.verflechtungsregeln)
        pruefe_anpassungen(req.verflechtungsanpassungen)
    except ValueError as e:
        raise HTTPException(400, str(e))

    def _stream():
        # Das komplette Temp-Verzeichnis (inkl. Ergebnisdatei-Lesen) muss
        # INNERHALB dieses Generators liegen: StreamingResponse iteriert ihn
        # erst, nachdem die Route-Funktion selbst schon zurueckgekehrt ist
        # (Starlette iterate_in_threadpool) -- ein "with" nur um den
        # eifrigen Teil wuerde das Verzeichnis loeschen, bevor die spaeteren
        # yields die Ausgabedatei ueberhaupt lesen.
        with tempfile.TemporaryDirectory(prefix="lkw_netzbildung_") as tmpdir_raw:
            tmpdir = Path(tmpdir_raw)
            zentralitaeten_path = tmpdir / "zentralitaeten.geojson"
            anbindungspunkte_path = tmpdir / "anbindungspunkte.geojson"
            output_path = tmpdir / "ergebnis.geojson"

            _write_points_geojson(zentralitaeten_path, req.zentralitaeten, "hierarchiestufe")
            _write_points_geojson(anbindungspunkte_path, req.anbindungspunkte, "strassenklasse")

            netzanpassung_regeln_path = None
            if req.netzanpassung_regeln:
                netzanpassung_regeln_path = tmpdir / "netzanpassung_regeln.json"
                with open(netzanpassung_regeln_path, "w", encoding="utf-8") as f:
                    json.dump([r.model_dump() for r in req.netzanpassung_regeln], f)

            cmd = [
                sys.executable, str(NETZBILDUNG_SCRIPT),
                "--zentralitaeten", str(zentralitaeten_path), "--zentralitaeten_layer", "zentralitaeten",
                "--anbindungspunkte", str(anbindungspunkte_path), "--anbindungspunkte_layer", "anbindungspunkte",
                "--include_quell_ziel" if req.include_quell_ziel else "--no-include_quell_ziel",
                "--include_binnen" if req.include_binnen else "--no-include_binnen",
                "--include_durchgang" if req.include_durchgang else "--no-include_durchgang",
                "--gh_url", GH_URL,
                "--mode", req.mode,
                "--output", str(output_path), "--output_format", "geojson",
            ]
            if req.vorgabe_saq:
                cmd += ["--vorgabe_saq", req.vorgabe_saq]
            if netzanpassung_regeln_path is not None:
                cmd += ["--netzanpassung_regeln", str(netzanpassung_regeln_path)]
                if req.netzanpassung_label:
                    cmd += ["--netzanpassung_label", req.netzanpassung_label]

            # Bekannter Gotcha (siehe WEB_SPEC.md/CLAUDE.md): falls dieser Prozess
            # selbst aus einer QGIS/OSGeo4W-Shell heraus gestartet wird, wuerden
            # vererbte PYTHONHOME/PYTHONPATH die site-Initialisierung des
            # Subprozesses zum Absturz bringen.
            if req.verflechtungsregeln:
                verflechtungsregeln_path = tmpdir / "verflechtungsregeln.json"
                with open(verflechtungsregeln_path, "w", encoding="utf-8") as f:
                    json.dump(req.verflechtungsregeln, f)
                cmd += ["--verflechtungsregeln", str(verflechtungsregeln_path)]
            if req.verflechtungsanpassungen:
                anpassungen_path = tmpdir / "verflechtungsanpassungen.json"
                with open(anpassungen_path, "w", encoding="utf-8") as f:
                    json.dump(req.verflechtungsanpassungen, f)
                cmd += ["--verflechtungsanpassungen", str(anpassungen_path)]

            env = os.environ.copy()
            env.pop("PYTHONHOME", None)
            env.pop("PYTHONPATH", None)

            output_lines = []
            total = None
            proc = subprocess.Popen(
                cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, bufsize=1, env=env,
            )
            try:
                for line in proc.stdout:
                    line = line.rstrip("\n")
                    output_lines.append(line)
                    m_total = _NETZBILDUNG_TOTAL_RE.match(line)
                    if m_total:
                        total = int(m_total.group(1))
                        continue
                    m_progress = _NETZBILDUNG_PROGRESS_RE.match(line)
                    if m_progress and total is not None:
                        current = int(m_progress.group(1))
                        yield json.dumps({"type": "progress", "current": current, "total": total}) + "\n"
                proc.wait()
            finally:
                if proc.poll() is None:
                    proc.terminate()
                    try:
                        proc.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        proc.kill()

            if proc.returncode != 0 or not output_path.exists():
                detail = "\n".join(output_lines).strip() or "netzbildung_batch.py fehlgeschlagen."
                yield json.dumps({"type": "error", "detail": detail}) + "\n"
                return

            with open(output_path, "r", encoding="utf-8") as f:
                geojson = json.load(f)
            yield json.dumps({"type": "result", "geojson": geojson}) + "\n"

    return _AbbrechbarerStream(_stream(), media_type="application/x-ndjson")


class VerflechtungsmatrixRequest(BaseModel):
    zentralitaeten: list[Zentralitaet]
    anbindungspunkte: list[Anbindungspunkt]
    include_quell_ziel: bool = True
    include_binnen: bool = True
    include_durchgang: bool = True
    verflechtungsregeln: Optional[dict] = None
    verflechtungsanpassungen: Optional[dict] = None


@app.post("/api/relationen_anzahl")
def relationen_anzahl(req: VerflechtungsmatrixRequest):
    """Anzahl der Relationen, die "Berechnen" routen wuerde (Aufwandsanzeige)."""
    punkte = lambda liste: [{**p.model_dump(), "id": i} for i, p in enumerate(liste, start=1)]
    try:
        relations = build_verflechtungsmatrix(
            punkte(req.zentralitaeten), punkte(req.anbindungspunkte),
            include_quell_ziel=req.include_quell_ziel,
            include_binnen=req.include_binnen,
            include_durchgang=req.include_durchgang,
            regeln=req.verflechtungsregeln,
            anpassungen=req.verflechtungsanpassungen,
        )
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"anzahl": len(relations)}


@app.post("/api/verflechtungsmatrix")
def verflechtungsmatrix(req: VerflechtungsmatrixRequest):
    """Vorschau der rohen Verflechtungsmatrix als Luftlinien (vor der
    Umlegung), analog zum "Verflechtungsmatrix anzeigen"-Button im
    QGIS-Plugin (_on_show_verflechtungsmatrix in lkw_netzplanung_dialog.py).
    Ruft build_verflechtungsmatrix() direkt auf (kein Subprozess/GraphHopper
    noetig, relations.py ist bewusst dependency-frei -- siehe Import oben)."""
    if not req.zentralitaeten:
        raise HTTPException(400, "Mindestens eine Innergemeindliche Zentralität erforderlich.")
    # Kein Anbindungspunkt-Zwang, siehe Kommentar in /api/netzbildung.
    if not (req.include_quell_ziel or req.include_binnen or req.include_durchgang):
        raise HTTPException(400, "Mindestens eine Verkehrsart muss aktiv sein.")

    zentralitaeten = [
        {"id": i, "name": p.name, "hierarchiestufe": p.hierarchiestufe, "lon": p.lon, "lat": p.lat}
        for i, p in enumerate(req.zentralitaeten, start=1)
    ]
    anbindungspunkte = [
        {"id": i, "name": p.name, "strassenklasse": p.strassenklasse, "lon": p.lon, "lat": p.lat}
        for i, p in enumerate(req.anbindungspunkte, start=1)
    ]

    try:
        relations = build_verflechtungsmatrix(
            zentralitaeten, anbindungspunkte,
            include_quell_ziel=req.include_quell_ziel,
            include_binnen=req.include_binnen,
            include_durchgang=req.include_durchgang,
            regeln=req.verflechtungsregeln,
        )
        anpassungen = pruefe_anpassungen(req.verflechtungsanpassungen)
    except ValueError as e:
        raise HTTPException(400, str(e))

    # Die Vorschau behaelt gestrichene Verbindungen (vfs ""), damit sie sich
    # wiederherstellen lassen; vfs_regel ist der Wert ohne Anpassung.
    features = [
        {
            "type": "Feature",
            "properties": {
                "relation_id": rel["relation_id"],
                "verkehrsart": rel["verkehrsart"],
                "von_name": rel["von_name"] or str(rel["von_id"]),
                "bis_name": rel["bis_name"] or str(rel["bis_id"]),
                "hierarchiestufe": rel["hierarchiestufe"],
                "strassenklasse": rel["strassenklasse"],
                "vfs": anpassungen.get(verbindungs_schluessel(rel), rel["vfs"]),
                "vfs_regel": rel["vfs"],
                "schluessel": verbindungs_schluessel(rel),
            },
            "geometry": {
                "type": "LineString",
                "coordinates": [[rel["start_lon"], rel["start_lat"]], [rel["end_lon"], rel["end_lat"]]],
            },
        }
        for rel in relations
    ]
    return JSONResponse({"type": "FeatureCollection", "features": features})


# --- Vorrangnetz (experimentell) --------------------------------------------
# Leitet aus einem Ergebnisnetz ein Vorrangnetz ab. Das Backend liefert die
# Kandidaten (alle Ways des Ergebnisnetzes) samt Attributen sowie auf Anfrage
# beliebige OSM-Ways im Kartenausschnitt (Auswahl ausserhalb des Ergebnisnetzes);
# die Kriterien werden im Frontend ausgewertet (UND-Verknuepfung, manuelle
# Korrektur je Way). Der Export schreibt das Ergebnis als GeoPackage.

class VorrangKandidatenRequest(BaseModel):
    features: list[dict]  # rohe GeoJSON-Features eines Ergebnisnetzes


def _vfs_je_way(features):
    """Way-ID -> hoechste VFS (I bis IV) ueber alle Verbindungen des Ergebnisnetzes."""
    rang = {v: i for i, v in enumerate(VFS_WERTE)}
    ergebnis = {}
    for feature in features:
        props = feature.get("properties") or {}
        vfs = props.get("vfs")
        if vfs not in rang:
            continue
        for way_id in props.get("osm_way_ids") or []:
            way_id = int(way_id)
            if way_id not in ergebnis or rang[vfs] < rang[ergebnis[way_id]]:
                ergebnis[way_id] = vfs
    return ergebnis


def _way_gdf_pruefen():
    if _way_gdf is None:
        raise HTTPException(503, "Way-Attribute nicht verfügbar (Datei {0} nicht gefunden).".format(WAY_ATTRIBUTE_CSV))


@app.post("/api/vorrangnetz/kandidaten")
def vorrangnetz_kandidaten(req: VorrangKandidatenRequest):
    _way_gdf_pruefen()
    vfs_je_way = _vfs_je_way(req.features)
    if not vfs_je_way:
        raise HTTPException(400, "Das Ergebnisnetz enthält keine OSM-Ways.")
    vorhanden = [i for i in vfs_je_way if i in _way_gdf.index]
    uebersprungen = len(vfs_je_way) - len(vorhanden)
    teil = _way_gdf.loc[vorhanden]
    features = [_way_feature(row, row.geometry, vfs_je_way[way_id]) for way_id, row in teil.iterrows()]
    return JSONResponse({"type": "FeatureCollection", "features": features, "uebersprungen": uebersprungen})


def _ways_im_ausschnitt(gdf, min_lon, min_lat, max_lon, max_lat, limit):
    idx = list(gdf.sindex.intersection((min_lon, min_lat, max_lon, max_lat)))
    subset = gdf.iloc[idx]
    subset = subset[subset.geometry.intersects(box(min_lon, min_lat, max_lon, max_lat))]
    truncated = len(subset) > limit
    if truncated:
        subset = subset.iloc[:limit]
    return subset, truncated


@app.get("/api/vorrangnetz/restriktionen")
def vorrangnetz_restriktionen(min_lon: float, min_lat: float, max_lon: float, max_lat: float):
    """Ways mit Restriktion fuer den Bemessungs-Lkw (SEVAS-/OSM-Beschraenkungen)
    im Kartenausschnitt, zur Anzeige im Vorrangnetz-Fenster."""
    _way_gdf_pruefen()
    subset, truncated = _ways_im_ausschnitt(
        _restriktionen_gdf, min_lon, min_lat, max_lon, max_lat, VORRANG_RESTRIKTIONEN_MAX_FEATURES)
    geojson = {
        "type": "FeatureCollection",
        "features": [_way_feature(row, row.geometry) for _, row in subset.iterrows()],
        "truncated": truncated,
    }
    return JSONResponse(geojson)


@app.get("/api/vorrangnetz/osm_netz")
def vorrangnetz_osm_netz(min_lon: float, min_lat: float, max_lon: float, max_lat: float, nur_hvs: bool = False,
                        mit_restriktionen: bool = False):
    """Alle restriktionsfreien OSM-Ways im Kartenausschnitt -- zur Auswahl
    ausserhalb des Ergebnisnetzes. Mit nur_hvs=true nur Hauptverkehrsstrassen
    (fuer kleine Zoomstufen, damit die Antwort handhabbar bleibt). Mit
    mit_restriktionen=true auch die Ways mit Restriktion (Hintergrundnetz im
    Reiter Wirkung)."""
    _way_gdf_pruefen()
    maske = None if mit_restriktionen else _way_gdf["restriktionsfrei"]
    if nur_hvs:
        maske = _way_gdf["hvs"] if maske is None else maske & _way_gdf["hvs"]
    # ohne Filter den vorhandenen Raumindex nutzen statt eine Kopie neu zu indizieren
    subset, truncated = _ways_im_ausschnitt(
        _way_gdf if maske is None else _way_gdf[maske],
        min_lon, min_lat, max_lon, max_lat,
        VORRANG_OSM_NETZ_HVS_MAX_FEATURES if nur_hvs else VORRANG_OSM_NETZ_MAX_FEATURES)
    geojson = {
        "type": "FeatureCollection",
        "features": [_way_feature(row, row.geometry) for _, row in subset.iterrows()],
        "truncated": truncated,
    }
    return JSONResponse(geojson)


class VorrangWay(BaseModel):
    osm_id: int
    vorrang: bool
    manuell: Optional[Literal["hinzugefuegt", "entfernt"]] = None
    im_ergebnisnetz: bool = True


class VorrangExportRequest(BaseModel):
    ways: list[VorrangWay] = Field(min_length=1)
    kriterien: dict[str, bool] = {}
    quelle: Optional[str] = None  # Bezeichnung des Ergebnisnetzes
    dateiname: Optional[str] = None


@app.post("/api/vorrangnetz/export_gpkg")
def vorrangnetz_export_gpkg(req: VorrangExportRequest):
    _way_gdf_pruefen()
    state = {w.osm_id: w for w in req.ways}
    teil = _way_gdf.loc[[i for i in state if i in _way_gdf.index]]
    gdf = gpd.GeoDataFrame(
        {
            "osm_id": teil["osm_id"].to_numpy(),
            "vorrang": [1 if state[i].vorrang else 0 for i in teil.index],
            "manuell": [state[i].manuell or "" for i in teil.index],
            "im_ergebnisnetz": [1 if state[i].im_ergebnisnetz else 0 for i in teil.index],
            "highway": teil["highway"].to_numpy(),
            "name": teil["name"].to_numpy(),
            "ref": teil["ref"].to_numpy(),
            "len_m": teil["len_m"].to_numpy(),
            "restriktionsfrei": teil["restriktionsfrei"].astype(int).to_numpy(),
            "restriktion": teil["restriktion"].to_numpy(),
            "unsensibel": teil["unsensibel"].astype(int).to_numpy(),
            "anbaufrei": teil["anbaufrei"].astype(int).to_numpy(),
            "hvs": teil["hvs"].astype(int).to_numpy(),
        },
        geometry=teil.geometry.to_numpy(), crs="EPSG:4326",
    )

    parameter = pd.DataFrame(
        [{"parameter": "quelle", "wert": req.quelle or ""},
         {"parameter": "erzeugt", "wert": datetime.now().isoformat(timespec="seconds")}]
        + [{"parameter": "kriterium_" + k, "wert": "ja" if v else "nein"} for k, v in req.kriterien.items()]
        + [{"parameter": "restriktionsfrei", "wert": "immer (Grundbedingung)"}, {"parameter": "verknuepfung", "wert": "UND"}]
    )

    dateiname = _sichere_dateiname(req.dateiname, "lkw_vorrangnetz.gpkg")
    tmpdir = tempfile.mkdtemp(prefix="lkw_vorrang_")
    path = Path(tmpdir) / dateiname
    gdf.to_file(path, layer="vorrangnetz", driver="GPKG")
    gpd.GeoDataFrame(parameter, geometry=None).to_file(path, layer="parameter", driver="GPKG", mode="a")

    return FileResponse(
        path,
        media_type="application/geopackage+sqlite3",
        filename=dateiname,
        background=BackgroundTask(shutil.rmtree, tmpdir, ignore_errors=True),
    )
# --- Vorrangnetz: Wirkung auf die Navigation (experimentell) ------------------
# Die Relationen des Ergebnisnetzes (Eingangsmatrix) werden zweimal ueber
# GraphHopper auf das OSM-Netz umgelegt: ohne Vorrangnetz (Nullfall) und mit
# einer Priority auf dem uebrigen Netz (Custom Model, "priority" je Kante).
# Wie stark ein Navigationsanbieter ein Vorrangnetz tatsaechlich beruecksichtigt,
# ist von dessen Implementierung abhaengig (Dissertation, Kap. zu Positivnetzen);
# der Einfluss ist daher ein Parameter und keine Prognose eines Produkts.

WIRKUNG_PROFIL = os.environ.get("LKW_GH_PROFILE", "truck_40t")
WIRKUNG_MIN_PRIORITY = 0.05  # nie 0: sonst waeren Start/Ziel abseits des Vorrangnetzes unerreichbar
# GraphHopper lehnt Custom Models ab 100000 Zeichen ab (HTTP 400 "Custom Model too big");
# lange "||"-Ketten sind zudem in Janino rekursiv -> in Bloecken (else_if) von 150 Termen.
WIRKUNG_MODELL_MAX_ZEICHEN = 92000
WIRKUNG_BLOCK_TERME = 150
WIRKUNG_WORKER = 6
WIRKUNG_MAX_RELATIONEN = 5000
WIRKUNG_NULLFALL_CACHE_MAX = 3
_wirkung_nullfall_cache = {}
_wirkung_lock = threading.Lock()
# Eine gemeinsame Session mit Verbindungspool: unter Windows kostet jeder neue
# Verbindungsaufbau zu "localhost" ca. 2 s (IPv6-Versuch), wiederverwendete
# Verbindungen ca. 10 ms. Deshalb zusaetzlich 127.0.0.1 statt localhost.
_wirkung_session = requests.Session()
_wirkung_session.mount("http://", requests.adapters.HTTPAdapter(pool_connections=4, pool_maxsize=WIRKUNG_WORKER * 2))


class WirkungRelation(BaseModel):
    von: list[float] = Field(min_length=2, max_length=2)  # [lon, lat]
    bis: list[float] = Field(min_length=2, max_length=2)


class WirkungRequest(BaseModel):
    relationen: list[WirkungRelation] = Field(min_length=1)
    vorrang_way_ids: list[int]
    einfluss: float = Field(ge=0.0, le=1.0)


def _wirkung_priority(einfluss):
    return round(max(WIRKUNG_MIN_PRIORITY, 1.0 - float(einfluss)), 3)


def _wirkung_terme(way_ids):
    """Bedingungsterme fuer eine Menge von Way-IDs. Aufeinanderfolgende IDs des
    gesamten Netzes (Rang in _way_gdf) werden ab drei Stueck zu einem Bereich
    zusammengefasst; das spart Zeichen im Custom Model."""
    ids = np.unique(np.asarray(list(way_ids), dtype=np.int64))
    universum = _wirkung_universum()
    pos = np.searchsorted(universum, ids)
    bekannt = (pos < len(universum)) & (universum[np.minimum(pos, len(universum) - 1)] == ids)
    terme = []
    i = 0
    n = len(ids)
    while i < n:
        j = i
        if bekannt[i]:
            while j + 1 < n and bekannt[j + 1] and pos[j + 1] == pos[j] + 1:
                j += 1
        if j - i + 1 >= 3:
            terme.append("(osm_way_id>={0}&&osm_way_id<={1})".format(int(ids[i]), int(ids[j])))
        else:
            for k in range(i, j + 1):
                terme.append("osm_way_id=={0}".format(int(ids[k])))
        i = j + 1
    return terme


_wirkung_universum_cache = {}


def _wirkung_universum():
    if "ids" not in _wirkung_universum_cache:
        _wirkung_universum_cache["ids"] = np.sort(_way_gdf.index.to_numpy(dtype=np.int64))
    return _wirkung_universum_cache["ids"]


def _wirkung_zeichen(terme):
    return sum(len(t) + 2 for t in terme)


def _wirkung_modell(terme, priority):
    """Custom Model: Vorrang-Ways unveraendert, alle uebrigen Kanten mit
    multiply_by=priority (GraphHopper: Kantengewicht = Zeit / Priority + ...)."""
    bloecke = [terme[i:i + WIRKUNG_BLOCK_TERME] for i in range(0, len(terme), WIRKUNG_BLOCK_TERME)]
    statements = [
        {"if" if i == 0 else "else_if": "||".join(block), "multiply_by": "1.0"}
        for i, block in enumerate(bloecke)
    ]
    statements.append({"else": "", "multiply_by": "{0}".format(priority)})
    return {"priority": statements}


_WIRKUNG_MODELL_NULLFALL = {"priority": [{"if": "angebaut_sensibel == YES", "multiply_by": "1.0"}]}


def _wirkung_haversine_m(lon, lat):
    lon = np.radians(lon)
    lat = np.radians(lat)
    dlon = np.diff(lon)
    dlat = np.diff(lat)
    a = np.sin(dlat / 2) ** 2 + np.cos(lat[:-1]) * np.cos(lat[1:]) * np.sin(dlon / 2) ** 2
    return 2 * 6371008.8 * np.arcsin(np.sqrt(a))


def _wirkung_route(rel, modell):
    """Eine Relation ueber GraphHopper routen. Liefert dict mit Laenge/Zeit und
    der je OSM-Way gefahrenen Strecke, oder None, wenn keine Route gefunden wurde."""
    payload = {
        "points": [list(rel.von), list(rel.bis)],
        "profile": WIRKUNG_PROFIL,
        "instructions": False,
        "points_encoded": False,
        "custom_model": modell,
        "ch.disable": True,
        "details": ["osm_way_id"],
        "algorithm": "astarbi",
    }
    try:
        antwort = _wirkung_session.post(GH_URL.replace("//localhost", "//127.0.0.1").rstrip("/") + "/route", json=payload, timeout=60)
    except requests.RequestException:
        return None
    if antwort.status_code != 200:
        return None
    pfad = antwort.json()["paths"][0]
    koordinaten = np.asarray(pfad["points"]["coordinates"], dtype=float)
    if len(koordinaten) < 2:
        return None
    kum = np.concatenate([[0.0], np.cumsum(_wirkung_haversine_m(koordinaten[:, 0], koordinaten[:, 1]))])
    ways = {}
    for von, bis, way_id in pfad.get("details", {}).get("osm_way_id", []):
        if way_id is None or way_id <= 0:
            continue
        ways[int(way_id)] = ways.get(int(way_id), 0.0) + float(kum[bis] - kum[von])
    return {"distanz_m": float(pfad["distance"]), "zeit_s": float(pfad["time"]) / 1000.0, "ways": ways}


def _wirkung_korridor_terme(rel, vorrang_ids, vorrang_zentren):
    """Reicht das Custom-Model-Limit fuer die komplette Vorrangnetz-Liste nicht
    aus, werden je Relation nur die Ways beruecksichtigt, die der Luftlinie
    von Start zu Ziel am naechsten liegen (so viele, wie ins Limit passen)."""
    lon0, lat0 = rel.von
    lon1, lat1 = rel.bis
    breite = np.cos(np.radians((lat0 + lat1) / 2))
    p = np.stack([(vorrang_zentren[:, 0] - lon0) * breite, vorrang_zentren[:, 1] - lat0], axis=1)
    d = np.array([(lon1 - lon0) * breite, lat1 - lat0])
    laenge2 = float(d @ d) or 1e-12
    t = np.clip((p @ d) / laenge2, 0.0, 1.0)
    abstand = np.linalg.norm(p - t[:, None] * d[None, :], axis=1)
    reihenfolge = np.argsort(abstand)
    anzahl = min(len(reihenfolge), 4500)
    while anzahl > 0:
        terme = _wirkung_terme(vorrang_ids[reihenfolge[:anzahl]])
        if _wirkung_zeichen(terme) <= WIRKUNG_MODELL_MAX_ZEICHEN:
            return terme
        anzahl = int(anzahl * 0.85)
    return []


def _wirkung_relationen_schluessel(relationen):
    roh = json.dumps([[r.von, r.bis] for r in relationen], separators=(",", ":"))
    return hashlib.sha1(roh.encode("utf-8")).hexdigest()


@app.post("/api/vorrangnetz/wirkung")
def vorrangnetz_wirkung(req: WirkungRequest):
    _way_gdf_pruefen()
    if len(req.relationen) > WIRKUNG_MAX_RELATIONEN:
        raise HTTPException(400, "Zu viele Relationen ({0}, maximal {1}).".format(len(req.relationen), WIRKUNG_MAX_RELATIONEN))
    vorrang_ids = np.unique(np.asarray([i for i in req.vorrang_way_ids if i in _way_gdf.index], dtype=np.int64))
    if len(vorrang_ids) == 0 and req.einfluss > 0:
        raise HTTPException(400, "Die Vorrangrouten enthalten keine Segmente.")

    relationen = req.relationen
    priority = _wirkung_priority(req.einfluss)
    vorrang_menge = set(int(i) for i in vorrang_ids)

    def _stream():
        anzahl = len(relationen)
        schluessel = _wirkung_relationen_schluessel(relationen)
        with _wirkung_lock:
            nullfall = _wirkung_nullfall_cache.get(schluessel)
        phasen = []
        if nullfall is None:
            phasen.append("nullfall")
        if req.einfluss > 0:
            phasen.append("vorrang")
        gesamt = anzahl * len(phasen)
        erledigt = 0

        executor = ThreadPoolExecutor(max_workers=WIRKUNG_WORKER)
        gekappt = 0
        try:
            def _lauf(modelle):
                nonlocal erledigt
                ergebnis = [None] * anzahl
                futures = {executor.submit(_wirkung_route, relationen[i], modelle(i)): i for i in range(anzahl)}
                for future in as_completed(futures):
                    ergebnis[futures[future]] = future.result()
                    erledigt += 1
                    yield {"type": "progress", "current": erledigt, "total": gesamt}
                yield ergebnis

            if nullfall is None:
                for teil in _lauf(lambda i: _WIRKUNG_MODELL_NULLFALL):
                    if isinstance(teil, list):
                        nullfall = teil
                    else:
                        yield json.dumps(teil) + "\n"
                with _wirkung_lock:
                    if len(_wirkung_nullfall_cache) >= WIRKUNG_NULLFALL_CACHE_MAX:
                        _wirkung_nullfall_cache.pop(next(iter(_wirkung_nullfall_cache)))
                    _wirkung_nullfall_cache[schluessel] = nullfall

            if req.einfluss > 0:
                terme_alle = _wirkung_terme(vorrang_ids)
                passt = _wirkung_zeichen(terme_alle) <= WIRKUNG_MODELL_MAX_ZEICHEN
                modell_alle = _wirkung_modell(terme_alle, priority) if passt else None
                zentren = None
                if not passt:
                    teil_gdf = _way_gdf.loc[vorrang_ids]
                    grenzen = teil_gdf.geometry.bounds  # Mittelpunkt der Bounding Box genuegt fuer die Naehe zur Luftlinie
                    zentren = np.stack([(grenzen["minx"] + grenzen["maxx"]).to_numpy() / 2, (grenzen["miny"] + grenzen["maxy"]).to_numpy() / 2], axis=1)
                    gekappt = anzahl

                def _modell_je_relation(i):
                    if passt:
                        return modell_alle
                    terme = _wirkung_korridor_terme(relationen[i], vorrang_ids, zentren)
                    return _wirkung_modell(terme, priority) if terme else _WIRKUNG_MODELL_NULLFALL

                for teil in _lauf(_modell_je_relation):
                    if isinstance(teil, list):
                        szenario = teil
                    else:
                        yield json.dumps(teil) + "\n"
            else:
                szenario = nullfall
        finally:
            executor.shutdown(wait=False, cancel_futures=True)

        # Auswertung ----------------------------------------------------------
        n0, n1 = Counter(), Counter()
        meter0, meter1 = Counter(), Counter()  # je Way gefahrene Strecke ueber alle Relationen
        km0 = km1 = zeit0 = zeit1 = 0.0
        vorrang_km0 = vorrang_km1 = 0.0
        geaendert = ok = 0
        max_zuschlag = 0.0
        for r0, r1 in zip(nullfall, szenario):
            if r0 is None or r1 is None:
                continue
            ok += 1
            km0 += r0["distanz_m"]; km1 += r1["distanz_m"]
            zeit0 += r0["zeit_s"]; zeit1 += r1["zeit_s"]
            n0.update(r0["ways"].keys()); n1.update(r1["ways"].keys())
            meter0.update(r0["ways"]); meter1.update(r1["ways"])
            vorrang_km0 += sum(l for w, l in r0["ways"].items() if w in vorrang_menge)
            vorrang_km1 += sum(l for w, l in r1["ways"].items() if w in vorrang_menge)
            if set(r0["ways"]) != set(r1["ways"]):
                geaendert += 1
            if r0["zeit_s"] > 0:
                max_zuschlag = max(max_zuschlag, r1["zeit_s"] / r0["zeit_s"] - 1.0)

        if ok == 0:
            yield json.dumps({"type": "error", "detail": "Für keine Relation konnte eine Route berechnet werden (GraphHopper erreichbar?)."}) + "\n"
            return

        way_ids = sorted(set(n0) | set(n1))
        vorhanden = [i for i in way_ids if i in _way_gdf.index]
        teil_gdf = _way_gdf.loc[vorhanden]
        features = []
        for way_id, row in teil_gdf.iterrows():
            feature = _way_feature(row, row.geometry)
            props = feature["properties"]
            props.update({"n0": n0.get(way_id, 0), "n1": n1.get(way_id, 0),
                          "diff": n1.get(way_id, 0) - n0.get(way_id, 0), "vorrang": way_id in vorrang_menge})
            features.append(feature)

        def _pct(neu, alt):
            return round(100.0 * (neu / alt - 1.0), 1) if alt else 0.0

        # Verlagerung im gesamten befahrenen OSM-Netz (nicht nur Ergebnisnetz)
        sensibel = set(teil_gdf.index[~teil_gdf["unsensibel"]])

        def _km(ways_menge=None, ausser=frozenset()):
            return [round(sum(l for w, l in meter.items()
                              if (ways_menge is None or w in ways_menge) and w not in ausser) / 1000.0, 1)
                    for meter in (meter0, meter1)]

        def _laenge_km(bedingung):
            return round(sum(f["properties"]["len_m"] for f in features if bedingung(f["properties"])) / 1000.0, 1)

        verlagerung = {
            "fahrleistung_vorrang_km": _km(vorrang_menge),
            "fahrleistung_uebrige_km": _km(ausser=vorrang_menge),
            "fahrleistung_sensibel_km": _km(sensibel),
            "laenge_mehr_km": _laenge_km(lambda p: p["diff"] > 0),
            "laenge_mehr_ausserhalb_km": _laenge_km(lambda p: p["diff"] > 0 and not p["vorrang"]),
            "laenge_weniger_km": _laenge_km(lambda p: p["diff"] < 0),
        }

        ergebnis = {
            "type": "result",
            "einfluss": req.einfluss,
            "priority": priority,
            "kennzahlen": {
                "relationen": anzahl,
                "berechnet": ok,
                "fehlgeschlagen": anzahl - ok,
                "geaendert": geaendert,
                "km_nullfall": round(km0 / 1000.0, 1),
                "km_vorrang": round(km1 / 1000.0, 1),
                "km_aenderung_pct": _pct(km1, km0),
                "zeit_nullfall_h": round(zeit0 / 3600.0, 2),
                "zeit_vorrang_h": round(zeit1 / 3600.0, 2),
                "zeit_aenderung_pct": _pct(zeit1, zeit0),
                "max_zeitzuschlag_pct": round(100.0 * max_zuschlag, 1),
                "vorrang_anteil_nullfall_pct": round(100.0 * vorrang_km0 / km0, 1) if km0 else 0.0,
                "vorrang_anteil_vorrang_pct": round(100.0 * vorrang_km1 / km1, 1) if km1 else 0.0,
                "relationen_gekuerzte_liste": gekappt,
            },
            "verlagerung": verlagerung,
            "geojson": {"type": "FeatureCollection", "features": features},
        }
        yield json.dumps(ergebnis) + "\n"

    return _AbbrechbarerStream(_stream(), media_type="application/x-ndjson")
# Statisches Frontend zuletzt mounten, damit die /api/*-Routen oben Vorrang haben.
app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")

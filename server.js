// Stremio/Nuvio addon that serves your IMDb data (catalog, watched and ratings)
// by reading the CSV files you export from IMDb. No external calls, no scraping.
//
// Note: the catalog/filter labels shown in the client are intentionally in
// Spanish (Mi catálogo, Vistas, Mi puntuación, Puntuación N) to match a Spanish
// Nuvio UI. Change them in buildManifest()/sectionHeader()/toMeta() if needed.

import express from "express";
import fs from "fs";
import path from "path";
import os from "os";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "data");
const PORT = process.env.PORT || 7800;

// ---------------------------------------------------------------------------
// Correct CSV parser: handles quoted fields, embedded commas and newlines,
// and escaped double quotes ("").
// ---------------------------------------------------------------------------
function parseCSV(text) {
  // Strip BOM if present
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];

    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'; // escaped quote ("")
          i++;
        } else {
          inQuotes = false; // closing quote
        }
      } else {
        field += c;
      }
    } else {
      if (c === '"') {
        inQuotes = true;
      } else if (c === ",") {
        row.push(field);
        field = "";
      } else if (c === "\n") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else if (c === "\r") {
        // ignore; the \n handles the line break
      } else {
        field += c;
      }
    }
  }
  // last field/row if the file does not end with a newline
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// Turns CSV rows into objects using the first row as the header.
function rowsToObjects(rows) {
  if (rows.length === 0) return [];
  const headers = rows[0].map((h) => h.trim());
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (r.length === 1 && r[0] === "") continue; // empty row
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = r[j] !== undefined ? r[j] : "";
    }
    out.push(obj);
  }
  return out;
}

// ---------------------------------------------------------------------------
// IMDb title type -> Stremio type.
// IMDb localizes "Title Type" to the account language, so we detect by
// substrings that cover both Spanish and English.
// ---------------------------------------------------------------------------
function mapType(titleType) {
  const t = (titleType || "").toLowerCase();
  // Exclude single episodes, video games and music videos
  if (t.includes("episod")) return null;                        // tvEpisode / Episodio de TV
  if (t.includes("juego") || t.includes("game")) return null;   // videoGame / Videojuego
  if (t.includes("music")) return null;                         // musicVideo / Vídeo musical
  // Series (serie, series, miniserie, tvSeries, tvMiniSeries)
  if (t.includes("serie")) return "series";
  // Everything else: movie, short, tvMovie, video, película, cortometraje...
  return "movie";
}

// ---------------------------------------------------------------------------
// CSV loading.
// IMDb exports files with arbitrary (UUID) names, so we do NOT detect by name:
// we scan every .csv in ./data and classify each one by its columns. A file is
// a "watchlist" if it has a "Created"/"Position" column; it is "ratings" if it
// has "Your Rating". Cached by a signature (name+mtime) of the directory.
// ---------------------------------------------------------------------------
const cache = { signature: null, watchlist: [], rated: [] };

function dirSignature() {
  if (!fs.existsSync(DATA_DIR)) return "";
  return fs
    .readdirSync(DATA_DIR)
    .filter((f) => /\.csv$/i.test(f))
    .sort()
    .map((f) => `${f}:${fs.statSync(path.join(DATA_DIR, f)).mtimeMs}`)
    .join("|");
}

// Looks up a header key ignoring case and surrounding whitespace.
function pick(obj, name) {
  const target = name.toLowerCase();
  for (const k of Object.keys(obj)) {
    if (k.toLowerCase().trim() === target) return obj[k];
  }
  return "";
}

function loadAll() {
  const sig = dirSignature();
  if (cache.signature === sig) return;

  const watchlist = [];
  const rated = [];

  const files = fs.existsSync(DATA_DIR)
    ? fs.readdirSync(DATA_DIR).filter((f) => /\.csv$/i.test(f))
    : [];

  for (const f of files) {
    let objs;
    try {
      objs = rowsToObjects(parseCSV(fs.readFileSync(path.join(DATA_DIR, f), "utf8")));
    } catch {
      continue;
    }
    if (objs.length === 0) continue;

    const headers = Object.keys(objs[0]).map((h) => h.toLowerCase().trim());
    const isWatchlist = headers.includes("created") || headers.includes("position");
    const isRatings = headers.includes("your rating");

    for (const o of objs) {
      const id = (pick(o, "Const") || "").trim();
      if (!id.startsWith("tt")) continue;
      const type = mapType(pick(o, "Title Type"));
      if (!type) continue;
      const base = {
        id,
        type,
        title: (pick(o, "Title") || "").trim(),
        year: (pick(o, "Year") || "").trim(),
      };

      if (isWatchlist) {
        watchlist.push({ ...base, created: (pick(o, "Created") || "").trim() });
      } else if (isRatings) {
        const rating = Number(pick(o, "Your Rating"));
        rated.push({
          ...base,
          rating: Number.isFinite(rating) ? rating : 0,
          dateRated: (pick(o, "Date Rated") || "").trim(),
        });
      }
    }
  }

  // Deduplicate by id (in case a title is exported more than once)
  const dedup = (arr) => {
    const seen = new Set();
    return arr.filter((i) => (seen.has(i.id) ? false : seen.add(i.id)));
  };

  cache.signature = sig;
  cache.watchlist = dedup(watchlist);
  cache.rated = dedup(rated);
}

function loadWatchlist() {
  loadAll();
  return cache.watchlist;
}

function loadRated() {
  loadAll();
  return cache.rated;
}

// ---------------------------------------------------------------------------
// Building Stremio metas
// ---------------------------------------------------------------------------
function toMeta(item, withRating) {
  const meta = {
    id: item.id,
    type: item.type,
    name: item.title,
    poster: `https://images.metahub.space/poster/medium/${item.id}/img`,
    posterShape: "poster",
  };
  if (item.year) meta.releaseInfo = String(item.year);
  if (withRating) meta.description = `★ Tu nota IMDb: ${item.rating}/10`;
  return meta;
}

function buildCatalog(catalogId, type, extra = {}) {
  if (catalogId === "imdb_watchlist") {
    const items = loadWatchlist().filter((i) => i.type === type);
    items.sort((a, b) => {
      // most recent first; empty dates last
      if (!a.created && !b.created) return 0;
      if (!a.created) return 1;
      if (!b.created) return -1;
      return a.created < b.created ? 1 : a.created > b.created ? -1 : 0;
    });
    return items.map((i) => toMeta(i, false));
  }

  if (catalogId === "imdb_watched") {
    const items = loadRated().filter((i) => i.type === type);
    items.sort((a, b) => (a.dateRated < b.dateRated ? 1 : a.dateRated > b.dateRated ? -1 : 0));
    return items.map((i) => toMeta(i, true));
  }

  // Single "My rating" catalog.
  if (catalogId === "imdb_rating") {
    let items = loadRated().filter((i) => i.type === type);
    const g = (extra.genre || "").trim();
    const m = g.match(/(\d+)/);

    // If the user picks a specific score in the filter: only that score, no headers
    if (m && g.toLowerCase().includes("punt")) {
      const r = Number(m[1]);
      items = items.filter((i) => i.rating === r);
      items.sort((a, b) => (a.dateRated < b.dateRated ? 1 : a.dateRated > b.dateRated ? -1 : 0));
      return items.map((i) => toMeta(i, true));
    }

    // Default view: sorted by score desc, with a header card before each score
    // group (★ Puntuación 10, 9, 8, ...) so the grid is split by score.
    items.sort((a, b) => {
      if (b.rating !== a.rating) return b.rating - a.rating;
      return a.dateRated < b.dateRated ? 1 : a.dateRated > b.dateRated ? -1 : 0;
    });
    const out = [];
    let lastRating = null;
    for (const item of items) {
      if (item.rating !== lastRating) {
        lastRating = item.rating;
        out.push(sectionHeader(item.rating, type));
      }
      out.push(toMeta(item, true));
    }
    return out;
  }

  return [];
}

// Header card that visually separates each score group inside the grid.
function sectionHeader(rating, type) {
  const txt = encodeURIComponent(`★ ${rating}/10`);
  return {
    id: `imdb_score_${rating}`,
    type,
    name: `★ Puntuación ${rating}`,
    poster: `https://placehold.co/400x600/0f0f0f/f5c518/png?text=${txt}&font=montserrat`,
    posterShape: "poster",
    description: `Tus títulos con ${rating}/10`,
  };
}

// ---------------------------------------------------------------------------
// Manifest (dynamic: only includes the scores actually present in the data)
// ---------------------------------------------------------------------------
function buildManifest() {
  loadAll();
  const PAGE = [{ name: "skip", isRequired: false }]; // enables "show more"

  const catalogs = [
    { type: "movie", id: "imdb_watchlist", name: "IMDb · Mi catálogo", extra: PAGE },
    { type: "series", id: "imdb_watchlist", name: "IMDb · Mi catálogo", extra: PAGE },
    { type: "movie", id: "imdb_watched", name: "IMDb · Vistas", extra: PAGE },
    { type: "series", id: "imdb_watched", name: "IMDb · Vistas", extra: PAGE },
  ];

  // One "My rating" catalog per type, with a genre filter by score.
  // The options are only the scores that exist for that type, from 10 down to 1.
  for (const type of ["movie", "series"]) {
    const ratingsPresent = [];
    for (let r = 10; r >= 1; r--) {
      if (cache.rated.some((i) => i.type === type && i.rating === r)) {
        ratingsPresent.push(`Puntuación ${r}`);
      }
    }
    if (ratingsPresent.length === 0) continue;
    catalogs.push({
      type,
      id: "imdb_rating",
      name: "IMDb · Mi puntuación",
      extra: [
        { name: "genre", options: ["Todas", ...ratingsPresent], isRequired: false },
        { name: "skip", isRequired: false },
      ],
      genres: ["Todas", ...ratingsPresent], // compat with clients that read 'genres'
    });
  }

  return {
    id: "org.personal.imdb.csv",
    version: "1.2.0",
    name: "Mi IMDb",
    description: "Tu catálogo, vistas y puntuaciones de IMDb desde tus CSV exportados",
    logo: "https://m.media-amazon.com/images/G/01/IMDb/BG_rectangle._CB1509060989_SY230_SX307_AL_.png",
    resources: ["catalog"],
    types: ["movie", "series"],
    idPrefixes: ["tt"],
    catalogs,
  };
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------
const app = express();

// CORS (required by Stremio/Nuvio)
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.get("/manifest.json", (req, res) => res.json(buildManifest()));

function stripJson(s) {
  return s.endsWith(".json") ? s.slice(0, -5) : s;
}

// Parses Stremio's "extra" path segment (e.g. "skip=100" or "genre=x&skip=100")
function parseExtra(raw) {
  const out = {};
  if (!raw) return out;
  for (const pair of stripJson(raw).split("&")) {
    const [k, v] = pair.split("=");
    if (k) out[decodeURIComponent(k)] = decodeURIComponent(v || "");
  }
  return out;
}

const PAGE_SIZE = 100;

function handleCatalog(req, res) {
  const type = req.params.type;
  const id = stripJson(req.params.id);
  const extra = parseExtra(req.params.extra);
  if (req.query.genre) extra.genre = String(req.query.genre);
  const skip = Number(extra.skip) || Number(req.query.skip) || 0;
  const all = buildCatalog(id, type, extra);
  const metas = all.slice(skip, skip + PAGE_SIZE);
  res.json({ metas });
}

app.get("/catalog/:type/:id.json", handleCatalog);
app.get("/catalog/:type/:id/:extra.json", handleCatalog);
// also accept the id without .json in case the router splits it differently
app.get("/catalog/:type/:id", handleCatalog);

app.get("/", (req, res) => {
  const wl = loadWatchlist();
  const rated = loadRated();
  const host = req.headers.host || `localhost:${PORT}`;
  const url = `http://${host}/manifest.json`;
  res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8">
  <title>My IMDb · Addon</title>
  <style>body{font-family:system-ui,Arial;background:#111;color:#eee;max-width:640px;margin:40px auto;padding:0 20px;line-height:1.5}
  code{background:#222;padding:2px 6px;border-radius:4px}a{color:#f5c518}</style></head><body>
  <h1>🎬 My IMDb — Addon</h1>
  <p>Install this URL in Nuvio or Stremio (Addons → paste URL):</p>
  <p><code>${url}</code></p>
  <p>Loaded data:</p>
  <ul>
    <li>Watchlist (catalog): <b>${wl.length}</b> titles</li>
    <li>Rated (watched / ratings): <b>${rated.length}</b> titles</li>
  </ul>
  <p>To update: replace the CSV files in <code>./data</code>. They reload automatically.</p>
  </body></html>`);
});

// LAN IPs so the addon can be installed from a TV
function lanIPs() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(ifaces)) {
    for (const i of ifaces[name] || []) {
      if (i.family === "IPv4" && !i.internal) ips.push(i.address);
    }
  }
  return ips;
}

app.listen(PORT, () => {
  const wl = loadWatchlist();
  const rated = loadRated();
  console.log(`\n🎬 Addon "Mi IMDb" listening on port ${PORT}`);
  console.log(`   Watchlist: ${wl.length} titles · Rated: ${rated.length} titles`);
  console.log(`   Install (local): http://localhost:${PORT}/manifest.json`);
  for (const ip of lanIPs()) {
    console.log(`   Install (LAN/TV): http://${ip}:${PORT}/manifest.json`);
  }
  if (wl.length === 0 && rated.length === 0) {
    console.log(`\n   ⚠️  No CSV files found in ./data. Export your ratings/watchlist from IMDb.`);
  }
  console.log("");
});

# 🎬 My IMDb — Stremio / Nuvio addon

A Stremio/Nuvio addon that serves **your IMDb catalog (watchlist), your watched
titles and your personal ratings** by reading the **CSV files you export from
IMDb**.

No scraping, no unofficial APIs (IMDb blocks both with anti-bot protection).
Instead, it reads the official CSVs that IMDb lets you download. It's the most
reliable approach and works fully offline.

Because Stremio/Nuvio use IMDb IDs (`tt…`) natively, the full metadata
(synopsis, cast, etc.) is resolved by the client through Cinemeta — this addon
only needs to provide the list of IDs, posters and your rating.

---

## Features

- **My catalog** — your IMDb watchlist.
- **Watched** — every title you have rated (most recently rated first).
- **My rating** — a single catalog with:
  - a **genre filter** to jump to a specific score (`All`, `Puntuación 10`, `9`, …), and
  - in the default (`All`) view, **section header cards** that split the grid by
    score (★ 10 → its titles, ★ 9 → its titles, …).
- Works for both **movies** and **series**.
- Catalogs are generated **dynamically** from your data — only the scores you
  actually have are shown.
- Pagination (`skip`) so large groups get a "show more".
- 100% local: your data never leaves your machine.

> The catalog/filter labels are in Spanish (`Mi catálogo`, `Vistas`, `Mi
> puntuación`, `Puntuación N`) to match a Spanish Nuvio UI. Edit `server.js` if
> you want them in another language.

---

## 1. Export your CSVs from IMDb

Sign in to IMDb (web) and:

- **Ratings / watched** → your profile → **Your Ratings** → **⋮ (three dots) /
  Export** → download the ratings CSV.
- **Catalog** → your **Watchlist** → **⋮ / Export** → download the watchlist CSV.

> The ratings CSV contains your **watched** titles and your **rating** (the
> *Your Rating* column). The watchlist CSV is your **catalog** of saved titles.

IMDb exports files with random (UUID) names and localizes the *Title Type*
column to your account language. This addon handles both: it classifies each CSV
by its **columns**, not by its filename, and maps title types in Spanish/English.

## 2. Drop the files in

Put the CSVs into the `data/` folder:

```
imdb-nuvio-addon/
└── data/
    ├── <anything>.csv   # ratings export
    └── <anything>.csv   # watchlist export
```

Filenames don't matter. To **update**, just replace the CSVs — the addon
reloads them automatically (no restart needed).

## 3. Run the addon

```bash
npm install
npm start
```

You'll see something like:

```
🎬 Addon "Mi IMDb" listening on port 7800
   Watchlist: 120 titles · Rated: 540 titles
   Install (local): http://localhost:7800/manifest.json
   Install (LAN/TV): http://192.168.1.40:7800/manifest.json
```

The port is configurable via the `PORT` environment variable.

## 4. Install it in Nuvio / Stremio

- On the same computer: paste `http://localhost:7800/manifest.json` into
  **Addons → Add addon / paste URL**.
- If Nuvio runs on a **TV** (webOS / Tizen), use the **LAN** URL with your PC's
  IP, e.g. `http://192.168.1.40:7800/manifest.json` (the TV and the PC must be
  on the same network, and the PC must stay on with the addon running).

> After changing the addon (e.g. updating the CSVs is fine, but if you change
> the manifest/catalogs) **reinstall** it so the client picks up the new
> structure.

---

## Catalogs

For both **movies** and **series**:

| Catalog               | Source         | Order / behavior                                   |
|-----------------------|----------------|----------------------------------------------------|
| IMDb · Mi catálogo    | watchlist CSV  | most recently added first                          |
| IMDb · Vistas         | ratings CSV    | most recently rated first                          |
| IMDb · Mi puntuación  | ratings CSV    | `All`: grouped by score with header cards; or pick a score in the filter |

Posters come from Metahub and the full detail page is resolved by Cinemeta on
the client (IDs are IMDb `tt…`). In *Vistas* and *Mi puntuación*, your score is
shown in the description (`★ Tu nota IMDb: X/10`).

## Notes / limitations

- A Stremio/Nuvio catalog grid is a **flat list of posters**; there is no native
  concept of full-width section bands. The score "rows" in *Mi puntuación* are
  implemented as **header cards** that open each group — they are visual
  separators only and are not meant to be clickable.
- If a CSV is missing, its catalogs simply return empty (no crash).
- Read-only and local: nothing is uploaded anywhere.

## License

[MIT](LICENSE)

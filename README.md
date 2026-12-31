# Draftwise

A free Dota 2 site for ranked players:

- **Meta by position:** the highest win-rate heroes for positions 1–5 in your rank bracket.
- **Hero pages:** item builds, starting items, skill builds and talents for each role the hero is played in, plus matchups, counter items and example wins and losses with full scoreboards.
- **Draft helper:** enter the enemy picks and get the best heroes for your position against that lineup, from about a million recent ranked games.
- **My hero pool:** enter a Friend ID to see which heroes to keep, which to drop, and which meta heroes to try next (matched to the heroes you already play well).

Data comes from the free [STRATZ API](https://stratz.com/api) (win rates, item and skill builds per position and rank) and the [OpenDota API](https://docs.opendota.com/) (hero data, pictures, matchups, player lookups).

**Setup:** the data build needs a free STRATZ token. Get one at https://stratz.com/api (log in with Steam), then add it to the repository under **Settings → Secrets and variables → Actions → New repository secret**, named `STRATZ_TOKEN`.

## How it works

| File | What it does |
|---|---|
| `index.html`, `style.css`, `app.js` | The website. Plain HTML/CSS/JS, no build step. |
| `scripts/build-data.mjs` | Downloads per-position win rates, item builds, skill builds and talents from STRATZ (plus hero and item data from OpenDota) into `data/meta.json` (~5 min). |
| `scripts/build-matchups.mjs` | Counts hero-vs-hero results in ~1M recent ranked games into `data/matchups.json` (~1 min). |
| `scripts/build-matches.mjs` | Collects recent high-rank games STRATZ has analysed (its hero guides) and files every player's role, KDA, net worth and items by hero, win or loss, into `data/matches.json` (example wins and losses, ~5 min). |
| `scripts/build-lanes.mjs` | Reads how each hero's lane goes against each enemy hero, per role, from STRATZ into `data/lanes.json` (overall lane record, easiest and hardest lane opponents), plus the record against every enemy in `data/lanevs.json` for the "Playing against" section (~2 min). |
| `scripts/build-tips.mjs` | Saves the in-game description of every item and ability the site shows (from OpenDota) into `data/tips.json`, for the hover tooltips (a few seconds). |
| `data/counters.json` | Hand-written counter items by threat (illusions, healing, invisibility…). Edit it to change the draft helper's item advice. |
| `data/meta.json`, `data/matchups.json` | The data snapshots the site reads. |
| `.github/workflows/update-data.yml` | Re-runs the build every day and commits the new data. |

Meta data is built once a day rather than per visitor, so the site stays fast and under OpenDota's free limits. Hero pool analysis calls OpenDota live from the visitor's browser (3 requests per analysis).

## Run it locally

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. (Opening `index.html` directly from disk won't work, because browsers block loading `data/meta.json` from `file://`.)

To refresh the data:

```bash
STRATZ_TOKEN=your-token node scripts/build-data.mjs
node scripts/build-matchups.mjs
STRATZ_TOKEN=your-token node scripts/build-matches.mjs
```

## Put it online for free (GitHub Pages)

1. Create a GitHub repository and push this folder to it.
2. In the repository: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, branch `main`, folder `/ (root)`.
3. Your site will be at `https://<your-username>.github.io/<repo-name>/`.
4. The workflow in **Actions** refreshes the data every day. Run it by hand once from the Actions tab to check it works.

Netlify and Vercel work too: point them at the repo, with no build command and `/` as the publish folder.

## Ideas for version 2

- Draft helper: ally synergy.
- Matchup data for "Try next" suggestions.

# UF admin dashboard (private)

Static dashboard (plain HTML/CSS/JS, no build) for Unseen Faultlines media stats: YouTube, X, Bluesky, Facebook, Instagram.

- `web/` the site (index.html, style.css, app.js, fonts/). It reads `web/data/stats.json`.
- `collector/collect.py` builds stats.json from the existing analytics files (yt_snapshot.py, social_stats.py) plus live Bluesky public API plus X file.
- `refresh.sh` runs the collector (`--yt` re-runs the YouTube snapshot first).
- `data/` and `web/data/` are git-ignored on purpose: this repo is public, so stats and history are never committed. Data is uploaded with the deploy.

## Preview
```
admin/refresh.sh
cd admin/web && python3 -m http.server 8765   # open http://localhost:8765
```

## Going live (not done yet, needs Butch's OK)
1. Cloudflare Pages project `uf-admin` (direct upload of `admin/web`, includes data/stats.json).
2. DNS: admin.unseenfaultlines.com -> the Pages project.
3. Cloudflare Zero Trust > Access > Application for admin.unseenfaultlines.com, policy: allow Butch's email, login by one-time email code (free up to 50 users). Also protect the *.pages.dev address.
4. Daily: run refresh.sh --yt then `wrangler pages deploy web` (box routine; Cloudflare API token limited to Pages edit stored as a secret, never in the repo).

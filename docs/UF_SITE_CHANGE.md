# uf_site.py changes for the Astro site (APPLIED Dec 14, 2026; see automation/tools/uf_site.py)

Today uf_site.py `build()` writes finished HTML (index, episode pages, css, sitemap, robots). With Astro it only has to write one JSON file per public episode. Astro makes the pages, sitemap, robots and Resources page from those files.

## Change 1: replace `build()` with `write_content()`

```python
CONTENT = SITE / "src" / "content" / "episodes"   # SITE is the repo root of the Astro project

def write_content():
    d = load(); CONTENT.mkdir(parents=True, exist_ok=True)
    public = {e["slug"]: e for e in d["episodes"].values() if is_public(e)}
    for p in CONTENT.glob("*.json"):                 # never leave a held/unlisted episode on disk
        if p.stem not in public: p.unlink()
    for slug, e in public.items():
        text = json.dumps(e, indent=1, ensure_ascii=False) + "\n"
        assert not EMAIL_RE.search(text), f"email-like text in {slug}"
        (CONTENT / f"{slug}.json").write_text(text, encoding="utf-8")
    held = [e["title"] for e in d["episodes"].values() if not is_public(e)]
    print(f"wrote {len(public)} episode entries; held (not public yet): {held or 'none'}")
```

- Same fields as today's episodes.json entry (key, video_id, title, slug, privacy, publish_at, published_at, duration_sec, duration_iso, summary, chapters, sources, transcript). `sync()` stays exactly as it is.
- Keep `is_public()` so private/scheduled episodes are never written (they are not migrated either).
- Delete `CSS`, `render_episode()`, and the index/sitemap/robots/.nojekyll code; Astro owns those.
- `add KEY` = `sync([KEY])` then `write_content()` (was `build()`). The CLI word `build` can stay and just call `write_content()`.

## Change 2: `publish()`

- Same git add/commit/push, but first run `npm ci && npm run build` in the site folder and skip the push if it fails (a bad episode can't break the live site).
- Commit message can stay "Update episode pages".

## Change 3: deploy step (one-time, at swap time, after E14)

- GitHub Pages must change from "Deploy from branch" to "GitHub Actions" (workflow in .github/workflows/deploy.yml in this branch), or the site moves to Cloudflare Pages (build: `npm run build`, output: `dist`).
- `public/CNAME` already holds unseenfaultlines.com, so the domain keeps working.

## Not needed

- No change to `cname`, `sync`, `uf_desc`, the YouTube calls, or the captions/transcript code.
- Resources page needs nothing from uf_site: it is built from each episode's `sources` list plus `src/data/resources.json` (names/groups for known sites; unknown sites show up under "Other sources").

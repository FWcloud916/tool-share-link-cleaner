# tool-share-link-cleaner — Progress

> **Last session:** 2026-12-24 · short-link host matching fix + GA4 with consent + hidden ad slot · tests: passing (29 core + 20 worker, run this session)

## Now (WIP = 1)

none — P0–P4 are complete and verified; the browser-extension phase (P5) has not
started, so there is no active work unit.

## Feature list

| # | Behavior | Verify with | State |
|---|---|---|---|
| 1 | `core`: parse a pasted URL, apply rules-table precedence (`keep` > `domains` > `global`), strip tracking params | `pnpm -C packages/core test` | passing |
| 2 | Worker: resolve `/share/`, `/t/`, and other short-link redirects to canonical URL via the non-browser-UA 302 fast path, re-validating SSRF safety on every hop, hop-limited, rate-limited | `pnpm -C worker test` | passing |
| 3 | `apps/web`: paste → clean → render immediately → resolve if needed → clean again → render, with copy button and graceful degrade when the Worker is unavailable | manual browser check (no automated suite; see AGENTS.md) | passing |
| 4 | `apps/web`: custom-param builder (reverse-add UTM etc.) + per-device rules-table editor, `localStorage`-only, never sent to the Worker | manual browser check (no automated suite; see AGENTS.md) | passing |
| 5 | Browser extension: MV3, `declarativeNetRequest` session-rule UA rewrite scoped to `/share/`, `optional_host_permissions` granted per-origin on first use, four entry points (context menu on link, context menu on page, popup, content script) | TBD — no extension code exists yet | not_started |

## Done

- P0 — minimal Worker deployed; confirmed Cloudflare's egress gets the non-browser 302
  fast path (link-cleaner-plan.md §2, §11 "待驗 A" resolved)
- P1 — `packages/core`: parser + rules + cleaner, pure functions, 26 unit tests
- P2 — Worker hardened: SSRF re-checked per hop (not just entry URL), hop limit, 5s
  timeout, per-IP rate limit, no upstream response body returned, no request logging
- P3 — `apps/web` static UI: paste → resolve → clean → copy, with skeleton/success/
  failure/degraded states (link-cleaner-plan.md §10)
- P4 — custom-param builder + rules-table editor UI in `apps/web`
- Deployment — live at https://link-cleaner.imfw.dev (custom domain, workers.dev
  disabled); GitHub repo `FWcloud916/tool-share-link-cleaner`; GitHub Actions deploy
  workflow exists but its Cloudflare account token still needs account-level
  `Workers Scripts: Edit` (zone-scoped token failed with auth error 10000)
- SEO P1+P2 (2026-07-30) — meta/OG/canonical tags, JSON-LD (WebApplication +
  FAQPage), `robots.txt` + `sitemap.xml` + `og-image.png` in `apps/web/public/`,
  `X-Robots-Tag: noindex` on all `/api/*` responses (worker test #20), on-page
  content sections (運作原理 + 4-item FAQ + footer with GitHub link); SEO P3
  (Search Console verification) is a manual dashboard step, not started
- 2026-12-24 — `needsResolve` now matches hostnames (substring match sent e.g.
  microsoft.com and reddit.com to the Worker); GA4 loaded only after consent, with no
  pasted data; `ad-slot` placeholder stays `hidden` until AdSense approval. Zone
  Redirect Rule sends `http://link-cleaner.imfw.dev` to `https`

All four are documented in [docs/project-overview.md](docs/project-overview.md) and
[docs/domain-models.md](docs/domain-models.md) (both last updated 2026-07-30, same day
as this file).

## Blockers

none

## Next steps

1. P5 — browser extension MVP: MV3 manifest, `declarativeNetRequestWithHostAccess`
   session-rule UA rewrite for the `/share/` path, `optional_host_permissions` requested
   per-origin at first use (not at install) — the two P0 entry points are the link and
   page context-menu items ("copy clean link") (link-cleaner-plan.md §9.1–§9.4, §11 P5)
2. P5 continuation — popup entry point (P1 priority: manual paste + custom params) and
   content-script entry point (P2 priority: intercepts platform share buttons in place;
   DOM-dependent, must ship independently toggle-able) (link-cleaner-plan.md §9.4)
3. P6 — Chrome Web Store submission (store copy must proactively disclose the UA
   rewrite: scope, purpose, no third-party-bot impersonation — §9.5), then Firefox port
   via `webextension-polyfill` once Chrome is stable (link-cleaner-plan.md §9.5, §11)

## Decision log

- 2026-07-30 — Mainline resolution stays static page + Cloudflare Worker; the browser
  extension is demoted to a second-phase UX enhancement, not required for core value —
  rationale in link-cleaner-plan.md §4 "為什麼擴充反而變難" and §5 "建議路線"
- 2026-07-30 — PROGRESS.md bootstrapped after P0–P4 already shipped across multiple
  sessions/agents, to give future sessions a single resumable state file instead of
  chat history — no architectural rationale beyond this file itself

# tool-share-link-cleaner (Link Cleaner)

Resolves platform "share link" redirects (e.g. Threads' `/share/xxx` short links) to
their canonical URL and strips tracking query parameters — without an account system,
history sync, or crawling.

## What it does

- Restores a canonical URL from a platform share-link redirect (e.g.
  `https://www.threads.com/share/BAOPP3LlAR/` → `https://www.threads.com/@user/post/...`)
- Strips tracking query parameters after resolution, using a rules table with
  global / per-domain / per-domain-keep precedence (the same key, e.g. `t`, can be
  tracking on one domain and load-bearing — a YouTube timestamp — on another)
- Reverse direction: stamp your own custom params (e.g. UTM tags) back onto an
  already-cleaned URL, via `buildWithCustomParams()` (`packages/core/src/builder.ts`)
  and the web UI's "自訂參數" card
- A web UI (`apps/web/`) that runs the parse/clean pipeline client-side and calls the
  Worker only for redirect resolution, with a persistent per-device rules overlay
  (localStorage) for adding/removing tracking-param rules without redeploying

Not in scope: accounts, cloud history sync, batch crawling, or storing the URLs users
paste. See [link-cleaner-plan.md](link-cleaner-plan.md) §1 for the full rationale.

## Quickstart

### Prerequisites

- Node >= 22.19.0 (`package.json` `engines`)
- pnpm 11.8.0 (pinned via `packageManager`; this repo verified against Node v24.13.0 / pnpm 11.8.0)

### Setup

```bash
pnpm install
```

### Run

```bash
pnpm -C worker dev     # single-Worker dev server: /api/resolve + static assets from apps/web/dist
pnpm -C apps/web dev   # Vite dev server for the web UI; proxies /api/* to localhost:8787 (vite.config.ts)
```

`pnpm -C worker dev` starts the Worker locally (it runs `wrangler types` first via its
`pretest`/`dev`/`deploy` scripts, regenerating the gitignored `worker/worker-configuration.d.ts`
— the source of the `Env` type, not a hand-rolled interface). `GET /api/resolve?u=<url>`
resolves redirects with SSRF guardrails, per-hop safety re-checks, rate limiting, and an
isolate-local cache (see
[docs/project-overview.md §6](docs/project-overview.md#6-api--interface-structure)).
Every other path falls through to `env.ASSETS.fetch()`, serving `apps/web/dist` — a real
Vite build output now that `apps/web` is scaffolded; run `pnpm -C apps/web build` before
`pnpm -C worker deploy` so `dist` is current (no root-level script chains the two yet).
For day-to-day UI development, `pnpm -C apps/web dev` is faster (hot reload) and proxies
API calls to a separately running `pnpm -C worker dev`.

### Test

```bash
pnpm -C packages/core test   # 26 tests: parser, rules precedence, cleaner, custom-param builder
pnpm -C worker test          # 19 tests: safety (SSRF), resolver, /api/resolve handler
```

`apps/web` has no automated test suite (no test script in `apps/web/package.json`) — it
was verified manually end-to-end in a real browser, including a 375×812 mobile viewport,
dark mode (`prefers-color-scheme`), and the Worker-unavailable degraded path.

## Project structure

```
packages/core/   Pure-function library (parser, rules, cleaner, custom-param builder) — zero DOM/network deps
worker/          Cloudflare Worker — /api/resolve (SSRF-safe redirect resolver, rate limit, cache) + static asset serving
apps/web/        Vanilla TS + Vite static site — paste/clean/resolve UI + localStorage rules overlay editor
wrangler.jsonc   Worker deploy config (repo root)
link-cleaner-plan.md   Original planning doc — background, tested redirect behavior, rationale
```

See [docs/project-overview.md §4](docs/project-overview.md#4-directory-structure) for
the annotated version.

## Privacy and safety trade-offs (read before deploying)

This project has three deliberate, non-obvious trade-offs — see
[docs/project-overview.md §9](docs/project-overview.md#9-database--data-stores) for the
full explanation:

1. The Worker necessarily sees every URL a user pastes, in order to follow its
   redirect. Mitigation: it never logs requests, and the code is open source.
2. No *server-side* persistent storage anywhere. The in-memory resolved-link cache
   (`worker/src/cache.ts`) lives only inside a single Worker isolate — never
   Cloudflare KV or any other durable store — specifically so that not even a hash of
   a pasted URL is retained. (`apps/web`'s rules-overlay editor does write to the
   browser's own `localStorage` — per-device only, never sent to the server; see §9.)
3. Known limitation: Cloudflare Workers cannot pre-resolve DNS before connecting, so
   header-based SSRF checks alone don't fully close DNS-rebinding. The mitigation is
   that the resolver only ever returns the upstream `Location` header, never the
   upstream response body.

## Documentation

| Doc | What it covers |
|---|---|
| [docs/project-overview.md](docs/project-overview.md) | Architecture, directory map, current vs. planned API contract, environments |
| [docs/domain-models.md](docs/domain-models.md) | `core` package's types and business mechanisms (rules precedence, parse/clean/build pipeline), the Worker's resolution/SSRF-safety mechanism, and `apps/web`'s client-side orchestration + localStorage rules overlay |
| [AGENTS.md](AGENTS.md) | Routing guide for AI coding agents working in this repo |
| [link-cleaner-plan.md](link-cleaner-plan.md) | Original planning doc (v0.2) — background, tested redirect behavior, architecture rationale |

## License

Not yet specified — no `LICENSE` file exists in this repository.

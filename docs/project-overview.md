# tool-share-link-cleaner — Project Overview

> **Type:** Explanation
> **Audience:** Developers, AI assistants, and any tooling that needs project context
> **Last updated:** 2026-07-30
>
> Architecture, directory map, API surface, and environments for the link-cleaner
> monorepo (`packages/core`, `worker`, `apps/web`, all implemented). Related docs:
> [domain-models.md](domain-models.md).

---

## 1. Purpose

### 1.1 Core Responsibilities

Turn a pasted platform "share link" (which usually hides a redirect and layers of
tracking parameters) into a clean, canonical URL, entirely without accounts, cloud
history sync, or crawling. Concretely: resolve the redirect to find the canonical
target, then strip tracking query parameters from it. See
[link-cleaner-plan.md](../link-cleaner-plan.md) §1–2 for the background and the
Threads redirect behavior this project was built around.

### 1.2 Relationship with Other Systems

This project has no fixed third-party integrations. At runtime, the Worker's resolver
issues an HTTP request to whatever host the user's pasted URL points at (an arbitrary
upstream, not a pre-registered partner API) purely to read its `Location` redirect
header. See §8.

### 1.3 Deprecated / Retired or Not-Yet-Enabled Features

- The original P0 gate-probe Worker (a minimal single-file `/api/resolve` with no
  safety checks) has been **fully replaced**, as its own header comment said it would
  be once the egress-IP gate passed. Worker safety checks, hop-limit handling, rate
  limiting, and the in-memory cache described in the original P2 plan are now
  implemented — see §6 and §9.
- As of this update, all three planned surfaces are implemented: `packages/core`
  (including the custom-param builder), `worker`, and `apps/web` (including its
  rules-table editor UI). Nothing in the original implementation plan remains
  unbuilt; the only forward-looking item mentioned in the source planning doc is a
  possible future browser extension sharing `packages/core` (link-cleaner-plan.md
  §7), which has no code or scaffold in this repo.

## 2. Tech Stack

This is a pnpm workspace monorepo (`pnpm-workspace.yaml`: `packages/*`, `apps/*`,
`worker`) with no single primary stack — all three surfaces (`packages/core`, `worker`,
`apps/web`) are now implemented.

| Surface | Stack | Evidence |
|---|---|---|
| Workspace root | pnpm 11.8.0 (pinned via `packageManager`), Node >= 20 (`engines`) | `package.json` |
| `packages/core` | TypeScript (strict, ES2022 target, ESNext modules, Bundler resolution, `resolveJsonModule`), zero runtime dependencies, vitest ^4.1.0 for tests | `packages/core/package.json`, `packages/core/tsconfig.json` |
| `worker` | Cloudflare Workers via `wrangler` ^4.115.0 (installed: 4.115.0, confirmed with `wrangler --version`), `nodejs_compat` compatibility flag, `compatibility_date: 2026-07-16`; test runner `vitest` ^4.1.0 + `@cloudflare/vitest-pool-workers` ^0.19.0, configured via `cloudflareTest` passed into `defineConfig({ plugins: [...] })` (`worker/vitest.config.ts`) — note for anyone recalling an older API: this is a newer `@cloudflare/vitest-pool-workers` major than the earlier `defineWorkersConfig` shape; runs tests inside a real `workerd` instance rather than mocking it; type defs from `@cloudflare/workers-types` ^5.20260730.1 plus the ambient `Env` type generated into the gitignored `worker/worker-configuration.d.ts` by `wrangler types` (run via the package's `pretest`/`dev`/`deploy` scripts — `pnpm -C worker types` to run it standalone); depends on `@link-cleaner/core` as a `workspace:*` dependency | `worker/package.json`, `worker/tsconfig.json`, `worker/vitest.config.ts`, `worker/src/index.ts` header comment |
| `apps/web` | Vanilla TypeScript (no framework) + Vite ^8.1.5, TypeScript ^7.0.2 (devDependency only — `tsc` is not run as a build step; Vite handles transpilation), same-origin with the Worker in production via the `assets` binding; `vite dev` proxies `/api/*` to `http://localhost:8787` (`apps/web/vite.config.ts`) for local development against a real `wrangler dev`; depends on `@link-cleaner/core` as a `workspace:*` dependency; no test runner configured | `apps/web/package.json`, `apps/web/vite.config.ts`, `apps/web/tsconfig.json` |

No ESLint/Prettier/Biome config exists anywhere in the repo (checked at root,
`packages/core/`, `worker/`, `apps/web/`) — see `docs/coding-style.md` module skip in
the bootstrap report for this doc set.

## 3. Architecture Overview

A single Cloudflare Worker serves both the static site (via the `assets` binding /
`env.ASSETS.fetch()`) and the `/api/resolve` endpoint, same-origin — no separate Pages
deploy, no CORS layer. Cleaning and param-building run client-side in the browser
(`apps/web`, using `packages/core`); the Worker's job is the one thing the browser's
CORS sandbox can't do: reading a cross-origin redirect's `Location` header, with
SSRF-conscious safety checks around it.

```
apps/web (src/main.ts, browser)                Worker (worker/src/index.ts)
  parseInput() → clean() → render immediately
      │
      ├─ needsResolve()? no ──▶ done
      │
      └─ yes ──same-origin GET /api/resolve?u=…──▶ handleResolve()
                                                       ├─ RESOLVE_LIMITER.limit() — 429 if rate-limited
                                                       ├─ parseSafeUrl() — 400 if invalid/unsafe
                                                       ├─ ResolveCache.get() — return cached ResolveResult if hit
                                                       └─ resolveRedirects() — follow redirects (safety.ts re-checked per hop)
      ◀── ResolveResult { final, hops, method, error? } ──┘
      │
      clean(final) again → render
                                        any other path (not /api/*) → env.ASSETS.fetch(req)
                                        (apps/web/dist, single-page-application fallback)
```

A confirmed `WorkerUnavailableError` (network failure, malformed response, or an
unexpected HTTP status — `apps/web/src/resolver.ts`) flips `apps/web` into a degraded,
client-only-cleaning mode for the rest of the session: a persistent banner appears and
every subsequent submission skips the resolve step rather than retrying and failing
repeatedly. A single link that simply fails to resolve (400/429/502 with a JSON body)
is a normal, expected outcome and does **not** trigger this — only an unreachable/
broken API does.

**Current state**: `wrangler.jsonc` configures the `assets` binding (`directory:
./apps/web/dist`, `binding: ASSETS`, `not_found_handling: single-page-application`,
`run_worker_first: ["/api/*"]`) and a `ratelimits` binding (`RESOLVE_LIMITER`, 30
requests / 60s, keyed by `cf-connecting-ip`). `worker/src/index.ts` implements the full
routing shown above. `apps/web/dist` is a real Vite build output (`pnpm -C apps/web
build`) — no longer a placeholder; it must be rebuilt before `pnpm -C worker deploy`
since nothing chains the two automatically (no root-level orchestration script).

### Key Principles

- `packages/core` MUST remain pure — zero DOM and zero network dependencies — so the
  Worker, `apps/web`, and (per the original plan) a future browser extension never
  grow divergent cleaning logic (link-cleaner-plan.md §5). Confirmed by dependency
  shape today: both `worker` and `apps/web` depend on `@link-cleaner/core` as a
  `workspace:*` dependency, not the other way around.
- `resolve` then `clean` MUST be chained, never treated as alternatives: a resolved
  redirect target (e.g. Threads' canonical post URL) carries its own tracking params
  (`xmt`, `slof`), so cleaning has to run again after resolution
  (link-cleaner-plan.md §6 pipeline diagram). Implemented end-to-end in
  `apps/web/src/main.ts`'s `handleInput()`: clean the pasted URL and render
  immediately (fast, no network wait) → resolve via `/api/resolve` only if
  `needsResolve()` says so → clean the resolved URL again → re-render.
- `apps/web`'s custom-params builder (`buildWithCustomParams()`,
  `packages/core/src/builder.ts`) always operates on the already-cleaned URL, never
  the raw input — it's a separate, later step from cleaning, using `set` (overwrite)
  semantics so re-adding the same key doesn't duplicate it.
- The Worker's resolver builds a fresh `Headers` object per upstream request and never
  forwards the caller's request headers — this avoids leaking the end user's own
  UA/IP-adjacent information to the third-party host being resolved
  (`worker/src/resolver.ts`).
- The resolver returns only redirect metadata (`final`/`hops`/`method`/`error`) —
  never the upstream response body. This is a deliberate SSRF damage-control measure
  as much as a privacy one; see §9.
- Every hop of a redirect chain is safety-checked, not just the entry URL — a public
  URL that redirects to a private/metadata address mid-chain is the standard SSRF
  bypass (`worker/src/resolver.ts`, `worker/src/safety.ts`).
- No request logging in the Worker (`wrangler.jsonc` `observability.enabled: false`,
  with an inline comment marking it deliberate) — see §9 for the full privacy
  rationale.

## 4. Directory Structure

```
.
├── link-cleaner-plan.md      # Original planning doc (v0.2) — background, tested redirect behavior, rationale
├── package.json              # Workspace root: name, engines (Node >=20), packageManager (pnpm 11.8.0)
├── pnpm-workspace.yaml       # Workspace globs: packages/*, apps/*, worker
├── pnpm-lock.yaml
├── wrangler.jsonc            # Worker deploy config: name, main entry, compatibility flags, observability off
├── packages/
│   └── core/                 # Pure-function library — zero DOM/network deps
│       ├── src/
│       │   ├── index.ts             # Barrel export (types, parser, rules, cleaner, builder)
│       │   ├── types.ts             # Shared contracts: ResolveResult, CleanResult, Resolver, RulesTable, ParsedInput
│       │   ├── parser.ts            # Tolerant string -> URL parsing
│       │   ├── rules.ts             # Rules-table loading/merging, registrable-domain reduction
│       │   ├── cleaner.ts           # Applies rules, normalizes host/trailing-slash, canonicalizes hosts
│       │   ├── builder.ts           # buildWithCustomParams(): reverse of clean() — stamps custom key/value params on
│       │   └── rules.default.json   # Bundled default rules table
│       ├── test/                    # vitest suite — 26 passing tests (incl. builder.test.ts)
│       ├── package.json
│       ├── tsconfig.json
│       └── vitest.config.ts
├── worker/
│   ├── src/
│   │   ├── index.ts           # Routes /api/resolve vs. env.ASSETS.fetch(); rate limit + cache + resolve orchestration
│   │   ├── resolver.ts        # resolveRedirects(): hop-following loop, re-checks safety per hop, 5s/hop timeout
│   │   ├── safety.ts          # isSafeUrl()/parseSafeUrl(): SSRF blocklist (private IPv4/IPv6 ranges, localhost, .internal/.local)
│   │   └── cache.ts           # ResolveCache: isolate-local Map, TTL 1h, cap 500, LRU-ish eviction
│   ├── test/                  # vitest-pool-workers suite — 19 passing tests (safety, resolver, handler)
│   │   ├── index.test.ts
│   │   ├── resolver.test.ts
│   │   └── safety.test.ts
│   ├── worker-configuration.d.ts  # Gitignored; regenerated by `wrangler types` — source of the ambient Env type
│   ├── package.json           # dev / deploy / deploy:gate / test / types scripts
│   ├── tsconfig.json
│   └── vitest.config.ts       # cloudflareTest plugin (@cloudflare/vitest-pool-workers ^0.19), points at ../wrangler.jsonc
└── apps/
    └── web/
        ├── index.html          # Single page shell: input textarea, output cards, rules-editor <details>
        ├── src/
        │   ├── main.ts         # Orchestration: paste → parse → clean → render → resolve if needed → clean → render
        │   ├── dom.ts          # DOM helpers: element lookup, HTML-escaping, rendering, copy-button wiring
        │   ├── resolver.ts     # Client fetch wrapper for /api/resolve; distinguishes per-link failure from WorkerUnavailableError
        │   ├── rules-store.ts  # localStorage-backed rules overlay: getOverlay/addOverlayParams/removeOverlayParam/resetOverlay/loadEffectiveRules
        │   └── style.css       # Layout, cards, banner, dark mode via prefers-color-scheme
        ├── dist/               # Vite build output (gitignored); wrangler.jsonc's assets.directory points here
        ├── package.json        # dev / build / preview scripts
        ├── tsconfig.json       # DOM lib, strict, noEmit (Vite handles the actual build)
        └── vite.config.ts      # dev-time /api proxy → localhost:8787; build.outDir "dist"
```

## 5. Domain Models (High-Level)

`packages/core` defines the shared contracts (`ResolveResult`, `CleanResult`,
`Resolver`, `RulesTable`, `ParsedInput`, `CustomParam`) used by both the worker and the
web UI (`apps/web`), plus the rules-table precedence mechanism that decides which
query params get stripped. Full detail, including the ASCII pipeline diagram and the
`keep` > `domains` > `global` precedence rule, lives in
[domain-models.md](domain-models.md).

### Core Entity Relationships

```
string (pasted input) ──parseInput()──▶ ParsedInput { url, recovered }
                                              │
                                              ▼
                                        needsResolve()? ──yes──▶ Resolver.resolve() ──▶ ResolveResult
                                              │                                              │
                                              └───────────────────no────────────────────────┘
                                                                    │
                                                                    ▼
                                                              clean(url, RulesTable) ──▶ CleanResult
                                                                    │
                                                                    ▼ (optional, apps/web only)
                                                    buildWithCustomParams(cleaned, CustomParam[]) ──▶ string
```

## 6. API / Interface Structure

### `packages/core` — exported functions (`src/index.ts` barrel)

| Export | Purpose |
|---|---|
| `parseInput(raw: string): ParsedInput` | Tolerant string → `URL` parsing; throws `ParseError` if no URL is found |
| `DEFAULT_RULES: RulesTable` | Bundled default rules table (`rules.default.json`) |
| `mergeRules(base, overlay)` | Union-merges a user overlay onto the bundled defaults |
| `registrableDomain(hostname): string` | Reduces a hostname to its 2-label registrable domain for rule lookups |
| `needsResolve(url, rules): boolean` | Whether a URL matches a `resolveNeeded` marker |
| `clean(input: URL, rules: RulesTable): CleanResult` | Strips tracking params, normalizes, canonicalizes |
| `buildWithCustomParams(input: URL \| string, custom: CustomParam[]): string` | Reverse of `clean()` — stamps user-chosen key/value pairs onto an already-cleaned URL, using `set` (overwrite, not duplicate) semantics on a repeated key |

### Worker — `GET /api/resolve?u=<encoded>` (`worker/src/index.ts` `handleResolve()`)

```
→ 200 { final, hops, method: "redirect" | "direct" }
→ 200 (cache hit — same shape, served from ResolveCache without re-fetching upstream)
→ 400 { error: "invalid_url" }        missing `u`, unparseable, or fails isSafeUrl()
→ 429 { error: "rate_limited" }       RESOLVE_LIMITER (30 req / 60s per cf-connecting-ip)
→ 502 { final, hops, method: "failed", error: "..." }   see resolveRedirects() failure modes below
```

Request handling order: rate-limit check → parse + safety-check `u` → cache lookup →
`resolveRedirects()` → cache the result (successes only — failures are never cached,
so an upstream hiccup doesn't stick around for the cache's 1-hour TTL).

`resolveRedirects()` (`worker/src/resolver.ts`) follows redirects with
`fetch(current, { redirect: "manual" })` — reading only the response header, never
downloading the target page's body — using a fixed, honest User-Agent
(`link-cleaner/0.1 (+https://github.com/imfw/tool-share-link-cleaner)`) and a fresh
`Headers` object per hop (the caller's own request headers are never forwarded). Hop
limit 5, 5-second timeout per hop. `error` values: `blocked_url` (a hop's target
failed `isSafeUrl()` — checked on **every** hop, not just the entry URL, since a
redirect chain that starts public and pivots to a private address mid-chain is the
standard SSRF bypass), `upstream_failed` (the `fetch()` itself threw/timed out),
`invalid_redirect_target` (a `Location` header that doesn't parse as a URL),
`hop_limit_exceeded`.

`isSafeUrl()` (`worker/src/safety.ts`) rejects: non-`http(s)` schemes; `localhost` and
`*.localhost`/`*.internal`/`*.local` suffixes; IPv4 literals in RFC 1918 private
ranges, loopback (`127.0.0.0/8`), link-local incl. the `169.254.169.254` cloud
metadata address, CGNAT, multicast/reserved, and `0.0.0.0/8`; IPv6 loopback (`::1`),
unspecified (`::`), unique-local (`fc00::/7`), link-local (`fe80::/10`), and
IPv4-mapped IPv6 addresses (recursing into the IPv4 check). Documented known gap (its
own header comment, echoed in §9): Workers can't resolve DNS ahead of `fetch()`, so a
hostname that resolves differently at check-time vs. connect-time (DNS rebinding)
isn't caught here — the mitigation is architectural (never return the response body),
not a check that can be strengthened away.

### Worker — all other paths

Fall through to `env.ASSETS.fetch(req)`, serving `apps/web/dist` as a single-page
application (`wrangler.jsonc` `assets.not_found_handling`). `run_worker_first: ["/api/*"]`
ensures `/api/resolve` is never shadowed by asset routing. `apps/web/dist` is a real
Vite build output — see §3.

### `apps/web` — client-side surface (no server routes of its own)

`apps/web` has no server/API surface — it's a static SPA that calls the Worker's one
endpoint. Its internal structure (`apps/web/src/`):

| File | Purpose |
|---|---|
| `main.ts` | Orchestration/event wiring: debounced textarea input (250ms) → `parseInput()` → `clean()` → render → `needsResolve()`? → `resolveViaApi()` → `clean()` again → render. Also wires the custom-params builder and the rules-editor `<details>` panel. |
| `dom.ts` | `els` (typed `getElementById` lookups, throws if an id is missing from `index.html`), HTML-escaping, all render/show/hide functions, copy-button wiring (Clipboard API). |
| `resolver.ts` | `resolveViaApi(url): Promise<ResolveResult>` — thin `fetch()` wrapper around `GET /api/resolve`; throws `WorkerUnavailableError` for a network error, a malformed 200 body, or any HTTP status outside `{200, 400, 429, 502}`. A recognized error status (400/429/502 with a JSON `error` field) instead resolves to a normal `ResolveResult` with `method: "failed"` — this is the line between "this link didn't resolve" and "the Worker itself is unusable." |
| `rules-store.ts` | `localStorage`-backed rules overlay (key `link-cleaner:rules-overlay`, a `Partial<RulesTable>` of just `domains`/`keep`): `getOverlay()`, `addOverlayParams(kind, domain, params)`, `removeOverlayParam(kind, domain, param)`, `resetOverlay()`, `loadEffectiveRules()` (= `mergeRules(DEFAULT_RULES, getOverlay())`). Corrupt/unparseable stored JSON falls back to an empty overlay rather than throwing. |
| `style.css` | Layout for the input area, three output cards, the rules-editor panel, the Worker-unavailable banner; dark mode via `prefers-color-scheme`. |

UI surface (`index.html`): a paste textarea; three output cards — original (struck-
through removed params), cleaned/primary (with a copy button), and a collapsible
custom-params builder (add key/value chips, live preview, copy) — plus an always-
present, separately collapsible "規則表設定（進階）" (rules editor) section below the
input, where a user can add per-domain "strip this param" (`domains`) or "never strip
this param" (`keep`) rules that persist to `localStorage` and immediately re-apply to
whatever's currently in the input box.

## 7. Background Jobs & Scheduled Tasks

N/A — no queues, schedulers, or cron configuration exist anywhere in this repo.

## 8. External Service Integrations

No fixed third-party SDKs or partner APIs. The Worker's resolver performs an outbound
`fetch()` to whatever host the caller's `u` parameter points at, identifying itself
with an honest custom User-Agent rather than impersonating a browser or another bot
(`worker/src/resolver.ts`; rationale in link-cleaner-plan.md §8.2). Cloudflare Workers
is the deployment platform, not an "integration" — see §10, including its native
`ratelimits` binding (used, not a third-party rate-limiting service).

Internally, `worker` depends on `@link-cleaner/core` as a `workspace:*` dependency
(`worker/package.json`) — currently only for the `ResolveResult` type shape
(`worker/src/resolver.ts`, `worker/src/cache.ts`); the Worker does not call `core`'s
`clean()`/`parseInput()` functions itself — that's `apps/web`'s job. `apps/web` also
depends on `@link-cleaner/core` as a `workspace:*` dependency
(`apps/web/package.json`), and is the one consumer that actually calls
`parseInput()`/`clean()`/`needsResolve()`/`buildWithCustomParams()` at runtime
(`apps/web/src/main.ts`).

## 9. Database / Data Stores

**N/A on the server — by explicit design.** No *server-side* persistent storage exists
anywhere in this project, and this is a deliberate privacy commitment rather than an
oversight. The one exception is entirely client-side: `apps/web`'s rules-overlay editor
(`apps/web/src/rules-store.ts`) writes a user's custom "strip this param"/"never strip
this param" rules to the browser's own `localStorage`, under the key
`link-cleaner:rules-overlay` — per-device, never uploaded to the Worker or anywhere
else, and structurally incapable of leaking a pasted URL (it stores rule definitions,
never URLs). Four trade-offs are worth stating plainly (see also the README's Privacy
section):

1. **The Worker necessarily sees every URL a user pastes** — it has to, in order to
   follow the redirect and read the `Location` header. This can't be avoided
   structurally under the "static page + Worker" architecture (link-cleaner-plan.md
   §5, "隱私上的取捨"). Mitigation: the Worker never logs requests
   (`wrangler.jsonc` `observability.enabled: false`, deliberately) and the code is
   open source and auditable.
2. **No server-side persistent storage anywhere, including the resolved-link cache.** The cache
   (`worker/src/cache.ts` `ResolveCache`) is a plain in-memory `Map` inside a single
   Worker isolate — TTL 1 hour, capped at 500 entries, evicting the oldest/least-
   recently-touched entry first — never Cloudflare KV, D1, or any other durable
   store. This is explicitly *not* the design in link-cleaner-plan.md §8.4 (which
   proposed KV keyed on `sha256(url)`); the implementation plan supersedes it
   specifically so that not even a hash of a pasted URL is ever retained. The cost is
   stated honestly in the cache's own file comment: it only survives within one
   isolate's lifetime and is lost on cold start — it dampens "the same link pasted
   twice in a row," not global load. Only successful resolutions are cached
   (`worker/src/index.ts` `handleResolve()`) — a `502` failure is never cached, so an
   upstream hiccup can't stick around for the TTL.
3. **Known limitation: DNS-rebinding SSRF isn't fully closed.** Cloudflare Workers
   cannot pre-resolve DNS before connecting, so a host-literal/header-based safety
   check (`worker/src/safety.ts` `isSafeUrl()`, blocking `127.0.0.1`, private ranges,
   `.internal`/`.local`, etc.) cannot by itself guarantee the address `fetch()`
   actually connects to is the one that was checked — a DNS-rebinding attacker could
   have the hostname resolve differently between check-time and connect-time. The
   mitigation is architectural rather than a check that can be strengthened away: the
   resolver only ever returns the upstream `Location` header value (via `hops`/
   `final`), never the upstream response body — so even a successful SSRF probe
   against an internal address yields the attacker nothing but a redirect-target
   string.
4. **The one persistent store in the whole system is client-local, and holds rules,
   never URLs.** `apps/web`'s rules-overlay `localStorage` entry (point above) is the
   only thing in this project that survives across sessions. It never touches the
   Worker, never appears in a request, and is scoped to a single browser profile —
   clearing site data resets it via `resetOverlay()`'s same mechanism (removing the
   `localStorage` key).

Unlike the original P0 gate probe, all three server-side mitigations above are now
implemented in the shipped code: `isSafeUrl()` is re-checked on every hop of the
redirect loop, not only the entry URL (`worker/src/resolver.ts`); the cache is the
isolate-local `Map` described in point 2; and no request is ever logged
(`wrangler.jsonc` `observability.enabled: false`).

## 10. Environments & Deployment

### Environments

`wrangler.jsonc` defines no `env` blocks — there is a single, unnamed Worker
environment (`name: "link-cleaner"`). No `.env`, `.env.example`, or `.dev.vars` files
exist in the repo.

### Deployment Pipeline

No CI/CD configuration exists in this repo (no `.github/workflows/` or equivalent
found). Deployment today is manual via `wrangler`, through the scripts in
`worker/package.json` (each of `dev`/`deploy`/`deploy:gate`/`pretest` first runs
`pnpm types`, i.e. `wrangler types --config ../wrangler.jsonc`, regenerating the
gitignored `worker-configuration.d.ts` so the `Env` type can never silently drift from
`wrangler.jsonc`'s bindings):

```bash
pnpm -C apps/web build         # vite build → apps/web/dist — run first; not chained automatically
pnpm -C worker dev             # pnpm types && wrangler dev --config ../wrangler.jsonc — local development
pnpm -C worker deploy          # pnpm types && wrangler deploy --config ../wrangler.jsonc
pnpm -C worker deploy:gate     # pnpm types && wrangler deploy --config ../wrangler.jsonc --temporary
pnpm -C worker test            # pnpm types (pretest) && vitest run (via @cloudflare/vitest-pool-workers) — 19 tests
```

Note the `apps/web build` step is manual and not wired into any of the `worker`
scripts — deploying the Worker without rebuilding `apps/web/dist` first will deploy a
stale UI.

`deploy:gate` (`wrangler deploy --temporary`) was used once to validate the P0 gate:
confirming that Cloudflare's Worker egress IP receives the same fast-path `302` a home
IP gets when hitting a Threads `/share/` link (link-cleaner-plan.md §2.4 item A) —
this was the single biggest technical risk in the original plan, and per the current
session's context it is now confirmed working.

### Configuration Hierarchy

A single root-level `wrangler.jsonc` is the entire configuration surface today:
`name`, `main: worker/src/index.ts`, `compatibility_date: 2026-07-16`,
`compatibility_flags: ["nodejs_compat"]`, `observability.enabled: false` (inline
comment marking it deliberate for privacy — see §9), an `assets` block (`directory:
./apps/web/dist`, `binding: ASSETS`, `not_found_handling: single-page-application`,
`run_worker_first: ["/api/*"]`), and a `ratelimits` block (`RESOLVE_LIMITER`, simple
rate limit of 30 requests per 60 seconds, `namespace_id: "1001"`). There is no secrets
management, no per-environment config, and no IaC beyond this file.

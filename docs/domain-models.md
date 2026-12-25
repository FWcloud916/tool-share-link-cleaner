# Domain Models & Business Mechanisms

> **Type:** Reference
> **Audience:** Developers, AI assistants, code reviewers
> **Last updated:** 2026-07-30

---

## 1. Model Details

All types below are defined in `packages/core/src/types.ts`, deliberately kept
dependency-free so worker, web, and (later) extension consumers share one contract
(see the file's own header comment).

### `ParsedInput`

Purpose: the result of tolerantly parsing whatever a human pasted into the input box.

- `url: URL` — the parsed URL.
- `recovered: boolean` — `true` if `parseInput` had to tolerate something (missing
  protocol, surrounding text, a bare domain) rather than parsing the trimmed input
  directly.

Produced by `parseInput()` in `packages/core/src/parser.ts`; throws `ParseError` (also
defined there) when no URL can be recovered from the input at all.

### `RulesTable`

Purpose: the tracking-param rules table — the core business data this project is
built around. Bundled default lives at `packages/core/src/rules.default.json`; a user
overlay is merged on top via `mergeRules()` — implemented today as `apps/web`'s
`localStorage` overlay (`apps/web/src/rules-store.ts`, §5 below); a future browser
extension is expected to use `chrome.storage.sync` for the same purpose
(link-cleaner-plan.md §7), unbuilt as of this writing.

- `global: string[]` — patterns (only a trailing `*` wildcard is supported, e.g.
  `"utm_*"`) stripped on every domain unless overridden by `keep`.
- `domains: Record<string, string[]>` — additional exact-match params to strip, keyed
  by registrable domain.
- `keep: Record<string, string[]>` — params that must **never** be stripped for a
  given registrable domain, even if `global` or `domains` would otherwise remove them.
  This is the highest-priority layer — see §2 below.
- `resolveNeeded: string[]` — path substrings (start with `/`) or hostnames matched exactly or as a parent domain (e.g. `"/share/"`, `"t.co"`) that
  mark a URL as needing redirect resolution before it's canonical.
- `canonicalize: Record<string, string>` — host → canonical-host rewrites applied
  after resolution (e.g. `"threads.net": "threads.com"`).

### `CleanResult`

Purpose: the output of the cleaning pass.

- `cleaned: string` — the cleaned URL, serialized.
- `removed: RemovedParam[]` (`{ key: string; value: string }`) — stripped params, in
  original order, **with their original values** — the UI needs the values to render
  strikethrough on the "what was removed" display.
- `canonicalized: boolean` — whether a `canonicalize` host rewrite fired.

Produced by `clean()` in `packages/core/src/cleaner.ts`.

### `CustomParam`

Purpose: one key/value pair a user wants stamped onto an already-cleaned URL (e.g.
their own UTM tag before sharing a link onward) — the reverse direction of cleaning.

- `key: string`
- `value: string`

Defined and consumed in `packages/core/src/builder.ts`. Entries with an empty `key`
are silently skipped by `buildWithCustomParams()` — `apps/web` feeds this function
directly from a row of (possibly still-being-typed) form inputs, so tolerating a
blank key in flight is deliberate, not a bug.

### `ResolveResult` / `Resolver`

- `Resolver.resolve(url: string): Promise<ResolveResult>` — the interface each
  consumer (worker; web/extension later) is meant to implement, sharing one shape.
- `ResolveResult`: `{ final: string; hops: string[]; method: "redirect" | "direct" |
  "failed"; error?: string }`.

`packages/core` defines the type only — it has no `Resolver` implementation itself
(resolution requires network access, which `core` deliberately excludes). The Worker's
`resolveRedirects()` (`worker/src/resolver.ts`) produces `ResolveResult`-shaped values
and is the one implementation that exists today, but it's a plain
`(entry: URL) => Promise<ResolveResult>` function, not a class implementing the
`Resolver` interface's `resolve(url: string)` method signature (parameter type and
call shape both differ slightly) — worth knowing before assuming the two are
interchangeable.

`GET /api/resolve` (see
[project-overview.md §6](project-overview.md#6-api--interface-structure)) now returns
this exact shape end-to-end.

## 2. Rules Precedence (`keep` > `domains` > `global`)

The single most important business rule in this codebase, and the reason the `keep`
layer exists at all: **the same query key can mean opposite things on different
domains.** The canonical example, captured directly in the test suite
(`packages/core/test/cleaner.test.ts`): the query param `t` is a tracking token on
`x.com` (stripped) but a video timestamp on `youtube.com` (kept, via
`keep["youtube.com"] = ["v", "t", "list", "start"]`). A plain per-domain removal list
can't express "never strip this on this domain" — it can only add to what's removed.

Resolution order, implemented in `packages/core/src/cleaner.ts` `shouldRemove()`:

1. If the param key is in that domain's `keep` set → **always kept**, full stop.
2. Otherwise, if the key matches any pattern in `global` or that domain's `domains`
   list (trailing-`*` wildcard patterns match by prefix; anything else is exact) →
   removed.
3. Otherwise → kept.

`global`'s `ref` pattern is called out in the plan as the riskiest default-removal
entry precisely because it's common enough to collide with legitimate per-domain
usage — the `keep` layer is what makes such broad global patterns survivable
(link-cleaner-plan.md §12, "過度清理最容易被低估" — over-cleaning is the easiest risk
to underestimate).

Domain lookups reduce a hostname to its 2-label registrable domain first
(`registrableDomain()` in `packages/core/src/rules.ts`, e.g. `www.threads.com` →
`threads.com`). This is documented in the function's own comment as a pragmatic
2-label suffix match, **not** a full public-suffix-list implementation — it does not
handle multi-part TLDs like `.co.uk` correctly, which is acceptable only because none
of the bundled rule domains need that.

## 3. Parse → Resolve → Clean → (Build) Pipeline

```
input: string
    │
    ▼
parseInput()  ── tolerant: strips zero-width chars, trims, extracts a URL
    │              embedded in a larger text blob, or accepts a bare domain
    ▼
ParsedInput { url, recovered }
    │
    ▼
needsResolve(url, rules)?  ── does the URL match a resolveNeeded marker
    │                          (e.g. "/share/", "t.co")?
    ├── yes ──▶ Resolver.resolve(url) ──▶ ResolveResult { final, ... }
    │                                          │
    │                                          ▼
    │                                    clean(new URL(final), rules)
    │
    └── no  ─────────────────────────────▶ clean(url, rules)
                                                │
                                                ▼
                                          CleanResult { cleaned, removed, canonicalized }
                                                │
                                                ▼ (optional — apps/web's custom-params card only)
                                    buildWithCustomParams(cleaned, CustomParam[]) ──▶ string
```

**Why `clean` always runs last, on the resolved URL too**: a resolved redirect target
brings its own tracking params along with it. The motivating real-world case: Threads'
`/share/` redirect resolves to a canonical post URL that itself carries `xmt=<base64
token>` and `slof=1` query params — cleaning has to run on the *post-resolution* URL,
not instead of resolving it. `packages/core/src/cleaner.ts`'s own header comment
states this explicitly: "resolve and clean must be chained, never treated as
alternatives." `clean()` itself is synchronous and has no knowledge of resolution —
the chaining is the caller's (worker/web's) responsibility, not `core`'s.

`clean()` also normalizes as a final step, in order: build the removed/kept param
list → reserialize `search` from the kept params only → apply `canonicalize` (host
rewrite, first matching entry wins) → strip a trailing slash (but never reduce a bare
`/` root path to empty) — see `packages/core/src/cleaner.ts`.

**Current state**: the Worker implements the `resolve` half of this pipeline
end-to-end (§4 below) but returns raw `final`/`hops` to the caller, untouched by
`core` — it never calls `clean()`/`parseInput()` itself. `apps/web` is what wires the
full pipeline together end-to-end (`apps/web/src/main.ts` `handleInput()`, per the
implementation plan's design: parse → clean (sync, immediate, rendered right away) →
resolve if needed → clean again on the resolved URL → render), plus the optional
`build` step for its custom-params card. See §5 below for `apps/web`'s side of this.

## 4. Worker Resolution & Safety Mechanism

Implemented in `worker/src/resolver.ts`, `worker/src/safety.ts`, and
`worker/src/cache.ts`; exercised by `worker/test/{resolver,safety,index}.test.ts` (25
tests). This is the one non-trivial business mechanism that lives outside `core` — it
requires network access, which `core` is deliberately kept free of.

```
GET /api/resolve?u=<url>
    │
    ▼
RESOLVE_LIMITER.limit({ key: cf-connecting-ip })  ── 30 req / 60s ──▶ fail: 429 rate_limited
    │ ok
    ▼
parseSafeUrl(u)  ── isSafeUrl() fails ──▶ 400 invalid_url
    │ ok
    ▼
ResolveCache.get(url)  ── hit ──▶ 200 (cached ResolveResult, no upstream fetch)
    │ miss
    ▼
resolveRedirects(url)                         (worker/src/resolver.ts)
    │  loop, up to HOP_LIMIT = 5 hops, 5s timeout each:
    │    1. isSafeUrl(current)?  no ──▶ failed / blocked_url   (re-checked EVERY hop —
    │                                                            the standard SSRF bypass
    │                                                            is a public URL that
    │                                                            redirects to a private one)
    │    2. fetch(current, { redirect: "manual", headers: <fresh Headers, custom UA> })
    │    3. no Location header?
    │         hops.length>0            ──▶ done: method "redirect"
    │         entry URL, not 404/410   ──▶ ask again after 150, 300, 600 ms (not a hop)
    │         still none, status>=400  ──▶ failed / upstream_status_<code>
    │         still none               ──▶ done: method "direct"
    │    4. Location present  ──▶ push to hops[], continue loop
    │  loop exhausted  ──▶ failed / hop_limit_exceeded
    ▼
redirect ──▶ ResolveCache.set(url, result)  ──▶ 200 { final, hops, method }
direct   ──▶ NOT cached  ──▶ 200 { final, hops: [], method: "direct" }
failure  ──▶ NOT cached  ──▶ 502 { final, hops, method: "failed", error }
```

**Why "direct" is retried and never cached**: from Cloudflare's network, Threads
answered 6 of 22 requests for the same `/share/` link without its redirect
(2026-12-25), while the same request from a home connection always got a 302. Why
Threads does this is unknown. `apps/web` must not report a "direct" result as resolved.

**SSRF blocklist** (`isSafeUrl()`, `worker/src/safety.ts`): rejects non-`http(s)`
schemes; `localhost` and `.localhost`/`.internal`/`.local` hostname suffixes; IPv4
literals in `0.0.0.0/8`, RFC 1918 ranges (`10/8`, `172.16/12`, `192.168/16`), loopback
`127/8`, link-local `169.254/16` (which covers the `169.254.169.254` cloud metadata
address), CGNAT `100.64/10`, IETF protocol assignments `192.0.0/24`, benchmarking
`198.18/15`, multicast `224/4`, and reserved `240/4`; IPv6 loopback (`::1`),
unspecified (`::`), unique-local (`fc00::/7`), link-local (`fe80::/10`), and
IPv4-mapped IPv6 literals (recurses into the IPv4 check on the mapped address).

**Known gap, documented in the file's own header comment**: Cloudflare Workers can't
resolve DNS ahead of the `fetch()` call, so a hostname that resolves to a public IP at
check-time and a private one at connect-time (DNS rebinding) is not caught by this
file. The mitigation lives in `worker/src/index.ts`/`resolver.ts` instead: the
resolver only ever returns the `Location` header value, never the upstream response
body, so a successful rebind attack still can't exfiltrate anything beyond "what a
redirect points to."

**Cache** (`ResolveCache`, `worker/src/cache.ts`): isolate-local `Map<string,
{ value: ResolveResult; expiresAt: number }>`, TTL 1 hour, capped at 500 entries. `get()`
re-inserts a hit to refresh recency, so the eviction-on-`set()` logic (deleting the
`Map`'s first/oldest key) behaves as approximate LRU rather than strict FIFO. Deliberately
not KV/D1 — see [project-overview.md §9](project-overview.md#9-database--data-stores).

## 5. `apps/web` Client-Side Orchestration & Rules Overlay

Implemented in `apps/web/src/main.ts`, `apps/web/src/resolver.ts`, and
`apps/web/src/rules-store.ts`. No automated test suite covers this (verified manually
in-browser — see [project-overview.md §2](project-overview.md#2-tech-stack)); this is
the one non-trivial business mechanism that lives in `apps/web` rather than `core` or
`worker`, since it's specifically about tying the two together plus a persistence
layer `core` deliberately excludes.

### Pipeline orchestration (`main.ts` `handleInput()`)

Debounced 250ms after each keystroke/paste. Uses an incrementing `requestToken` to
discard a slow, superseded resolve (a newer paste landing before an older resolve
finishes must win — the older response is silently dropped via a token mismatch
check, not raced against the DOM).

1. `parseInput()` — on `ParseError`, show a friendly zh-Hant error and stop.
2. `loadEffectiveRules()` (see "Rules overlay" below) → `clean(parsed.url, rules)` → render immediately.
   This is deliberately synchronous and instant — no network wait — before any
   resolution is attempted.
3. `needsResolve(parsed.url, rules)`? No → done.
4. Yes, but `workerAvailable` is already `false` (a prior `WorkerUnavailableError`
   this session) → skip straight to a "can't restore short link, cleaned anyway"
   status message. This is the degraded-mode short-circuit — see
   [project-overview.md §3](project-overview.md#3-architecture-overview).
5. Otherwise call `resolveViaApi()` (§4's `GET /api/resolve`, wrapped) → on success,
   `clean()` the resolved URL again and render; on a recognized failure
   (`method: "failed"`), show the error but keep the already-clean, unresolved URL
   as usable output; on `WorkerUnavailableError`, latch `workerAvailable = false` for
   the rest of the session and show a persistent banner — the page never goes blank
   in any of these paths, it always has *some* usable output.

### Rules overlay (`rules-store.ts`)

A user-editable, per-device layer on top of the bundled `DEFAULT_RULES`, stored as a
`Partial<RulesTable>` (`{ domains, keep }` only — `global`/`resolveNeeded`/
`canonicalize` aren't user-editable) under the `localStorage` key
`link-cleaner:rules-overlay`. `loadEffectiveRules()` = `mergeRules(DEFAULT_RULES,
getOverlay())`, called fresh on every `handleInput()` pass, so a rule change applies
immediately to whatever's currently in the input box (`main.ts`'s
`reapplyCurrentInput()`) — no page reload, no re-paste needed. `addOverlayParams()`
normalizes the domain to lowercase and de-duplicates params via a `Set`;
`removeOverlayParam()` deletes the domain key entirely once its param list is empty,
rather than leaving an empty-array entry around. A corrupt/unparseable stored value
falls back to an empty overlay (`getOverlay()`'s `catch`) rather than crashing the
app. See [project-overview.md §9](project-overview.md#9-database--data-stores) for
why this is the one legitimate persistent store in an otherwise storage-free system.

## 6. Developer Tooling / Maintenance Scripts

Two vitest suites: `packages/core/test/*.test.ts` (`pnpm -C packages/core test`, 26
tests — parser, rules precedence, cleaner, and the custom-param builder — plain
vitest) and `worker/test/*.test.ts` (`pnpm -C worker test`, 25 tests, via
`@cloudflare/vitest-plugin` ^1.13, configured through `cloudflareTest` passed to
`defineConfig({ plugins: [...] })` in `worker/vitest.config.ts` — this runs the suite
inside a real `workerd` instance rather than mocking the Worker runtime).
`apps/web` has no automated test suite; it was verified manually end-to-end in a real
browser (desktop, a 375×812 mobile viewport, dark mode via `prefers-color-scheme`, and
the Worker-unavailable degraded path).

There is no rules-table *editor for the bundled defaults* (`rules.default.json` is
still hand-edited source), no data migration script, and no seed data — the only
runtime-editable "data" is the `apps/web` rules overlay (§5), which is a browser-local
addition on top of `rules.default.json`, not a replacement for it.

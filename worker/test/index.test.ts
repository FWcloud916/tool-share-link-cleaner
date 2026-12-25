import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index.js";

async function run(path: string) {
  const request = new Request(`http://worker.test${path}`) as Request<unknown, IncomingRequestCfProperties>;
  const ctx = createExecutionContext();
  const response = await worker.fetch(request, env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("/api/resolve input validation", () => {
  it("400s with no u param", async () => {
    const res = await run("/api/resolve");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_url" });
  });

  it("marks every API response noindex via X-Robots-Tag", async () => {
    const res = await run("/api/resolve");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
  });

  it("400s on a private-IP target (http://127.0.0.1/)", async () => {
    const res = await run(`/api/resolve?u=${encodeURIComponent("http://127.0.0.1/")}`);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_url" });
  });

  it("400s on a file: URL", async () => {
    const res = await run(`/api/resolve?u=${encodeURIComponent("file:///etc/passwd")}`);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_url" });
  });
});

describe("/api/resolve caching", () => {
  it("does not re-fetch upstream on a cache hit for the same URL", async () => {
    const fetchSpy = vi.fn(async (url: string) =>
      url.endsWith("/cache-me-once")
        ? new Response(null, { status: 302, headers: { location: "https://example.com/final" } })
        : new Response(null, { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const target = encodeURIComponent("https://example.com/cache-me-once");
    const first = await run(`/api/resolve?u=${target}`);
    expect(first.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    const second = await run(`/api/resolve?u=${target}`);
    expect(second.status).toBe(200);
    // Still 2 (the link and its target) — the second request should have been served from the in-memory cache.
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(await second.json()).toEqual(await (await run(`/api/resolve?u=${target}`)).json());
  });

  it("does not cache an answer without a redirect, so the next paste can succeed", async () => {
    let redirects = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        redirects && url.endsWith("/flaky")
          ? new Response(null, { status: 302, headers: { location: "https://example.com/post" } })
          : new Response(null, { status: 200 }),
      ),
    );
    const path = `/api/resolve?u=${encodeURIComponent("https://example.com/flaky")}`;
    expect(await (await run(path)).json()).toMatchObject({ method: "direct" });
    redirects = true;
    expect(await (await run(path)).json()).toMatchObject({ method: "redirect", final: "https://example.com/post" });
  });
});

describe("unmatched paths fall through to ASSETS", () => {
  it("does not treat an arbitrary path as /api/resolve", async () => {
    const res = await run("/some-other-page");
    // Falls through to env.ASSETS.fetch — with the placeholder dist/ in place
    // this resolves to whatever the SPA fallback serves, but critically it
    // must NOT be routed into handleResolve (which would 400 on a missing u).
    const body = await res.text();
    expect(body).not.toContain("invalid_url");
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveRedirects } from "../src/resolver.js";

function mockRedirectChain(locations: (string | null)[]) {
  let call = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      const location = locations[call] ?? null;
      call += 1;
      return new Response(null, {
        status: location ? 302 : 200,
        headers: location ? { location } : {},
      });
    }),
  );
  return () => call;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("resolveRedirects", () => {
  it("follows a single redirect to a direct 200 and reports method 'redirect'", async () => {
    mockRedirectChain(["https://www.threads.com/@imfw.io/post/DbXjdIJGjEu?xmt=abc&slof=1", null]);
    const result = await resolveRedirects(new URL("https://www.threads.com/share/BAOPP3LlAR/"));
    expect(result.method).toBe("redirect");
    expect(result.final).toBe("https://www.threads.com/@imfw.io/post/DbXjdIJGjEu?xmt=abc&slof=1");
    expect(result.hops).toEqual(["https://www.threads.com/@imfw.io/post/DbXjdIJGjEu?xmt=abc&slof=1"]);
  });

  it("reports method 'direct' when there is no redirect at all", async () => {
    const getCallCount = mockRedirectChain([null]);
    const result = await resolveRedirects(new URL("https://example.com/already-canonical"), [0, 0, 0]);
    expect(result.method).toBe("direct");
    expect(result.hops).toEqual([]);
    expect(getCallCount()).toBe(4);
  });

  it("asks again when the entry URL answers without its redirect", async () => {
    const getCallCount = mockRedirectChain([null, null, "https://www.threads.com/@a/post/1", null]);
    const result = await resolveRedirects(new URL("https://www.threads.com/share/x/"), [0, 0, 0]);
    expect(result).toEqual({
      final: "https://www.threads.com/@a/post/1",
      hops: ["https://www.threads.com/@a/post/1"],
      method: "redirect",
    });
    // Two misses, the redirect, then the final page once: the end of a chain is not retried.
    expect(getCallCount()).toBe(4);
  });

  it("does not let retries use up the hop limit", async () => {
    const hops = [1, 2, 3, 4].map((n) => `https://example.com/hop-${n}`);
    mockRedirectChain([null, null, null, ...hops, null]);
    const result = await resolveRedirects(new URL("https://example.com/hop-0"), [0, 0, 0]);
    expect(result.method).toBe("redirect");
    expect(result.final).toBe("https://example.com/hop-4");
  });

  it.each([
    [404, 1],
    [429, 4],
  ])("reports an entry URL that keeps answering %i as failed", async (status, calls) => {
    const fetchMock = vi.fn(async () => new Response(null, { status }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await resolveRedirects(new URL("https://bit.ly/x"), [0, 0, 0]);
    expect(result.method).toBe("failed");
    expect(result.error).toBe(`upstream_status_${status}`);
    expect(fetchMock).toHaveBeenCalledTimes(calls);
  });

  it("rejects a redirect that points at a private IP mid-chain (SSRF)", async () => {
    const getCallCount = mockRedirectChain(["http://169.254.169.254/latest/meta-data/", null]);
    const result = await resolveRedirects(new URL("https://public-looking.example/redirector"));
    expect(result.method).toBe("failed");
    expect(result.error).toBe("blocked_url");
    // Must not have followed the second hop into the private address.
    expect(getCallCount()).toBe(1);
  });

  it("caps a redirect loop at the hop limit instead of hanging", async () => {
    // Every response redirects to the next numbered hop, forever.
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        n += 1;
        return new Response(null, { status: 302, headers: { location: `https://example.com/hop-${n}` } });
      }),
    );
    const result = await resolveRedirects(new URL("https://example.com/hop-0"));
    expect(result.method).toBe("failed");
    expect(result.error).toBe("hop_limit_exceeded");
    expect(result.hops.length).toBe(5);
  });

  it("reports upstream_failed when the fetch itself throws", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network down");
      }),
    );
    const result = await resolveRedirects(new URL("https://example.com/"));
    expect(result.method).toBe("failed");
    expect(result.error).toBe("upstream_failed");
  });
});

import { describe, expect, it } from "vitest";
import { clean } from "../src/cleaner.js";
import { DEFAULT_RULES } from "../src/rules.js";

describe("clean", () => {
  it("strips Threads' xmt and slof tracking params (real captured URL)", () => {
    const url = new URL(
      "https://www.threads.com/@imfw.io/post/DbXjdIJGjEu?xmt=AQG0s2R3xU0a6KADyFJwt0-zjOuyHunFHbK5pWFVL0AyHPX_KIM0jnNoVheDUq2Xu4Go4Pb2&slof=1",
    );
    const result = clean(url, DEFAULT_RULES);
    expect(result.cleaned).toBe("https://www.threads.com/@imfw.io/post/DbXjdIJGjEu");
    expect(result.removed.map((r) => r.key).sort()).toEqual(["slof", "xmt"]);
    expect(result.canonicalized).toBe(false);
  });

  it("keeps v/t/list/start on YouTube but strips si (per-domain keep whitelist)", () => {
    const url = new URL("https://www.youtube.com/watch?v=abc123&t=30&si=xxxxxxxxxxx");
    const result = clean(url, DEFAULT_RULES);
    const params = new URL(result.cleaned).searchParams;
    expect(params.get("v")).toBe("abc123");
    expect(params.get("t")).toBe("30");
    expect(params.has("si")).toBe(false);
    expect(result.removed.map((r) => r.key)).toEqual(["si"]);
  });

  it("removes both s and t on x.com — same 't' key, opposite outcome from YouTube", () => {
    const url = new URL("https://x.com/someone/status/123?s=20&t=xxxxxxxxxxxxxxxxxxx");
    const result = clean(url, DEFAULT_RULES);
    const params = new URL(result.cleaned).searchParams;
    expect(params.has("s")).toBe(false);
    expect(params.has("t")).toBe(false);
    expect(result.removed.map((r) => r.key).sort()).toEqual(["s", "t"]);
  });

  it("canonicalizes threads.net to threads.com", () => {
    const url = new URL("https://www.threads.net/@imfw.io/post/DbXjdIJGjEu");
    const result = clean(url, DEFAULT_RULES);
    expect(result.cleaned).toBe("https://www.threads.com/@imfw.io/post/DbXjdIJGjEu");
    expect(result.canonicalized).toBe(true);
  });

  it("strips global utm_* wildcard params on an arbitrary domain", () => {
    const url = new URL("https://example.com/article?utm_source=newsletter&utm_medium=email&id=42");
    const result = clean(url, DEFAULT_RULES);
    const params = new URL(result.cleaned).searchParams;
    expect(params.has("utm_source")).toBe(false);
    expect(params.has("utm_medium")).toBe(false);
    expect(params.get("id")).toBe("42");
  });

  it("strips a trailing slash but preserves bare root path", () => {
    const withSlash = clean(new URL("https://example.com/foo/"), DEFAULT_RULES);
    expect(withSlash.cleaned).toBe("https://example.com/foo");

    const root = clean(new URL("https://example.com/"), DEFAULT_RULES);
    expect(root.cleaned).toBe("https://example.com/");
  });

  it("does not touch params on a domain with no rules and no global match", () => {
    const url = new URL("https://unrelated-shop.example/product?variant=42");
    const result = clean(url, DEFAULT_RULES);
    expect(result.cleaned).toBe("https://unrelated-shop.example/product?variant=42");
    expect(result.removed).toEqual([]);
  });
});

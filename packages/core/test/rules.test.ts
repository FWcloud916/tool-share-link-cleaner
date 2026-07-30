import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, mergeRules, needsResolve, registrableDomain } from "../src/rules.js";

describe("registrableDomain", () => {
  it("reduces a subdomain to its registrable domain", () => {
    expect(registrableDomain("www.threads.com")).toBe("threads.com");
    expect(registrableDomain("m.youtube.com")).toBe("youtube.com");
  });

  it("leaves a bare domain unchanged", () => {
    expect(registrableDomain("example.com")).toBe("example.com");
  });
});

describe("needsResolve", () => {
  it("flags a Threads /share/ link", () => {
    expect(needsResolve(new URL("https://www.threads.com/share/BAOPP3LlAR/"), DEFAULT_RULES)).toBe(true);
  });

  it("does not flag an already-canonical link", () => {
    expect(needsResolve(new URL("https://www.threads.com/@imfw.io/post/DbXjdIJGjEu"), DEFAULT_RULES)).toBe(false);
  });
});

describe("mergeRules", () => {
  it("unions keep[] arrays per domain instead of replacing them", () => {
    const merged = mergeRules(DEFAULT_RULES, { keep: { "youtube.com": ["index"] } });
    expect(merged.keep["youtube.com"].sort()).toEqual(["index", "list", "start", "t", "v"]);
  });

  it("returns base unchanged when overlay is null", () => {
    expect(mergeRules(DEFAULT_RULES, null)).toBe(DEFAULT_RULES);
  });

  it("overlay canonicalize entries override base entries for the same key", () => {
    const merged = mergeRules(DEFAULT_RULES, { canonicalize: { "threads.net": "custom.example" } });
    expect(merged.canonicalize["threads.net"]).toBe("custom.example");
  });
});

import { describe, expect, it } from "vitest";
import { buildWithCustomParams } from "../src/builder.js";

describe("buildWithCustomParams", () => {
  it("appends custom params to a clean URL", () => {
    const result = buildWithCustomParams("https://example.com/post", [
      { key: "utm_source", value: "newsletter" },
      { key: "utm_campaign", value: "july" },
    ]);
    const params = new URL(result).searchParams;
    expect(params.get("utm_source")).toBe("newsletter");
    expect(params.get("utm_campaign")).toBe("july");
  });

  it("overwrites an existing param with the same key instead of duplicating it", () => {
    const result = buildWithCustomParams("https://example.com/post?utm_source=old", [
      { key: "utm_source", value: "new" },
    ]);
    const params = new URL(result).searchParams;
    expect(params.getAll("utm_source")).toEqual(["new"]);
  });

  it("skips entries with an empty key", () => {
    const result = buildWithCustomParams("https://example.com/post", [
      { key: "", value: "should-not-appear" },
      { key: "id", value: "42" },
    ]);
    expect(result).toBe("https://example.com/post?id=42");
  });

  it("accepts a URL object as input, not just a string", () => {
    const result = buildWithCustomParams(new URL("https://example.com/post"), [{ key: "id", value: "42" }]);
    expect(result).toBe("https://example.com/post?id=42");
  });
});

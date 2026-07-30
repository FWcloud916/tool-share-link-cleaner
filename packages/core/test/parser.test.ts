import { describe, expect, it } from "vitest";
import { ParseError, parseInput } from "../src/parser.js";

describe("parseInput", () => {
  it("parses a well-formed URL as-is", () => {
    const result = parseInput("https://www.threads.com/share/BAOPP3LlAR/");
    expect(result.url.href).toBe("https://www.threads.com/share/BAOPP3LlAR/");
    expect(result.recovered).toBe(false);
  });

  it("trims leading/trailing whitespace and newlines", () => {
    const result = parseInput("  \n https://example.com/foo \n  ");
    expect(result.url.href).toBe("https://example.com/foo");
  });

  it("strips zero-width characters injected by mobile keyboards", () => {
    const result = parseInput("https://exa​mple.com/foo﻿");
    expect(result.url.href).toBe("https://example.com/foo");
  });

  it("adds https:// to a bare domain with no protocol", () => {
    const result = parseInput("www.threads.com/share/BAOPP3LlAR/");
    expect(result.url.href).toBe("https://www.threads.com/share/BAOPP3LlAR/");
    expect(result.recovered).toBe(true);
  });

  it("extracts a URL embedded in a sentence", () => {
    const result = parseInput("看看這個 https://www.threads.com/share/BAOPP3LlAR/ 蠻不錯的");
    expect(result.url.href).toBe("https://www.threads.com/share/BAOPP3LlAR/");
    expect(result.recovered).toBe(true);
  });

  it("extracts a URL embedded at the end of a sentence with trailing punctuation", () => {
    const result = parseInput("check this out: https://example.com/foo.");
    expect(result.url.href).toBe("https://example.com/foo");
  });

  it("throws ParseError when no URL can be found", () => {
    expect(() => parseInput("just some random text with no link")).toThrow(ParseError);
  });

  it("throws ParseError on empty input", () => {
    expect(() => parseInput("   ")).toThrow(ParseError);
  });
});

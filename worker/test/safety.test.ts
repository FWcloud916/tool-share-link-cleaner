import { describe, expect, it } from "vitest";
import { isSafeUrl, parseSafeUrl } from "../src/safety.js";

describe("isSafeUrl", () => {
  it("rejects loopback", () => {
    expect(isSafeUrl(new URL("http://127.0.0.1/"))).toBe(false);
    expect(isSafeUrl(new URL("http://localhost/"))).toBe(false);
    expect(isSafeUrl(new URL("http://foo.localhost/"))).toBe(false);
  });

  it("rejects RFC 1918 private ranges", () => {
    expect(isSafeUrl(new URL("http://10.1.2.3/"))).toBe(false);
    expect(isSafeUrl(new URL("http://172.16.0.1/"))).toBe(false);
    expect(isSafeUrl(new URL("http://192.168.1.1/"))).toBe(false);
  });

  it("rejects the cloud metadata link-local address", () => {
    expect(isSafeUrl(new URL("http://169.254.169.254/"))).toBe(false);
  });

  it("rejects IPv6 loopback and unique-local", () => {
    expect(isSafeUrl(new URL("http://[::1]/"))).toBe(false);
    expect(isSafeUrl(new URL("http://[fd00::1]/"))).toBe(false);
  });

  it("rejects non-http(s) schemes", () => {
    expect(isSafeUrl(new URL("file:///etc/passwd"))).toBe(false);
    expect(isSafeUrl(new URL("ftp://example.com/"))).toBe(false);
  });

  it("accepts an ordinary public https URL", () => {
    expect(isSafeUrl(new URL("https://www.threads.com/share/BAOPP3LlAR/"))).toBe(true);
  });
});

describe("parseSafeUrl", () => {
  it("returns null for malformed input", () => {
    expect(parseSafeUrl("not a url")).toBeNull();
  });

  it("returns null for file: URLs", () => {
    expect(parseSafeUrl("file:///etc/passwd")).toBeNull();
  });

  it("returns a URL for a safe https input", () => {
    expect(parseSafeUrl("https://example.com/")).toBeInstanceOf(URL);
  });
});

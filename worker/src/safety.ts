// SSRF guardrails for the resolver. Read link-cleaner-plan.md §8.3 and the
// implementation plan before touching this file — the two rules that matter
// most:
//
// 1. Every hop gets re-checked, not just the entry URL. A public URL that
//    redirects to 127.0.0.1 or 169.254.169.254 (cloud metadata endpoints)
//    is the textbook SSRF bypass — validating only the input is equivalent
//    to not validating at all.
// 2. Known gap: Workers can't resolve DNS ahead of the `fetch()` call, so a
//    hostname that round-robins between a public IP and a private one (DNS
//    rebinding) is NOT caught by this file. The mitigation lives in
//    index.ts: the resolver only ever returns the `Location` header, never
//    the upstream response body — so even a successful rebind attack can't
//    exfiltrate anything beyond "what a redirect points to".

const BLOCKED_HOSTNAME_SUFFIXES = [".localhost", ".internal", ".local"];
const BLOCKED_HOSTNAMES = new Set(["localhost"]);

function ipv4ToInt(parts: number[]): number {
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function inRange(ip: number, network: string, maskBits: number): boolean {
  const netParts = network.split(".").map(Number);
  const net = ipv4ToInt(netParts);
  const mask = maskBits === 0 ? 0 : (0xffffffff << (32 - maskBits)) >>> 0;
  return (ip & mask) === (net & mask);
}

const IPV4_PRIVATE_NETWORKS: Array<[string, number]> = [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8], // RFC 1918
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, incl. 169.254.169.254 cloud metadata
  ["172.16.0.0", 12], // RFC 1918
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.168.0.0", 16], // RFC 1918
  ["198.18.0.0", 15], // benchmarking
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved
];

function isIpv4Literal(hostname: string): number[] | null {
  const match = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return null;
  const parts = match.slice(1, 5).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return parts;
}

function isBlockedIpv4(hostname: string): boolean {
  const parts = isIpv4Literal(hostname);
  if (!parts) return false;
  const ip = ipv4ToInt(parts);
  return IPV4_PRIVATE_NETWORKS.some(([network, bits]) => inRange(ip, network, bits));
}

function isBlockedIpv6(hostname: string): boolean {
  // Strip brackets if present (URL.hostname keeps them for IPv6 literals... actually
  // WHATWG URL normalizes hostname WITHOUT brackets for IPv6, but guard anyway).
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "::1") return true; // loopback
  if (host === "::") return true; // unspecified
  if (host.startsWith("fc") || host.startsWith("fd")) return true; // fc00::/7 unique local
  if (host.startsWith("fe80:") || host.startsWith("fe8") || host.startsWith("fe9") || host.startsWith("fea") || host.startsWith("feb")) {
    return true; // fe80::/10 link-local
  }
  if (host.startsWith("::ffff:")) {
    // IPv4-mapped IPv6 — recurse on the embedded IPv4 address.
    const mapped = host.slice("::ffff:".length);
    if (isBlockedIpv4(mapped)) return true;
  }
  return false;
}

export function isSafeUrl(url: URL): boolean {
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;

  const hostname = url.hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.has(hostname)) return false;
  if (BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) return false;
  if (isBlockedIpv4(hostname)) return false;
  if (isBlockedIpv6(hostname)) return false;

  return true;
}

export function parseSafeUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  return isSafeUrl(url) ? url : null;
}

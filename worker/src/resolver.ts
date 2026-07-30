import type { ResolveResult } from "@link-cleaner/core";
import { isSafeUrl } from "./safety.js";

const HOP_LIMIT = 5;
const HOP_TIMEOUT_MS = 5000;
const USER_AGENT = "link-cleaner/0.1 (+https://github.com/imfw/tool-share-link-cleaner)";

/**
 * Follow redirects with `redirect: 'manual'` — this reads only the response
 * header, it never downloads the target page's body (see link-cleaner-plan.md
 * §8.2: the 302 body is 0 bytes, so each hop costs one round trip, not one
 * page load).
 *
 * Safety-critical: `isSafeUrl` is re-checked on EVERY hop, including the
 * first. A redirect chain that starts public and pivots to a private address
 * partway through is the standard SSRF bypass; checking only the entry URL
 * would not catch it.
 */
export async function resolveRedirects(entry: URL): Promise<ResolveResult> {
  const hops: string[] = [];
  let current = entry;

  for (let i = 0; i < HOP_LIMIT; i++) {
    if (!isSafeUrl(current)) {
      return { final: current.toString(), hops, method: "failed", error: "blocked_url" };
    }

    let res: Response;
    try {
      res = await fetch(current.toString(), {
        method: "GET",
        redirect: "manual",
        headers: new Headers({
          "User-Agent": USER_AGENT,
          Accept: "*/*",
        }),
        signal: AbortSignal.timeout(HOP_TIMEOUT_MS),
      });
    } catch {
      return { final: current.toString(), hops, method: "failed", error: "upstream_failed" };
    }

    const location = res.headers.get("location");
    if (!location) {
      return { final: current.toString(), hops, method: hops.length ? "redirect" : "direct" };
    }

    let next: URL;
    try {
      next = new URL(location, current);
    } catch {
      return { final: current.toString(), hops, method: "failed", error: "invalid_redirect_target" };
    }

    hops.push(next.toString());
    current = next;
  }

  return { final: current.toString(), hops, method: "failed", error: "hop_limit_exceeded" };
}

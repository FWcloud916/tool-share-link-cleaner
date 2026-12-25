import type { ResolveResult } from "@link-cleaner/core";
import { isSafeUrl } from "./safety.js";

const HOP_LIMIT = 5;
const HOP_TIMEOUT_MS = 5000;
/**
 * Waits before re-asking when the entry URL answers without a redirect. From
 * Cloudflare's network, Threads omitted the redirect in 6 of 22 requests for
 * the same /share/ link (2026-12-25), independently per request.
 */
const RETRY_DELAYS_MS = [150, 300, 600];
/** The link itself is gone; asking again cannot help. */
const PERMANENT_STATUSES = new Set([404, 410]);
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
export async function resolveRedirects(
  entry: URL,
  retryDelaysMs: readonly number[] = RETRY_DELAYS_MS,
): Promise<ResolveResult> {
  const hops: string[] = [];
  let current = entry;
  let retries = 0;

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
      // Only the entry URL is retried: once a redirect was followed, a page
      // without a further redirect is the normal end of the chain.
      const delay = hops.length === 0 && !PERMANENT_STATUSES.has(res.status) ? retryDelaysMs[retries] : undefined;
      if (delay !== undefined) {
        retries += 1;
        i -= 1; // a retry is not a hop
        await res.body?.cancel();
        await new Promise((done) => setTimeout(done, delay));
        continue;
      }
      if (hops.length === 0 && res.status >= 400) {
        return { final: current.toString(), hops, method: "failed", error: `upstream_status_${res.status}` };
      }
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

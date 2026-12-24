import type { RulesTable } from "./types.js";
import defaultRulesJson from "./rules.default.json" with { type: "json" };

export const DEFAULT_RULES: RulesTable = defaultRulesJson as RulesTable;

/**
 * Merge a user-supplied overlay (from localStorage / chrome.storage.sync) on
 * top of the bundled defaults. Arrays are unioned and de-duplicated per key
 * rather than replaced wholesale, so a user adding one param to `keep` for a
 * domain doesn't accidentally drop the bundled ones for that same domain.
 */
export function mergeRules(base: RulesTable, overlay: Partial<RulesTable> | null | undefined): RulesTable {
  if (!overlay) return base;

  return {
    global: unionArrays(base.global, overlay.global),
    domains: mergeStringArrayMaps(base.domains, overlay.domains),
    keep: mergeStringArrayMaps(base.keep, overlay.keep),
    resolveNeeded: unionArrays(base.resolveNeeded, overlay.resolveNeeded),
    canonicalize: { ...base.canonicalize, ...overlay.canonicalize },
  };
}

function unionArrays(base: string[], extra: string[] | undefined): string[] {
  if (!extra || extra.length === 0) return base;
  return Array.from(new Set([...base, ...extra]));
}

function mergeStringArrayMaps(
  base: Record<string, string[]>,
  extra: Record<string, string[]> | undefined,
): Record<string, string[]> {
  if (!extra) return base;
  const result: Record<string, string[]> = { ...base };
  for (const [domain, values] of Object.entries(extra)) {
    result[domain] = unionArrays(result[domain] ?? [], values);
  }
  return result;
}

/**
 * Reduce a hostname to its registrable domain for rule lookups, e.g.
 * "www.threads.com" -> "threads.com", "m.youtube.com" -> "youtube.com".
 *
 * This is a pragmatic two-label suffix match, not a full public-suffix-list
 * implementation — good enough for the domains in our rules table, which are
 * all plain gTLDs. It intentionally does NOT try to handle multi-part TLDs
 * like ".co.uk" correctly; none of our rule domains need that.
 */
export function registrableDomain(hostname: string): string {
  const parts = hostname.toLowerCase().split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  return parts.slice(-2).join(".");
}

/**
 * Markers starting with "/" match against the path; all others are hostnames and
 * match that host or its subdomains. Matching the whole URL as a substring would
 * send unrelated links to the Worker ("microsoft.com" contains "t.co").
 */
export function needsResolve(url: URL, rules: RulesTable): boolean {
  const host = url.hostname.toLowerCase();
  return rules.resolveNeeded.some((marker) =>
    marker.startsWith("/")
      ? url.pathname.includes(marker)
      : host === marker || host.endsWith(`.${marker}`),
  );
}

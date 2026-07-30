import type { CleanResult, RemovedParam, RulesTable } from "./types.js";
import { registrableDomain } from "./rules.js";

/** Only a trailing `*` wildcard is supported (e.g. "utm_*"). Anything else is an exact match. */
function matchesPattern(key: string, pattern: string): boolean {
  if (pattern.endsWith("*")) return key.startsWith(pattern.slice(0, -1));
  return key === pattern;
}

function shouldRemove(key: string, removePatterns: string[], keepSet: Set<string>): boolean {
  if (keepSet.has(key)) return false;
  return removePatterns.some((pattern) => matchesPattern(key, pattern));
}

function applyCanonicalization(url: URL, canonicalize: Record<string, string>): boolean {
  for (const [from, to] of Object.entries(canonicalize)) {
    const host = url.hostname;
    if (host === from) {
      url.hostname = to;
      return true;
    }
    if (host.endsWith(`.${from}`)) {
      url.hostname = host.slice(0, -from.length) + to;
      return true;
    }
  }
  return false;
}

function stripTrailingSlash(url: URL): void {
  if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
    url.pathname = url.pathname.slice(0, -1);
  }
}

/**
 * Strip tracking params and normalize a URL. Always runs last in the
 * pipeline — a resolved redirect target brings its own tracking params
 * (e.g. Threads' `xmt`/`slof`), so "resolve" and "clean" must be chained,
 * never treated as alternatives.
 */
export function clean(input: URL, rules: RulesTable): CleanResult {
  const url = new URL(input.toString());
  const domain = registrableDomain(url.hostname);

  const keepSet = new Set(rules.keep[domain] ?? []);
  const removePatterns = [...rules.global, ...(rules.domains[domain] ?? [])];

  const removed: RemovedParam[] = [];
  const kept: [string, string][] = [];

  for (const [key, value] of url.searchParams.entries()) {
    if (shouldRemove(key, removePatterns, keepSet)) {
      removed.push({ key, value });
    } else {
      kept.push([key, value]);
    }
  }

  url.search = "";
  for (const [key, value] of kept) {
    url.searchParams.append(key, value);
  }

  const canonicalized = applyCanonicalization(url, rules.canonicalize);
  stripTrailingSlash(url);

  return {
    cleaned: url.toString(),
    removed,
    canonicalized,
  };
}

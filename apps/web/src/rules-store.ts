import { DEFAULT_RULES, mergeRules } from "@link-cleaner/core";
import type { RulesTable } from "@link-cleaner/core";

// Rules editor UI: lets a user add/remove per-domain "strip this param" and
// "never strip this param" entries without redeploying. Overlay is stored
// as a Partial<RulesTable> so an empty install adds nothing on top of the
// bundled defaults — see link-cleaner-plan.md §7 for the schema this mirrors.
const STORAGE_KEY = "link-cleaner:rules-overlay";

const EMPTY_OVERLAY: Partial<RulesTable> = { domains: {}, keep: {} };

export function getOverlay(): Partial<RulesTable> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(EMPTY_OVERLAY);
    const parsed = JSON.parse(raw) as Partial<RulesTable>;
    return { domains: {}, keep: {}, ...parsed };
  } catch {
    // Corrupt overlay shouldn't break the whole app — fall back to empty.
    return structuredClone(EMPTY_OVERLAY);
  }
}

function saveOverlay(overlay: Partial<RulesTable>): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(overlay));
}

export function loadEffectiveRules(): RulesTable {
  return mergeRules(DEFAULT_RULES, getOverlay());
}

export type RuleListKind = "domains" | "keep";

/** Normalizes user-typed input like "utm_x, fbclid,  ref" into ["utm_x", "fbclid", "ref"]. */
export function splitParamList(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function addOverlayParams(kind: RuleListKind, domain: string, params: string[]): void {
  const normalizedDomain = domain.trim().toLowerCase();
  if (!normalizedDomain || params.length === 0) return;

  const overlay = getOverlay();
  const bucket = { ...(overlay[kind] ?? {}) };
  bucket[normalizedDomain] = Array.from(new Set([...(bucket[normalizedDomain] ?? []), ...params]));
  overlay[kind] = bucket;
  saveOverlay(overlay);
}

export function removeOverlayParam(kind: RuleListKind, domain: string, param: string): void {
  const overlay = getOverlay();
  const bucket = { ...(overlay[kind] ?? {}) };
  if (!bucket[domain]) return;
  bucket[domain] = bucket[domain].filter((p) => p !== param);
  if (bucket[domain].length === 0) delete bucket[domain];
  overlay[kind] = bucket;
  saveOverlay(overlay);
}

export function resetOverlay(): void {
  localStorage.removeItem(STORAGE_KEY);
}

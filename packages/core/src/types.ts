// Shared contract across worker, web, and (later) extension.
// Keep this dependency-free — it's the seam that lets all three consumers
// share one implementation of "what does a resolved/cleaned link look like".

export type ResolveMethod = "redirect" | "direct" | "failed";

export interface ResolveResult {
  final: string;
  hops: string[];
  method: ResolveMethod;
  error?: string;
}

export interface Resolver {
  resolve(url: string): Promise<ResolveResult>;
}

export interface RemovedParam {
  key: string;
  value: string;
}

export interface CleanResult {
  /** The cleaned URL, serialized. */
  cleaned: string;
  /** Params that were stripped, in original order, with their values (UI needs these to render strikethrough). */
  removed: RemovedParam[];
  /** Whether a host-level canonicalization rule fired (e.g. threads.net -> threads.com). */
  canonicalized: boolean;
}

export interface RulesTable {
  /** Glob-ish patterns (only trailing `*` wildcard supported), applied to every domain unless overridden by `keep`. */
  global: string[];
  /** Per-registrable-domain additional params to strip. */
  domains: Record<string, string[]>;
  /**
   * Per-registrable-domain params that must never be stripped, even if `global`
   * or `domains` would otherwise remove them. Highest priority — see
   * link-cleaner-plan.md's rules table section for why this layer exists
   * (the same query key can be tracking on one domain and load-bearing on another).
   */
  keep: Record<string, string[]>;
  /** Path/host substrings that indicate the URL needs redirect resolution before it's canonical. */
  resolveNeeded: string[];
  /** Host -> canonical host rewrites, applied after resolution. */
  canonicalize: Record<string, string>;
}

export interface ParsedInput {
  url: URL;
  /** True if we had to tolerate something (missing protocol, surrounding text, etc). */
  recovered: boolean;
}

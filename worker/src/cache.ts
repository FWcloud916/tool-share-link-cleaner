// Isolate-local, zero-persistence cache. Deliberately NOT KV — see
// link-cleaner-plan.md §8.4 / the implementation plan's "隱私" section: we'd
// rather not retain even a sha256(url) hash anywhere durable. The trade-off
// is real: this cache only survives as long as this particular Worker
// isolate does (cold starts / isolate recycling clear it). It exists to
// absorb "the same link pasted twice in a row", not as a global cache layer.

import type { ResolveResult } from "@link-cleaner/core";

interface CacheEntry {
  value: ResolveResult;
  expiresAt: number;
}

export class ResolveCache {
  private readonly store = new Map<string, CacheEntry>();

  constructor(
    private readonly ttlMs = 60 * 60 * 1000,
    private readonly maxEntries = 500,
  ) {}

  get(key: string): ResolveResult | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh recency by re-inserting (Map preserves insertion order, so
    // this makes "oldest" in the eviction loop below mean "least recently used").
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: ResolveResult): void {
    if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }
}

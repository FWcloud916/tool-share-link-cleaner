import type { ResolveResult } from "@link-cleaner/core";

/**
 * Distinguishes "the API is unreachable/broken" from "this particular link
 * failed to resolve". Only the former should flip the whole page into the
 * degraded, Worker-unavailable banner state — the latter is a normal,
 * expected outcome for a link that isn't a known short-link pattern or that
 * the upstream rejected.
 */
export class WorkerUnavailableError extends Error {}

const KNOWN_ERROR_STATUSES = new Set([400, 429, 502]);

export async function resolveViaApi(url: string): Promise<ResolveResult> {
  let res: Response;
  try {
    res = await fetch(`/api/resolve?u=${encodeURIComponent(url)}`);
  } catch {
    throw new WorkerUnavailableError("network error calling /api/resolve");
  }

  if (res.status === 200) {
    try {
      return (await res.json()) as ResolveResult;
    } catch {
      throw new WorkerUnavailableError("malformed 200 response from /api/resolve");
    }
  }

  if (KNOWN_ERROR_STATUSES.has(res.status)) {
    let body: { error?: string } = {};
    try {
      body = (await res.json()) as { error?: string };
    } catch {
      throw new WorkerUnavailableError(`non-JSON error body for status ${res.status}`);
    }
    return { final: url, hops: [], method: "failed", error: body.error ?? `http_${res.status}` };
  }

  throw new WorkerUnavailableError(`unexpected status ${res.status}`);
}

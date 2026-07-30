import type { ParsedInput } from "./types.js";

// Zero-width and BOM characters that sneak in from copy-paste on mobile keyboards.
const ZERO_WIDTH = /[\u200B-\u200D\uFEFF]/g;

// Matches a URL embedded inside a larger blob of text (e.g. a whole forwarded
// message). Stops at whitespace and common trailing punctuation/brackets so
// "看看這個 https://example.com/foo，蠻不錯的" doesn't swallow the trailing comma.
const EMBEDDED_URL = /https?:\/\/[^\s<>"'。，）、]+/i;

const TRAILING_PUNCTUATION = /[.,;:!?)\]}。，）、]+$/;

export class ParseError extends Error {
  constructor(input: string) {
    super(`Could not find a URL in: ${JSON.stringify(input)}`);
    this.name = "ParseError";
  }
}

function clean(input: string): string {
  return input.replace(ZERO_WIDTH, "").trim();
}

function tryParse(candidate: string): URL | null {
  try {
    return new URL(candidate);
  } catch {
    return null;
  }
}

/**
 * Parse a string that a human pasted into the box. Tolerates: missing
 * protocol, leading/trailing whitespace, zero-width characters, and a URL
 * embedded inside a larger sentence.
 */
export function parseInput(raw: string): ParsedInput {
  const trimmed = clean(raw);
  if (!trimmed) throw new ParseError(raw);

  // 1. Straightforward case: the whole trimmed string is already a valid URL.
  const direct = tryParse(trimmed);
  if (direct) return { url: direct, recovered: false };

  // 2. A URL embedded in a larger blob of text.
  const match = trimmed.match(EMBEDDED_URL);
  if (match) {
    const extracted = match[0].replace(TRAILING_PUNCTUATION, "");
    const parsed = tryParse(extracted);
    if (parsed) return { url: parsed, recovered: true };
  }

  // 3. Bare domain with no protocol, e.g. "www.threads.com/share/BAOPP3LlAR/".
  // Only accept this if it looks like a domain (has a dot, no spaces) so we
  // don't turn arbitrary garbage into a URL.
  if (!/\s/.test(trimmed) && /^[a-z0-9-]+(\.[a-z0-9-]+)+([/:?#].*)?$/i.test(trimmed)) {
    const withProtocol = tryParse(`https://${trimmed}`);
    if (withProtocol) return { url: withProtocol, recovered: true };
  }

  throw new ParseError(raw);
}

export interface CustomParam {
  key: string;
  value: string;
}

/**
 * Reverse of `clean()` — stamp custom params onto an already-cleaned URL
 * (e.g. the user's own UTM tags for a link they're about to share). Uses
 * `set` semantics: a key that already exists on the URL gets overwritten
 * rather than duplicated, since the common case is "I want exactly this
 * key=value on the link", not "add another copy of the same tag".
 *
 * Entries with an empty key are silently skipped — the UI feeds this
 * function directly from a row of (possibly still-being-typed) inputs.
 */
export function buildWithCustomParams(input: URL | string, custom: CustomParam[]): string {
  const url = new URL(input.toString());
  for (const { key, value } of custom) {
    if (!key) continue;
    url.searchParams.set(key, value);
  }
  return url.toString();
}

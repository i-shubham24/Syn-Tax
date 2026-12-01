/**
 * GSTINs and TANs that belong only to the sample firm. The workspace registers them while it shows
 * sample data; authFetch then answers requests for them locally instead of asking the API about
 * registrations that do not exist there. Kept in its own small module so public pages that use
 * AuthContext do not pull in the sample data or the tax engine.
 */
const ids = new Set<string>();

export function setSampleIds(list: string[]): void {
  ids.clear();
  for (const id of list) if (id) ids.add(id.toUpperCase());
}

/** True when the URL is scoped to a sample GSTIN or TAN, e.g. /api/v1/gst/03AAB.../sales. */
export function isSampleScoped(url: string): boolean {
  if (!ids.size) return false;
  const m = url.match(/\/api\/v1\/(?:gst|tds)\/([0-9A-Z]{10,15})(?:\/|\?|$)/i);
  return Boolean(m && ids.has(m[1].toUpperCase()));
}

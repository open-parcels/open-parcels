import { createHash } from "node:crypto";

/**
 * Providers' logos are never bundled (owner 2026-12-02: not from our own code or repositories).
 * A manifest names the address of the carrier's logo (`logo_url`); the server fetches it through
 * the logo proxy (an image proxy that accepts SVG), caches it, and serves it with a policy that
 * keeps an SVG's scripts from running. Without an address the UI draws a monogram.
 */

/** The API path of a provider's logo, or null when it names none. The query changes with it. */
export function logoPath(providerId: string, url: string | null): string | null {
  if (url === null) return null;
  const version = createHash("sha256").update(url).digest("hex").slice(0, 12);
  return `/api/v1/carriers/${encodeURIComponent(providerId)}/logo?v=${version}`;
}

/** The host a logo address is fetched from; the logo proxy allows exactly these. */
export function logoHost(url: string | null): string | null {
  if (url === null) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

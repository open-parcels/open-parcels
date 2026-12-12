import { detectTrackingNumbers, loadRules } from "open-parcels-rules";
import { normalizedNumber } from "./accepts.js";
import type { ProviderRegistry } from "./registry.js";

/** Carriers the shared rules know but no provider tracks, mapped to the provider that does. */
const TRACKED_THROUGH: Readonly<Record<string, string>> = {
  // Cainiao's global tracker covers China Post's S10 codes, which is how the old app tracked them.
  china_post: "cainiao",
  china_ems: "cainiao",
};

/** The providers a lookup may name: the registry, or any list with `get`. */
export type KnownProviders = Pick<ProviderRegistry, "get">;

/** True for the id of a provider the server has. */
export function isProvider(providers: KnownProviders, id: string): boolean {
  return providers.get(id) !== undefined;
}

/** A provider id for a carrier id, following carriers that are tracked through another provider. */
export function trackable(providers: KnownProviders, id: string): string | undefined {
  const target = TRACKED_THROUGH[id] ?? id;
  return isProvider(providers, target) ? target : undefined;
}

/** The best provider for a code by the shared tracking-number detection, as the mail watcher does. */
export function detectCarrier(
  providers: KnownProviders,
  trackingNumber: string,
  hint: string | null,
): string | undefined {
  const normalised = normalizedNumber(trackingNumber);
  const candidates = detectTrackingNumbers(
    loadRules(),
    normalised,
    hint === null ? undefined : { carrier: hint },
  )
    .filter((candidate) => candidate.trackingNumber === normalised)
    .sort((a, b) => b.confidence - a.confidence);
  for (const candidate of candidates) {
    const id = trackable(providers, candidate.carrier);
    if (id !== undefined) {
      return id;
    }
  }
  return undefined;
}

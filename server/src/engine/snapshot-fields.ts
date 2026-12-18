import { createHash } from "node:crypto";
import type { ParcelSnapshot, SnapshotEvent } from "../provider/snapshot.js";
import { maskIdentifiers, type UnknownValue } from "./vocab.js";

/** An entry's identity: the connection's own id when it has one, else time, text and place. */
export function fingerprint(
  event: Pick<SnapshotEvent, "at" | "rawStatus" | "location" | "id">,
): string {
  const basis =
    event.id === undefined
      ? `${event.at}\u0000${event.rawStatus}\u0000${event.location ?? ""}`
      : `id\u0000${event.id}`;
  return createHash("sha256").update(basis).digest("hex").slice(0, 32);
}

/** An event's position, only when both halves are real coordinates. */
export function coordinates(event: SnapshotEvent): {
  latitude: number | null;
  longitude: number | null;
} {
  const { latitude, longitude } = event;
  const valid =
    latitude !== undefined &&
    longitude !== undefined &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180;
  return valid ? { latitude, longitude } : { latitude: null, longitude: null };
}

/**
 * A mail whose wording no rule maps, recorded so it can be added to the rules. Identifiers in the
 * subject are masked; the carrier goes in the provider column so the right table is obvious.
 */
export function unmappedMail(snapshot: ParcelSnapshot): UnknownValue | null {
  const raw = snapshot.rawStatus;
  if (snapshot.status !== null || snapshot.delivered || raw === null) {
    return null;
  }
  const key = maskIdentifiers(raw);
  return key === "" ? null : { provider: snapshot.carrier, kind: "mail_subject", key };
}

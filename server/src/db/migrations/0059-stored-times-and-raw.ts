import { createHash } from "node:crypto";
import type { Kysely } from "kysely";
import type { Database } from "../schema.js";

/**
 * Two repairs of data stored by older versions that used to run on every start (AU-1-16), now
 * run once. Owner's decision 2026-12-21: the repair code is copied here and frozen, so later
 * changes to the engine never change what this migration does. Times stored with an offset
 * become canonical UTC, and stored raw payloads lose codes and personal data; new data is written
 * that way already (`utcSnapshot`, and `scrubRaw` in the reconciler).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  const typed = db as Kysely<Database>;
  await rewriteOffsetTimes(typed);
  await scrubStoredRaw(typed);
}

/** Frozen copy of `toUtc` (engine/utc.ts, 2026-12-21). */
const ZONED_DATE_TIME =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;

function toUtc(value: string): string;
function toUtc(value: string | null): string | null;
function toUtc(value: string | null): string | null {
  if (value === null || !ZONED_DATE_TIME.test(value.trim())) {
    return value;
  }
  const at = Date.parse(value.trim().replace(" ", "T"));
  return Number.isNaN(at) ? value : new Date(at).toISOString();
}

/** Frozen copy of `fingerprint` (engine/snapshot-fields.ts, 2026-12-21) for an entry without id. */
function fingerprint(event: {
  at: string;
  rawStatus: string | null;
  location: string | null;
}): string {
  const basis = `${event.at}\u0000${event.rawStatus ?? "null"}\u0000${event.location ?? ""}`;
  return createHash("sha256").update(basis).digest("hex").slice(0, 32);
}

const PARCEL_TIMES = ["status_at", "delivered_at", "expected_from", "expected_to"] as const;

/**
 * Rewrites times stored with an offset (`2026-11-18T14:30:00+01:00`) or in a shorter UTC form
 * (`…14:30:00Z`) as canonical UTC (`…13:30:00.000Z`), the one form text comparisons order right.
 * A history entry deduplicated on its time gets the fingerprint the UTC time gives, and an entry
 * that then equals one already stored is dropped. Idempotent; returns how many values changed.
 */
export async function rewriteOffsetTimes(db: Kysely<Database>): Promise<number> {
  return db.transaction().execute(async (trx) => {
    let rewritten = 0;
    const parcels = await trx
      .selectFrom("parcels")
      .select(["id", ...PARCEL_TIMES])
      .execute();
    for (const row of parcels) {
      const changes: Partial<Record<(typeof PARCEL_TIMES)[number], string | null>> = {};
      for (const column of PARCEL_TIMES) {
        const utc = toUtc(row[column]);
        if (utc !== row[column]) {
          changes[column] = utc;
          rewritten += 1;
        }
      }
      if (Object.keys(changes).length > 0) {
        await trx.updateTable("parcels").set(changes).where("id", "=", row.id).execute();
      }
    }
    const events = await trx
      .selectFrom("parcel_events")
      .select(["id", "parcel_id", "at", "raw_status", "location_text", "fingerprint"])
      .execute();
    for (const event of events) {
      const at = toUtc(event.at);
      if (at === event.at) {
        continue;
      }
      const old = { at: event.at, rawStatus: event.raw_status, location: event.location_text };
      // Only an entry keyed on its time changes key; one keyed on the connection's own id keeps it.
      const key =
        fingerprint(old) === event.fingerprint ? fingerprint({ ...old, at }) : event.fingerprint;
      const clash = await trx
        .selectFrom("parcel_events")
        .select("id")
        .where("parcel_id", "=", event.parcel_id)
        .where("fingerprint", "=", key)
        .where("id", "!=", event.id)
        .executeTakeFirst();
      if (clash === undefined) {
        await trx
          .updateTable("parcel_events")
          .set({ at, fingerprint: key })
          .where("id", "=", event.id)
          .execute();
      } else {
        await trx.deleteFrom("parcel_events").where("id", "=", event.id).execute();
      }
      rewritten += 1;
    }
    const orders = await trx
      .selectFrom("orders")
      .select(["id", "placed_at"])
      .where("placed_at", "is not", null)
      .execute();
    for (const order of orders) {
      const placed = toUtc(order.placed_at);
      if (placed !== order.placed_at) {
        await trx
          .updateTable("orders")
          .set({ placed_at: placed })
          .where("id", "=", order.id)
          .execute();
        rewritten += 1;
      }
    }
    return rewritten;
  });
}

/**
 * Frozen copy of the keys `scrubRaw` drops (engine/raw-scrub.ts with log/redact.ts SECRET_KEYS,
 * 2026-12-21), compared lower-case without `_` and `-`.
 */
const DROPPED_KEYS: ReadonlySet<string> = new Set(
  [
    "password",
    "passwd",
    "secret",
    "token",
    "accessToken",
    "refreshToken",
    "access_token",
    "refresh_token",
    "authorization",
    "cookie",
    "cookies",
    "set-cookie",
    "csrf",
    "csrfToken",
    "otpSecret",
    "apiKey",
    "api_key",
    "pin",
    "pickupCode",
    "unlockCode",
    "collectionCode",
    "pinCode",
    "shipmentPin",
    "otp",
    "verificationCode",
    "openCode",
    "qrCode",
    "qr",
    "lockerCode",
    "accessCode",
    "doorCode",
    "signedBy",
    "signatory",
    "signature",
    "signerName",
    "receivedBy",
    "recipient",
    "recipientName",
    "recipientAddress",
    "receiver",
    "receiverName",
    "receiverAddress",
    "consignee",
    "consigneeName",
    "addressee",
    "sender",
    "senderName",
    "senderAddress",
    "consignor",
    "consignorName",
    "shipper",
    "shipperName",
    "shipFrom",
    "representativeName",
    "customer",
    "customerName",
    "holder",
    "owner",
    "postalCode",
    "postCode",
    "zipCode",
    "zip",
    "telephone",
    "tel",
    "mobileNumber",
    "shipTo",
    "deliveryAddress",
    "address",
    "addressLine",
    "addressLine1",
    "addressLine2",
    "street",
    "streetName",
    "houseNumber",
    "phone",
    "phoneNumber",
    "mobile",
    "email",
    "emailAddress",
    "firstName",
    "lastName",
    "fullName",
    "personName",
    "contactName",
    "contact",
    "latitude",
    "longitude",
    "lat",
    "lng",
    "lon",
    "coordinates",
    "geo",
  ].map(normaliseKey),
);

function normaliseKey(key: string): string {
  return key.toLowerCase().replace(/[_-]/g, "");
}

const MAX_DEPTH = 12;

/** A deep copy of a raw payload without the dropped keys, wherever they are nested. */
function scrubRaw(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) {
    return null;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubRaw(item, depth + 1));
  }
  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      if (!DROPPED_KEYS.has(normaliseKey(key))) {
        result[key] = scrubRaw(inner, depth + 1);
      }
    }
    return result;
  }
  return value;
}

/** Scrubs raw payloads stored by older versions. Idempotent; returns how many rows changed. */
export async function scrubStoredRaw(db: Kysely<Database>): Promise<number> {
  return db.transaction().execute(async (trx) => {
    const rows = await trx
      .selectFrom("parcel_raw")
      .select(["parcel_id", "connection_id", "payload"])
      .execute();
    let changed = 0;
    for (const row of rows) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(row.payload);
      } catch {
        continue;
      }
      const payload = JSON.stringify(scrubRaw(parsed));
      if (payload !== row.payload) {
        await trx
          .updateTable("parcel_raw")
          .set({ payload })
          .where("parcel_id", "=", row.parcel_id)
          .where("connection_id", "=", row.connection_id)
          .execute();
        changed += 1;
      }
    }
    return changed;
  });
}

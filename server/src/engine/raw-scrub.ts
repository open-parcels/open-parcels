import { SECRET_KEYS } from "../log/redact.js";

/**
 * Keys never kept in stored raw payloads, compared lower-case without `_` and `-`: codes that open
 * or sign in to something, and personal data (who signed, names, addresses, contact details,
 * coordinates). Raw payloads are for diagnosing a carrier's answer, which none of these help with.
 */
const DROPPED_KEYS: ReadonlySet<string> = new Set(
  [
    ...SECRET_KEYS,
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
export function scrubRaw(value: unknown, depth = 0): unknown {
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

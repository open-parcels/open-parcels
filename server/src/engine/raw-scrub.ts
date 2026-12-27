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

/**
 * Words that mark personal data anywhere in a key, for the names carriers make up themselves
 * (`receiverCommonName`, `versender`), in English, German, French and Dutch (AU-3-11).
 */
const PERSONAL_KEY =
  /receiver|recipient|consignee|addressee|sender|consignor|shipper|customer|firstname|lastname|surname|fullname|address|street|housenumber|postalcode|postcode|zipcode|phone|mobile|email|signature|signatory|signedby|empf(?:ae|ä)nger|absender|versender|kunde|vorname|nachname|adresse|stra(?:ss|ß)e|hausnummer|plz|telefon|unterschrift|destinataire|expediteur|expéditeur|ontvanger|afzender|straat|huisnummer/;

/** Whether a key's value is dropped; a yes or no (`isShipperPlz`) is never personal data. */
function dropped(key: string, value: unknown): boolean {
  const normalised = normaliseKey(key);
  return (
    DROPPED_KEYS.has(normalised) || (typeof value !== "boolean" && PERSONAL_KEY.test(normalised))
  );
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
      if (!dropped(key, inner)) {
        result[key] = scrubRaw(inner, depth + 1);
      }
    }
    return result;
  }
  return value;
}

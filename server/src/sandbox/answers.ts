import { z } from "zod";
import { REPORTED_ORDER_STATUSES } from "../domain/order.js";
import { DIRECTIONS, LIVE_STATES, parcelStatusSchema } from "../domain/parcel.js";
import { dropOffOptionSchema, REFUND_STATUSES, RETURN_STATUSES } from "../domain/return.js";
import { ProviderError } from "../provider/errors.js";

/**
 * Schemas for what a sandboxed provider answers (AU-1-92): its code is not trusted, so an answer
 * is checked before the engine reads it, and held to sizes no real answer comes near. Unknown
 * keys pass through untouched (`looseObject`), so a field the core adds later never breaks an
 * older provider.
 */

/** Generous bounds: a whole account's parcels, a long history, a page of text. */
const MAX_LIST = 5_000;
const MAX_TEXT = 100_000;

const text = z.string().max(MAX_TEXT);
const optionalText = text.nullish();
const list = <T extends z.ZodType>(item: T) => z.array(item).max(MAX_LIST);
const money = z.object({ amount: z.number(), currency: text });

const eventSchema = z.looseObject({
  at: text,
  status: parcelStatusSchema.nullish(),
  rawStatus: text,
  location: optionalText,
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  id: text.optional(),
});

const itemSchema = z.looseObject({
  title: text,
  imageUrl: optionalText,
  url: optionalText,
  externalId: optionalText,
  quantity: z.number().nullish(),
  price: z.number().nullish(),
  currency: optionalText,
});

const liveTargetSchema = z.looseObject({ ref: z.unknown(), mapShown: z.boolean() });

const parcelSchema = z.looseObject({
  carrier: text,
  trackingNumber: text,
  direction: z.enum(DIRECTIONS),
  status: parcelStatusSchema.nullish(),
  rawStatus: optionalText,
  delivered: z.boolean(),
  deliveredAt: optionalText,
  expectedFrom: optionalText,
  expectedTo: optionalText,
  pickup: z.boolean(),
  pickupPoint: optionalText,
  deliveryPhotoUrl: optionalText.optional(),
  url: optionalText,
  sender: optionalText,
  receiver: optionalText,
  weightKg: z.number().nullish(),
  history: list(eventSchema),
  historyComplete: z.boolean().optional(),
  items: list(itemSchema),
  orderItems: list(itemSchema).optional(),
  order: z
    .looseObject({
      shop: text,
      orderNumber: text,
      placedAt: optionalText,
      returnUntil: optionalText.optional(),
      url: optionalText.optional(),
    })
    .nullish(),
  externalRef: optionalText,
  handoff: z.looseObject({ carrier: text, trackingNumber: text }).nullish(),
  raw: z.unknown(),
  live: liveTargetSchema.nullish(),
  empty: z.boolean().optional(),
});

const returnSchema = z.looseObject({
  order: z.union([
    z.looseObject({ shop: text, orderNumber: text }),
    z.looseObject({ payee: optionalText, total: money, paidBefore: optionalText }),
  ]),
  externalRef: optionalText,
  status: z.enum(RETURN_STATUSES).nullish(),
  reason: optionalText,
  returnBy: optionalText,
  dropOff: list(dropOffOptionSchema),
  cost: z
    .looseObject({ free: z.boolean(), amount: z.number().nullish(), currency: optionalText })
    .nullish(),
  labelUrl: optionalText,
  tracking: z.looseObject({ carrier: text, trackingNumber: text }).nullish(),
  refund: z
    .looseObject({
      amount: z.number().nullish(),
      currency: optionalText,
      status: z.enum(REFUND_STATUSES),
    })
    .nullish(),
  items: list(text),
  mayCreate: z.boolean(),
});

const orderSchema = z.looseObject({
  order: z.looseObject({ shop: text, orderNumber: text, url: optionalText.optional() }),
  status: z.enum(REPORTED_ORDER_STATUSES).nullish(),
  at: optionalText,
  items: list(text),
  total: money.nullish(),
  payment: z.boolean(),
});

export const fetchResultSchema = z.looseObject({
  snapshots: list(parcelSchema),
  returns: list(returnSchema).optional(),
  orders: list(orderSchema).optional(),
  complete: z.boolean(),
  idle: text.optional(),
  asked: list(text).optional(),
  blocked: z.literal("captcha").optional(),
  askAgainInMs: z.number().optional(),
});

export const actionBatchSchema = z.looseObject({
  snapshots: list(parcelSchema).optional(),
  orders: list(orderSchema).optional(),
  returns: list(returnSchema).optional(),
});

export const emailResultSchema = z.looseObject({
  snapshots: list(parcelSchema),
  orders: list(orderSchema).optional(),
  returns: list(returnSchema).optional(),
  ignored: text.optional(),
});

export const liveReadingSchema = z
  .looseObject({
    state: z.enum(LIVE_STATES),
    stopsAway: z.number().nullish(),
    stopsMore: z.boolean().optional(),
    latitude: z.number().nullish(),
    longitude: z.number().nullish(),
    accuracy: z.number().nullish(),
    positionAt: optionalText,
    message: optionalText,
  })
  .nullish();

/** What a guest sends with `log` and `reportUnknown`: bounded, so a guest cannot flood either. */
export const logRequestSchema = z.object({
  level: z.enum(["debug", "info", "warn"]),
  context: z.record(z.string().max(100), z.unknown()),
  message: z.string().max(2_000),
});
export const unknownRequestSchema = z.object({
  kind: z.string().max(50),
  key: z.string().max(500),
});

/** A guest answer read through `schema`; one that does not fit fails the call, naming where. */
export function guestAnswer<T extends z.ZodType>(
  schema: T,
  value: unknown,
  method: string,
): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const where = parsed.error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
  throw new ProviderError(`The provider's ${method} answer does not fit: ${where}.`);
}

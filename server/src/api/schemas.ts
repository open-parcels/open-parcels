import type { FastifyReply } from "fastify";
import { z } from "zod";
import { STATE_REASONS } from "../engine/state-reason.js";
import { CONNECTION_KINDS } from "../provider/api.js";

/** Installing the official set of providers and themes (decision record 0007). */
export const officialSetSchema = z
  .object({
    state: z
      .enum(["off", "checking", "installing", "ready", "unreachable"])
      .describe(
        "off: nothing is fetched (OPENPARCELS_PROVIDERS_REMOTE); unreachable: the official repository could not be read, tried again at retry_at.",
      ),
    error: z.string().nullable(),
    checked_at: z.string().nullable(),
    retry_at: z.string().nullable(),
    version: z.string().nullable().describe("The official release read last."),
    progress: z
      .object({ done: z.number().int(), total: z.number().int() })
      .nullable()
      .describe("While installing: items done of those to install."),
    paused_until: z
      .string()
      .nullable()
      .describe(
        "The official providers crashed too often and are paused until then; null while they run.",
      ),
  })
  .describe("Installing the official providers and themes from their repository.");

/** `/:id` of a parcel, order or connection. */
export const idParams = z.object({ id: z.uuid() });

/** The kinds a provider's connection can have. */
export const providerKindSchema = z.enum(CONNECTION_KINDS);

/** `limit` (up to `max`) and `offset` of a paged list. */
export const pageQuery = (
  max: number,
): { limit: z.ZodOptional<z.ZodCoercedNumber>; offset: z.ZodOptional<z.ZodCoercedNumber> } => ({
  limit: z.coerce.number().int().min(1).max(max).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

/** Tells the client where the next page starts, when another page follows. */
export function markNextPage(
  reply: FastifyReply,
  offset: number,
  limit: number,
  more: boolean,
): void {
  if (more) {
    void reply.header("x-next-offset", String(offset + limit));
  }
}

/** Why a connection is in its state, as a code; clients show their own text. */
export const stateReasonSchema = z
  .enum(STATE_REASONS)
  .nullable()
  .describe("Why the connection is in its state, as a code; null when there is nothing to say.");

/** Words a provider or carrier wrote about the state, passed through untranslated. */
export const carrierMessageSchema = z
  .string()
  .nullable()
  .describe(
    "What the provider or carrier said about the state (an HTTP status, a changed response, why " +
      "it did nothing), as written; null when it said nothing.",
  );

import { z } from "zod";
import type { RegisteredProvider } from "../engine/registry.js";
import { CONNECTION_KINDS } from "../provider/api.js";

/**
 * How an installed provider describes itself to the core: plain data, checked here, since the code
 * that answers is not trusted. Schemas cross as JSON Schema; the guest checks every config and
 * secret against the provider's own schemas again.
 */

const jsonSchema = z.record(z.string(), z.unknown());

export const descriptionSchema = z.strictObject({
  signIn: z.string().max(40),
  flows: z
    .array(
      z.strictObject({
        id: z.string().max(60),
        label: z.string().max(200),
        type: z.enum(["none", "credentials", "api_key", "interactive"]),
        kinds: z.array(z.enum(CONNECTION_KINDS)),
        conditional: z.boolean(),
        fields: jsonSchema.nullable(),
      }),
    )
    .min(1)
    .max(20),
  config: jsonSchema,
  secret: jsonSchema,
  http: z.strictObject({
    // Never faster than one request a second, whatever the provider asks for.
    limits: z.record(
      z.string(),
      z.object({
        intervalMs: z.number().transform((value) => Math.max(value, 1_000)),
        burst: z.number().transform((value) => Math.min(Math.max(Math.trunc(value), 1), 10)),
      }),
    ),
    userAgent: z.strictObject({ value: z.string().max(300), reason: z.string() }).optional(),
  }),
  pollIntervalMs: z.number().min(60_000).nullable(),
  canFetchAccount: z.boolean(),
  canTrack: z.boolean(),
  canReadLive: z.boolean(),
  canCheckNumber: z.boolean(),
  canParseEmail: z.boolean(),
  /** Only official providers' (decision record 0006); the core checks them when it compiles them. */
  emailRules: z.array(z.record(z.string(), z.unknown())).max(50).nullable(),
  actions: z.record(z.string(), jsonSchema),
});
export type ProviderDescription = z.infer<typeof descriptionSchema>;

function toJson(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, { unrepresentable: "any", io: "input" });
}

/**
 * In the guest: what the core needs to know of its provider. Email rules cross only for the
 * official repository's providers; another installed provider's patterns stay in its sandbox.
 */
export function describeProvider(
  provider: RegisteredProvider,
  allow: { readonly emailRules: boolean },
): ProviderDescription {
  if (provider.emailRules !== null && !allow.emailRules) {
    throw new Error("An installed provider reads email with parseEmail, not with email rules.");
  }
  const { info } = provider;
  const actions = info.actions.flatMap((action) => {
    const input = provider.actionInput(action.id);
    return input === undefined ? [] : [[action.id, toJson(input)] as const];
  });
  return {
    signIn: info.signIn,
    flows: info.signInFlows.map((flow) => ({
      ...flow,
      kinds: [...flow.kinds],
      fields: flow.fields === null ? null : toJson(flow.fields),
    })),
    config: toJson(info.configSchema),
    secret: toJson(info.secretSchema),
    http: provider.http,
    pollIntervalMs: info.pollIntervalMs,
    canFetchAccount: provider.canFetchAccount,
    canTrack: provider.canTrack,
    canReadLive: provider.canReadLive,
    canCheckNumber: provider.canCheckNumber,
    canParseEmail: provider.canParseEmail,
    emailRules:
      provider.emailRules === null ? null : provider.emailRules.map((rule) => ({ ...rule })),
    actions: Object.fromEntries(actions),
  };
}

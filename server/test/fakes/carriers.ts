import { z } from "zod";
import { register, type RegisteredProvider } from "../../src/engine/registry.js";
import {
  CaptchaError,
  defineCarrier,
  emptyAnswer,
  pastedRedirect,
  SignInRejectedError,
  snapshot,
  TransientError,
  type FetchResult,
  type LiveReading,
  type OrderSnapshot,
  type ParcelSnapshot,
  type SnapshotEvent,
} from "../../src/provider/api.js";
import type { ProviderManifest } from "../../src/provider/manifest.js";
import type { ReturnSnapshot } from "../../src/provider/snapshot.js";
import { testManifest } from "../manifests.js";

/**
 * A scripted carrier world for tests. Each run returns what the test put in `listing`, or throws
 * `failWith`. Calls are recorded so tests can check what the engine asked for.
 */
export class FakeWorld {
  listing: ParcelSnapshot[] = [];
  /** Orders reported without a parcel. */
  orders: OrderSnapshot[] = [];
  /** Returns reported alongside the listing. */
  returns: ReturnSnapshot[] = [];
  complete = true;
  /** When set, runs report that they deliberately did nothing, for this reason. */
  idle: string | undefined;
  /** When set, tracking runs report that only these codes were really asked. */
  asked: string[] | undefined;
  /** When set, runs report that the carrier blocked them after the result was gathered. */
  blocked: "captcha" | undefined;
  failWith: Error | undefined;
  readonly accountCalls: number[] = [];
  readonly trackCalls: string[][] = [];
  /** When set, a `fakeSource` asks to be run again this soon (`FetchResult.askAgainInMs`). */
  askAgainInMs: number | undefined;
  /** `context.forced` of each tracking call of a `fakeSource`. */
  readonly forcedCalls: string[][] = [];
  readonly sessions: unknown[] = [];
  unknownToReport: string[] = [];
  /** Live readings returned one per call; `Error` entries are thrown. */
  liveScript: (LiveReading | null | Error)[] = [];
  readonly liveCalls: unknown[] = [];

  result(): FetchResult {
    if (this.failWith !== undefined) {
      throw this.failWith;
    }
    if (this.idle !== undefined) {
      return { snapshots: [], complete: false, idle: this.idle };
    }
    return {
      snapshots: this.listing,
      ...(this.orders.length === 0 ? {} : { orders: this.orders }),
      ...(this.returns.length === 0 ? {} : { returns: this.returns }),
      complete: this.complete,
      ...(this.asked === undefined ? {} : { asked: this.asked }),
      ...(this.blocked === undefined ? {} : { blocked: this.blocked }),
    };
  }
}

const secretSchema = z.object({ username: z.string(), password: z.string() }).nullable();

/** A carrier with an account connection and code tracking. */
export function fakePost(world: FakeWorld): RegisteredProvider {
  return register(
    defineCarrier({
      id: "fakepost",
      configSchema: z.looseObject({}),
      secretSchema,
      signIn: { type: "credentials" },
      http: { limits: { "*": { intervalMs: 1000, burst: 2 } } },
      async fetchAccount(context) {
        world.accountCalls.push(Date.now());
        world.sessions.push(context.session.load());
        await context.session.save({ token: `renewed-${world.accountCalls.length}` });
        for (const key of world.unknownToReport) {
          context.reportUnknown("status_code", key);
        }
        return Promise.resolve(world.result());
      },
      async track(context, trackingNumbers) {
        world.trackCalls.push([...trackingNumbers]);
        // Like keyless carriers (UPS), tracking keeps run state in the session store.
        await context.session.save({ trackRuns: world.trackCalls.length });
        const result = world.result();
        return Promise.resolve({
          ...result,
          snapshots: result.snapshots.filter((s) => trackingNumbers.includes(s.trackingNumber)),
        });
      },
    }),
    testManifest("fakepost", {
      name: "Fake Post",
      countries: ["DE"],
      provides: { connections: ["account", "tracking"] },
      permissions: { secrets: ["credentials"], session: true },
    }),
  );
}

/** A shop whose parcels are either delivered by itself or handed to fakepost. */
export function fakeShop(
  world: FakeWorld,
  tracking?: ProviderManifest["tracking"],
): RegisteredProvider {
  return register(
    defineCarrier({
      id: "fakeshop",
      configSchema: z.looseObject({}),
      secretSchema: z.object({ refreshToken: z.string() }).nullable(),
      signIn: pastedRedirect<Record<string, unknown>, { refreshToken: string } | null>({
        start: () =>
          Promise.resolve({
            url: "https://shop.example.invalid/sign-in?state=s1",
            state: { nonce: "s1" },
          }),
        finish: (_context, state, pasted) => {
          const code = new URL(pasted).searchParams.get("code");
          if (code === null || (state as { nonce?: string }).nonce !== "s1") {
            return Promise.reject(new Error("bad paste"));
          }
          return Promise.resolve({ refreshToken: `rt-${code}` });
        },
      }),
      http: { limits: {} },
      async fetchAccount() {
        world.accountCalls.push(Date.now());
        return Promise.resolve(world.result());
      },
      async readLive(_context, target) {
        world.liveCalls.push(target.ref);
        const next = world.liveScript.shift() ?? null;
        if (next instanceof Error) {
          throw next;
        }
        return Promise.resolve(next);
      },
    }),
    testManifest("fakeshop", {
      name: "Fake Shop",
      provides: { connections: ["shop"], live: true },
      permissions: { secrets: ["token"] },
      ...(tracking === undefined ? {} : { tracking }),
    }),
  );
}

/** Scripted state of the fake verifying carrier: how often each part ran, and what happens next. */
export class VerifyWorld {
  starts = 0;
  continues = 0;
  polls = 0;
  /** The poll that says "approved" (1-based); polls before it keep waiting. */
  approveOnPoll = Number.POSITIVE_INFINITY;
  /** Runs inside each continue, before it answers: what happens while the carrier thinks. */
  duringContinue: (() => Promise<void>) | undefined;
}

const verifyStateSchema = z.object({ user: z.string(), method: z.string().optional() });
const ACCEPTED_CODE = "123456";

function codeTurn(world: VerifyWorld, user: string, code: string | undefined) {
  if (code === "net") {
    return Promise.reject(new TransientError("The fake carrier is unreachable."));
  }
  if (code === "captcha") {
    return Promise.reject(new CaptchaError("The fake carrier shows a captcha."));
  }
  if (code !== ACCEPTED_CODE) {
    return Promise.reject(new SignInRejectedError("Wrong code."));
  }
  return Promise.resolve({ secret: { token: `tok-${user}-${String(world.continues)}` } });
}

/**
 * A carrier whose account sign-in walks through every step kind: a form, a method choice, then a
 * texted code, an emailed link or an approval in an app. Variant "b" connections get a second flow.
 */
export function fakeVerify(world: VerifyWorld): RegisteredProvider {
  const configSchema = z.looseObject({ variant: z.enum(["a", "b"]).optional() });
  return register(
    defineCarrier<z.infer<typeof configSchema>, { token: string } | null>({
      id: "fakeverify",
      configSchema,
      secretSchema: z.object({ token: z.string() }).nullable(),
      signIn: [
        {
          type: "interactive",
          id: "verify",
          label: "Sign in and verify",
          kinds: ["account"],
          start() {
            world.starts += 1;
            return Promise.resolve({
              step: {
                kind: "form",
                fields: [
                  { name: "username", label: "User", type: "text" },
                  { name: "password", label: "Password", type: "password" },
                ],
              },
              state: null,
            });
          },
          async continue(_context, rawState, input) {
            world.continues += 1;
            await world.duringContinue?.();
            if (rawState === null) {
              return Promise.resolve({
                step: {
                  kind: "choose_method",
                  options: [
                    { id: "sms", label: "Text message" },
                    { id: "email", label: "Email" },
                    { id: "app", label: "App" },
                  ],
                },
                state: { user: input["username"] ?? "" },
              });
            }
            const state = verifyStateSchema.parse(rawState);
            if (state.method === undefined) {
              const method = input["choice"] ?? "";
              const step =
                method === "sms"
                  ? {
                      kind: "otp_code" as const,
                      channel: "sms" as const,
                      destination: "+31 6 ** 01",
                    }
                  : method === "email"
                    ? { kind: "email_link" as const, destination: "u***@example.invalid" }
                    : {
                        kind: "await_approval" as const,
                        message: "Approve in the app.",
                        pollIntervalSeconds: 5,
                        timeoutSeconds: 60,
                      };
              return Promise.resolve({ step, state: { ...state, method } });
            }
            return codeTurn(world, state.user, input["code"]);
          },
          poll(_context, rawState) {
            world.polls += 1;
            const state = verifyStateSchema.parse(rawState);
            if (world.polls >= world.approveOnPoll) {
              return Promise.resolve({ secret: { token: `tok-${state.user}-app` } });
            }
            return Promise.resolve({
              step: {
                kind: "await_approval",
                message: "Still waiting.",
                pollIntervalSeconds: 5,
                timeoutSeconds: 60,
              },
              state,
            });
          },
        },
        {
          type: "interactive",
          id: "variant_b",
          label: "Variant B",
          kinds: ["account"],
          when: (config) => config.variant === "b",
          start: () =>
            Promise.resolve({
              step: { kind: "open_url", url: "https://b.example.invalid/" },
              state: 1,
            }),
          continue: () => Promise.resolve({ secret: { token: "tok-b" } }),
        },
        { type: "none", kinds: ["tracking"] },
      ],
      http: { limits: {} },
      fetchAccount: () => Promise.resolve({ snapshots: [], complete: true }),
      track: () => Promise.resolve({ snapshots: [], complete: true }),
    }),
    testManifest("fakeverify", {
      name: "Fake Verify",
      countries: ["NL"],
      provides: { connections: ["account", "tracking"] },
      permissions: { secrets: ["token"] },
    }),
  );
}

export function reading(
  state: LiveReading["state"],
  stopsAway: number | null,
  position: { latitude: number; longitude: number } | null = null,
): LiveReading {
  return {
    state,
    stopsAway,
    latitude: position?.latitude ?? null,
    longitude: position?.longitude ?? null,
    accuracy: position === null ? null : 10,
    positionAt: position === null ? null : "2026-11-18T14:00:00Z",
    message: stopsAway === null ? null : `${stopsAway} stops away`,
  };
}

export function scan(
  at: string,
  rawStatus: string,
  status: ParcelSnapshot["status"],
  location: string | null = null,
): SnapshotEvent {
  return { at, rawStatus, status, location };
}

export { snapshot };

/** How a fake tracking source takes numbers (decision record 0008). */
export interface SourceOptions {
  /** Its manifest's `tracking.accepts`. */
  readonly accepts: string;
  /** A lookup service: its connection is the user's own, never made on its own. */
  readonly lookup?: boolean;
  /** Its `checkTrackingNumber`. */
  readonly check?: (trackingNumber: string) => boolean | null;
  /** Codes it knows but has nothing to say about (`emptyAnswer`). */
  readonly empty?: readonly string[];
  /** Needs a setting (a postcode), so its connection is never made on its own. */
  readonly needsSettings?: boolean;
  /**
   * Its manifest's `tracking.needs_postcode` (with `home_postcode`): its settings validate empty,
   * yet its connection is made on its own only while Home has a postcode.
   */
  readonly needsPostcode?: boolean;
  /** Its manifest's `tracking.placeholders`. */
  readonly placeholders?: readonly string[];
  /** Tracks only with the user's own API key (as FedEx does), so it is never made on its own. */
  readonly needsKey?: boolean;
}

/**
 * A tracking source that answers with what its world lists, filed under its own id as a real
 * source would (the core files it under the parcel it asked about).
 */
export function fakeSource(
  id: string,
  world: FakeWorld,
  options: SourceOptions,
): RegisteredProvider {
  return register(
    defineCarrier({
      id,
      configSchema:
        options.needsSettings === true
          ? z.looseObject({ postalCode: z.string() })
          : z.looseObject({}),
      secretSchema: options.needsKey === true ? z.object({ apiKey: z.string().min(1) }) : z.null(),
      signIn: { type: options.needsKey === true ? "api_key" : "none" },
      http: { limits: { "*": { intervalMs: 1000, burst: 2 } } },
      ...(options.check === undefined ? {} : { checkTrackingNumber: options.check }),
      track(context, trackingNumbers) {
        world.trackCalls.push([...trackingNumbers]);
        world.forcedCalls.push([...(context.forced ?? [])]);
        if (world.failWith !== undefined) return Promise.reject(world.failWith);
        const listed = world.listing.filter((s) => trackingNumbers.includes(s.trackingNumber));
        const empty = (options.empty ?? []).filter((code) => trackingNumbers.includes(code));
        return Promise.resolve({
          snapshots: [
            ...listed.map((s) => ({ ...s, carrier: id })),
            ...empty.map((code) => emptyAnswer(id, code)),
          ],
          complete: false,
          ...(world.askAgainInMs === undefined ? {} : { askAgainInMs: world.askAgainInMs }),
        });
      },
    }),
    testManifest(id, {
      name: `Source ${id}`,
      provides: { fallback: options.lookup === true },
      tracking: {
        accepts: options.accepts,
        ...(options.needsPostcode === true ? { needs_postcode: true } : {}),
        ...(options.placeholders === undefined ? {} : { placeholders: [...options.placeholders] }),
      },
      ...(options.needsPostcode === true ? { permissions: { home_postcode: true } } : {}),
      ...(options.needsKey === true ? { permissions: { secrets: ["api_key"] } } : {}),
    }),
  );
}

/**
 * Carriers that take the numbers the API tests add but need a setting first: a parcel added by
 * hand is filed under its carrier and waits for the connection, and nothing is ever asked.
 */
export function waitingCarriers(): RegisteredProvider[] {
  return [
    fakeSource("dhl_deutsche_post", new FakeWorld(), { accepts: "[0-9]{20}", needsSettings: true }),
    fakeSource("hermes", new FakeWorld(), { accepts: "H[0-9]{19}", needsSettings: true }),
    fakeSource("dpd", new FakeWorld(), { accepts: "[0-9]{14}", needsSettings: true }),
  ];
}

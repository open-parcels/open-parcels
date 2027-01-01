import type { BaseContext, RegisteredProvider } from "../engine/registry.js";
import type { Clock } from "../clock.js";
import { ProviderHttp } from "../provider/http.js";
import type { ProviderLogger } from "../provider/api.js";
import type { Broker, GuestMethods } from "./child.js";
import { brokeredTransport } from "./http.js";
import {
  CAPABILITY,
  rebuildProviderError,
  withKind,
  type ActionWireCall,
  type CallBase,
  type ConnectionCall,
  type EmailCall,
  type JobAnswer,
  type CheckNumberCall,
  type LiveCall,
  type LogRequest,
  type SignInFlowsCall,
  type SignInTurnCall,
  type TrackCall,
  type UnknownRequest,
} from "./provider-wire.js";

/**
 * The methods of a provider guest (`docs/provider-manifest-and-sandbox.md` §2): providers served
 * from a sandbox child. Each call brings its config, secret and session, and reaches the core
 * only through the capabilities the call was granted: every HTTP hop, session saves, log lines and
 * unknown values. The registry runs here as in the core, so config and secret are validated by the
 * same code in both isolation modes.
 */

/** Sends a request whose answer nobody waits for (a log line); a refusal is dropped. */
function tell(broker: Broker, capability: string, args: unknown): void {
  try {
    broker.request(capability, args).catch(() => undefined);
  } catch {
    // A value that cannot cross the boundary (a function in a log context): the line is dropped.
  }
}

/**
 * The call's view of the core: a clock that holds the core's time, moved on by every answered hop
 * (a fake clock in tests advances as the core's pacing waits), and a broker whose refusals come
 * back as the provider API's error classes.
 */
function connect(call: CallBase, broker: Broker): { clock: Clock; http: ProviderHttp } {
  let now = call.now;
  const clock: Clock = { now: () => new Date(now) };
  const rebuilding: Broker = {
    async request(capability, args) {
      try {
        const answer = await broker.request(capability, args);
        if (capability === CAPABILITY.http) {
          now = (answer as { now: number }).now;
        }
        return answer;
      } catch (error) {
        throw error instanceof Error ? rebuildProviderError(error) : error;
      }
    },
  };
  return { clock, http: new ProviderHttp(brokeredTransport(rebuilding)) };
}

function loggerFor(broker: Broker): ProviderLogger {
  const log =
    (level: LogRequest["level"]): ProviderLogger["warn"] =>
    (context, message) => {
      tell(broker, CAPABILITY.log, { level, context, message } satisfies LogRequest);
    };
  return { debug: log("debug"), info: log("info"), warn: log("warn") };
}

function baseFor(call: ConnectionCall, broker: Broker): BaseContext {
  const { clock, http } = connect(call, broker);
  let session = call.session;
  return {
    connectionId: call.connectionId,
    home: call.home ?? null,
    http,
    clock,
    logger: loggerFor(broker),
    session: {
      load: () => session,
      async save(value) {
        await broker.request(CAPABILITY.sessionSave, value);
        session = value;
      },
    },
    reportUnknown: (kind, key) => {
      tell(broker, CAPABILITY.reportUnknown, { kind, key } satisfies UnknownRequest);
    },
  };
}

/** A guest method whose errors carry their known class (`withKind`) across the boundary. */
function guarded(method: (call: never, broker: Broker) => Promise<unknown>): GuestMethods[string] {
  return async (args, broker) => {
    try {
      return await method(args as never, broker);
    } catch (error) {
      throw withKind(error);
    }
  };
}

/** A guest's providers by id: undefined for one it does not serve; loaded on first use. */
export type ProviderLookup = (id: string) => Promise<RegisteredProvider> | undefined;

/** The guest of fixed providers (the built-in ones in `pool` mode). */
export function servedProviders(served: readonly RegisteredProvider[]): {
  find: ProviderLookup;
  ids: () => readonly string[];
} {
  const providers = new Map(served.map((provider) => [provider.info.id, provider]));
  const find: ProviderLookup = (id) => {
    const provider = providers.get(id);
    return provider === undefined ? undefined : Promise.resolve(provider);
  };
  return { find, ids: () => [...providers.keys()] };
}

export function guestMethods(find: ProviderLookup, ids: () => readonly string[]): GuestMethods {
  const providerOf = (id: string): Promise<RegisteredProvider> =>
    find(id) ?? Promise.reject(new Error(`The sandbox has no provider ${id}.`));
  return {
    providers: () => Promise.resolve([...ids()]),

    signInFlows: guarded(async (call: SignInFlowsCall) => {
      const flows = await (await providerOf(call.provider)).signInFlows(call.kind, call.rawConfig);
      return flows.map((flow) => flow.id);
    }),

    fetchAccount: guarded(async (call: ConnectionCall, broker) =>
      (await providerOf(call.provider)).fetchAccount(
        baseFor(call, broker),
        call.rawConfig,
        call.rawSecret,
      ),
    ),

    track: guarded(async (call: TrackCall, broker) =>
      (await providerOf(call.provider)).track(
        { ...baseFor(call, broker), forced: call.forced ?? [], carriers: call.carriers ?? {} },
        call.rawConfig,
        call.rawSecret,
        call.trackingNumbers,
      ),
    ),

    checkTrackingNumber: guarded(async (call: CheckNumberCall) =>
      (await providerOf(call.provider)).checkTrackingNumber(call.trackingNumber),
    ),

    readLive: guarded(async (call: LiveCall, broker) =>
      (await providerOf(call.provider)).readLive(
        baseFor(call, broker),
        call.rawConfig,
        call.rawSecret,
        call.target,
      ),
    ),

    // No `http`: the clock stays at the core's time when the call started.
    parseEmail: guarded(async (call: EmailCall, broker) =>
      (await providerOf(call.provider)).parseEmail(
        {
          clock: { now: () => new Date(call.now) },
          logger: loggerFor(broker),
          reportUnknown: (kind, key) => {
            tell(broker, CAPABILITY.reportUnknown, { kind, key } satisfies UnknownRequest);
          },
        },
        call.email,
      ),
    ),

    runAction: guarded(async (call: ActionWireCall, broker) => {
      const controller = new AbortController();
      // Every job capability's answer says whether the job was cancelled: that aborts the signal.
      const ask = async (capability: string, args: unknown): Promise<void> => {
        const answer = (await broker.request(capability, args)) as JobAnswer;
        if (answer.cancelled) controller.abort();
      };
      let checkpoint = call.checkpoint;
      return (await providerOf(call.provider)).runAction(
        baseFor(call, broker),
        call.rawConfig,
        call.rawSecret,
        {
          actionId: call.actionId,
          input: call.input,
          signal: controller.signal,
          checkpoint: {
            load: () => checkpoint,
            async save(value) {
              await ask(CAPABILITY.jobCheckpoint, value);
              checkpoint = value;
            },
          },
          progress(update) {
            ask(CAPABILITY.jobProgress, update).catch(() => undefined);
          },
          emit: (batch) => ask(CAPABILITY.jobEmit, batch),
          wait: (ms) => ask(CAPABILITY.jobWait, ms),
        },
      );
    }),

    signInTurn: guarded(async (call: SignInTurnCall, broker) => {
      const { clock, http } = connect(call, broker);
      return (await providerOf(call.provider)).signInTurn({
        action: call.action,
        flowId: call.flowId,
        kind: call.kind,
        rawConfig: call.rawConfig,
        http,
        clock,
        ...(call.state === undefined ? {} : { state: call.state }),
        ...(call.input === undefined ? {} : { input: call.input }),
      });
    }),
  };
}

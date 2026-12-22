import { afterEach, describe, expect, it } from "vitest";
import {
  CRASH_PAUSE_MS,
  Sandbox,
  SandboxCrashedError,
  SandboxDisabledError,
  SandboxTimeoutError,
  type Capability,
} from "../../src/sandbox/host.js";
import {
  coreTransport,
  HostLimiter,
  HostNotAllowedError,
  ProviderHttp,
} from "../../src/provider/http.js";
import { brokeredTransport, httpCapability } from "../../src/sandbox/http.js";
import { CookieJar } from "../../src/provider/cookies.js";
import { FakeClock } from "../helpers.js";
import { testManifest } from "../manifests.js";
import { networkAllowList } from "../../src/provider/manifest.js";
import { isolated } from "../../src/sandbox/providers.js";
import { InvalidConnectionConfigError } from "../../src/engine/registry.js";
import { fakeShop, FakeWorld } from "../fakes/carriers.js";

const started: Sandbox[] = [];

function sandbox(
  idleMs?: number,
  guest = new URL("../fakes/sandbox-guest.ts", import.meta.url),
  clock = new FakeClock(),
): Sandbox {
  const box = new Sandbox({
    child: new URL("../../src/sandbox/child.ts", import.meta.url),
    guest,
    memoryMb: 64,
    clock,
    rebuildError: (wire) => Object.assign(new Error(wire.message), wire),
    ...(idleMs === undefined ? {} : { idleMs }),
  });
  started.push(box);
  return box;
}

const none = { capabilities: {}, timeoutMs: 5_000 };

afterEach(() => {
  for (const box of started.splice(0)) box.stop();
});

describe("sandbox", () => {
  it("runs a guest method and returns its value, bytes included", async () => {
    const box = sandbox();
    const args = { text: "hello", bytes: new Uint8Array([1, 2, 3]) };
    await expect(box.call("echo", args, none)).resolves.toEqual(args);
    await expect(box.call("toString", null, none)).rejects.toThrow(/no method toString/);
  });

  it("keeps the child off the files, the network, other processes and the environment", async () => {
    process.env["SANDBOX_TEST_SECRET"] = "must-not-leak";
    try {
      await expect(sandbox().call("probe", null, none)).resolves.toEqual({
        read: "ERR_ACCESS_DENIED",
        write: "ERR_ACCESS_DENIED",
        connect: "ERR_ACCESS_DENIED",
        spawn: "ERR_ACCESS_DENIED",
        inherited: null,
      });
    } finally {
      delete process.env["SANDBOX_TEST_SECRET"];
    }
  });

  it("answers only the capabilities granted to the call, and only while it runs", async () => {
    const box = sandbox();
    const echo: Capability = (args) => Promise.resolve({ echoed: args });
    await expect(
      box.call(
        "ask",
        { capability: "echo", payload: 7 },
        { capabilities: { echo }, timeoutMs: 5_000 },
      ),
    ).resolves.toEqual({ echoed: 7 });
    await expect(
      box.call(
        "ask",
        { capability: "secret", payload: null },
        { capabilities: { echo }, timeoutMs: 5_000 },
      ),
    ).rejects.toThrow(/may not use secret/);
    await box.call("keep", null, { capabilities: { echo }, timeoutMs: 5_000 });
    await expect(
      box.call("late", null, { capabilities: { echo }, timeoutMs: 5_000 }),
    ).rejects.toThrow(/may not use echo/);
  });

  it("refuses names from the object prototype and survives a capability that throws", async () => {
    const box = sandbox();
    const throws: Capability = () => {
      throw new Error("thrown, not rejected");
    };
    for (const name of ["toString", "constructor", "__proto__", "hasOwnProperty"]) {
      await expect(
        box.call(
          "ask",
          { capability: name, payload: null },
          { capabilities: {}, timeoutMs: 5_000 },
        ),
      ).rejects.toThrow(new RegExp(`may not use ${name}`));
    }
    await expect(
      box.call(
        "ask",
        { capability: "throws", payload: null },
        { capabilities: { throws }, timeoutMs: 5_000 },
      ),
    ).rejects.toThrow(/thrown, not rejected/);
    await expect(box.call("echo", 1, none)).resolves.toBe(1);
  });

  it("carries a capability's error and the guest's errors with their name and wait", async () => {
    const box = sandbox();
    const limited: Capability = () =>
      Promise.reject(
        Object.assign(new Error("slow down"), { name: "RateLimitedError", retryAfterSeconds: 30 }),
      );
    await expect(
      box.call(
        "ask",
        { capability: "http", payload: null },
        { capabilities: { http: limited }, timeoutMs: 5_000 },
      ),
    ).rejects.toMatchObject({ name: "RateLimitedError", retryAfterSeconds: 30 });
    await expect(box.call("fail", { name: "SignInRejectedError" }, none)).rejects.toMatchObject({
      name: "SignInRejectedError",
      message: "SignInRejectedError from the guest",
    });
  });

  it("fails only the call that runs too long while the child still answers (AU-1-42)", async () => {
    const box = sandbox();
    let signal: AbortSignal | undefined;
    const held: Capability = (_args, ended) => {
      signal = ended;
      return new Promise(() => undefined);
    };
    const other = box.call("wait", 1_000, none);
    await expect(
      box.call(
        "ask",
        { capability: "held", payload: null },
        { capabilities: { held }, timeoutMs: 300 },
      ),
    ).rejects.toBeInstanceOf(SandboxTimeoutError);
    // The capability work it started is told to stop; the other call goes on.
    expect(signal?.aborted).toBe(true);
    await expect(other).resolves.toBeUndefined();
    await expect(box.call("echo", 1, none)).resolves.toBe(1);
  });

  it("kills a child whose loop is stuck and starts a fresh one for the next call", async () => {
    const box = sandbox();
    const other = box.call("wait", 60_000, { capabilities: {}, timeoutMs: 60_000 });
    await expect(
      box.call("spin", null, { capabilities: {}, timeoutMs: 300 }),
    ).rejects.toBeInstanceOf(SandboxTimeoutError);
    await expect(other).rejects.toBeInstanceOf(SandboxCrashedError);
    await expect(box.call("echo", 1, none)).resolves.toBe(1);
  });

  it("says why when the guest throws while loading", async () => {
    const box = sandbox(undefined, new URL("../fakes/sandbox-guest-throws.ts", import.meta.url));
    const failed = box.call("echo", null, none);
    await expect(failed).rejects.toBeInstanceOf(SandboxCrashedError);
    await expect(failed).rejects.toThrow(
      "The code did not start: permissions.user_agent and http.userAgent must come together",
    );
  });

  it("switches itself off after three crashes, until enabled again", async () => {
    const box = sandbox();
    for (let crash = 0; crash < 3; crash += 1) {
      await expect(box.call("crash", null, none)).rejects.toBeInstanceOf(SandboxCrashedError);
    }
    await expect(box.call("echo", 1, none)).rejects.toBeInstanceOf(SandboxDisabledError);
    box.enable();
    await expect(box.call("echo", 2, none)).resolves.toBe(2);
  });

  it("comes back on its own after the pause, which doubles when it crashes again (AU-1-42)", async () => {
    const clock = new FakeClock();
    const box = sandbox(undefined, undefined, clock);
    const crashThrice = async (): Promise<void> => {
      for (let crash = 0; crash < 3; crash += 1) {
        await expect(box.call("crash", null, none)).rejects.toBeInstanceOf(SandboxCrashedError);
      }
    };
    expect(box.pausedUntil).toBeNull();
    await crashThrice();
    expect(box.pausedUntil).toBe(new Date(clock.now().getTime() + CRASH_PAUSE_MS).toISOString());
    clock.advance(CRASH_PAUSE_MS - 1);
    await expect(box.call("echo", 1, none)).rejects.toBeInstanceOf(SandboxDisabledError);
    clock.advance(1);
    await crashThrice();
    clock.advance(CRASH_PAUSE_MS);
    await expect(box.call("echo", 2, none)).rejects.toBeInstanceOf(SandboxDisabledError);
    clock.advance(CRASH_PAUSE_MS);
    await expect(box.call("echo", 3, none)).resolves.toBe(3);
    expect(box.pausedUntil).toBeNull();
  });
});

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe("sandbox when idle", () => {
  it("stops the child after the idle time and starts a new one with the next call", async () => {
    const box = sandbox(300);
    const first = await box.call("pid", null, none);
    await pause(700);
    const second = await box.call("pid", null, none);
    expect(second).not.toBe(first);
  });

  it("keeps the child while calls come more often than the idle time", async () => {
    const box = sandbox(600);
    const first = await box.call("pid", null, none);
    for (let poll = 0; poll < 4; poll += 1) {
      await pause(250);
      await expect(box.call("pid", null, none)).resolves.toBe(first);
    }
  });

  it("never stops a call that runs longer than the idle time", async () => {
    const box = sandbox(300);
    const first = await box.call("pid", null, none);
    await expect(box.call("wait", 900, none)).resolves.toBeUndefined();
    await expect(box.call("pid", null, none)).resolves.toBe(first);
  });

  it("waits for every call in flight, not only the last one to start", async () => {
    const box = sandbox(300);
    const first = await box.call("pid", null, none);
    const long = box.call("wait", 900, none);
    await expect(box.call("pid", null, none)).resolves.toBe(first);
    await expect(long).resolves.toBeUndefined();
    await expect(box.call("pid", null, none)).resolves.toBe(first);
  });
});

describe("HTTP across the sandbox boundary", () => {
  it("sends each hop through the core's transport, cookies and form bodies intact", async () => {
    const clock = new FakeClock();
    const seen: string[] = [];
    const transport = coreTransport(
      { limits: {} },
      networkAllowList(
        testManifest("bridge", {
          permissions: { network: [{ host: ".carrier.example", reason: "Tracking data." }] },
        }),
        {},
      ),
      new HostLimiter(clock, () => Promise.resolve()),
      clock,
      async (url, init) => {
        seen.push(
          `${init.method ?? "GET"} ${url.hostname}${url.pathname} ${init.body instanceof URLSearchParams ? init.body.toString() : ""}`,
        );
        if (url.pathname === "/login") {
          const headers = new Headers({ location: "/home" });
          headers.append("set-cookie", "a=1; Path=/");
          headers.append("set-cookie", "b=2; Path=/");
          return Promise.resolve(new Response(null, { status: 302, headers }));
        }
        if (url.pathname === "/away") {
          return Promise.resolve(
            new Response(null, { status: 302, headers: { location: "https://evil.example/" } }),
          );
        }
        return Promise.resolve(
          new Response(`cookie=${new Headers(init.headers).get("cookie") ?? ""}`),
        );
      },
    );
    const capability = httpCapability(transport);
    // What IPC does to every message: a structured clone each way.
    const http = new ProviderHttp(
      brokeredTransport({
        request: async (_capability, args) =>
          structuredClone(await capability(structuredClone(args), new AbortController().signal)),
      }),
    );
    const jar = new CookieJar();
    const response = await http.request(new URL("https://www.carrier.example/login"), {
      method: "POST",
      body: new URLSearchParams({ user: "u" }),
      jar,
    });
    expect(response.body).toBe("cookie=a=1; b=2");
    expect(seen).toEqual([
      "POST www.carrier.example/login user=u",
      "GET www.carrier.example/home ",
    ]);
    await expect(http.request(new URL("https://www.carrier.example/away"))).rejects.toBeInstanceOf(
      HostNotAllowedError,
    );
  });
});

describe("providers in the pool", () => {
  it("checks a finished sign-in's secret again in the core, whatever the guest says", async () => {
    let answer: unknown = { secret: { refreshToken: 5 } };
    const pool = { call: () => Promise.resolve(answer) } as unknown as Sandbox;
    const shop = isolated(fakeShop(new FakeWorld()), pool);
    const turn = {
      action: "continue" as const,
      flowId: "interactive",
      kind: "shop" as const,
      rawConfig: {},
      // Never asked: the pool's answer is made up here.
      http: { transport: undefined } as never,
      clock: new FakeClock(),
    };
    await expect(shop.signInTurn(turn)).rejects.toBeInstanceOf(InvalidConnectionConfigError);
    answer = { secret: { refreshToken: "rt-1" } };
    await expect(shop.signInTurn(turn)).resolves.toEqual({ secret: { refreshToken: "rt-1" } });
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { tailscaleEnv } from "../../src/tailscale/env.js";
import { TailscaleError } from "../../src/tailscale/service.js";
import {
  combinationProblem,
  isCidr,
  parseServe,
  tailscaleSettingsSchema,
} from "../../src/tailscale/state.js";
import { FakeTailscale } from "../fake-tailscale.js";
import { createTestContext, type TestContext } from "../helpers.js";

/* A made-up tailnet; every name, address and key here is invented. */

const KEY = ["tskey", "auth", "madeUp0123456789"].join("-");

let context: TestContext | undefined;
afterEach(async () => {
  await context?.close();
  context = undefined;
});

async function setUp(fake: FakeTailscale, defaults: Parameters<FakeTailscale["env"]>[0] = {}) {
  context = await createTestContext({ tailscaleEnv: fake.env(defaults) });
  return context.services.tailscale;
}

const issues = (value: unknown): string[] => {
  const parsed = tailscaleSettingsSchema.safeParse(value);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
};

describe("Tailscale settings", () => {
  it("accept CIDR routes and refuse anything else", () => {
    expect(isCidr("192.168.1.0/24")).toBe(true);
    expect(isCidr("fd00::/8")).toBe(true);
    expect(isCidr("192.168.1.0/33")).toBe(false);
    expect(isCidr("192.168.1.0")).toBe(false);
    expect(isCidr("example/24")).toBe(false);
    expect(issues({ advertise_routes: ["10.0.0.0/8", "nope"] })).toHaveLength(1);
  });

  it("refuse dangerous and panel-controlled options, naming the flag", () => {
    expect(issues({ extra_args: ["--login-server=https://example.com"] })).toEqual([]);
    expect(issues({ extra_args: ["--auth-key=file:/x"] })[0]).toMatch(/^--auth-key is not allowed/);
    expect(issues({ extra_args: ["--hostname=other"] })[0]).toMatch(/machine name/);
    expect(issues({ extra_args: ["--Socket=/x"] })[0]).toMatch(/--Socket is not allowed/);
    expect(issues({ extra_args: ["rm -rf /"] })[0]).toMatch(/--name=value/);
    expect(issues({ tailscaled_args: ["--tun=tailscale0"] })[0]).toMatch(/userspace/);
    expect(issues({ tailscaled_args: ["--port=41641"] })).toEqual([]);
  });

  it("allow Funnel only with HTTPS or TCP on 443, 8443 or 10000", () => {
    const fake = new FakeTailscale();
    const base = fake.env().defaults;
    expect(combinationProblem({ ...base, publish: "public" })).toBeNull();
    expect(combinationProblem({ ...base, publish: "public", serve_protocol: "http" })).toMatch(
      /HTTPS or TCP/,
    );
    expect(combinationProblem({ ...base, publish: "public", serve_protocol_port: 444 })).toMatch(
      /443, 8443, 10000/,
    );
    expect(
      combinationProblem({ ...base, serve_protocol: "http", serve_protocol_port: 81 }),
    ).toBeNull();
  });

  it("take their defaults from the TS_* variables, and stop the start on an invalid one", () => {
    const env = tailscaleEnv(
      {
        TS_HOSTNAME: "Parcels",
        TS_ROUTES: "10.0.0.0/8, 192.168.1.0/24",
        TS_SSH: "true",
        TS_SERVE_HTTP: "false",
        TS_EXTRA_ARGS: "--operator=node",
      },
      3000,
    );
    expect(env.cli).toBeNull();
    expect(env.stateDirSet).toBe(false);
    expect(env.defaults).toMatchObject({
      hostname: "parcels",
      advertise_routes: ["10.0.0.0/8", "192.168.1.0/24"],
      ssh: true,
      serve_http: false,
      serve_port: 3000,
      extra_args: ["--operator=node"],
    });
    expect(() => tailscaleEnv({ TS_ROUTES: "everything" }, 3000)).toThrow(/TS_\*/);
  });

  it("read what is published", () => {
    expect(parseServe("{}")).toEqual({ mode: "off", hosts: [] });
    expect(
      parseServe(
        JSON.stringify({
          TCP: { "443": { HTTPS: true } },
          Web: { "a.example.ts.net:443": {} },
          AllowFunnel: { "a.example.ts.net:443": true },
        }),
      ),
    ).toEqual({ mode: "public", hosts: ["a.example.ts.net"] });
  });
});

describe("the Tailscale service", () => {
  it("publishes on https and http at start, and lists exit nodes", async () => {
    const fake = new FakeTailscale();
    const service = await setUp(fake);
    await service.start();
    expect([...fake.serve]).toEqual([
      ["443", "https"],
      ["80", "http"],
    ]);
    const view = await service.view();
    expect(view.published).toBe("tailnet");
    expect(view.status?.dnsName).toBe(fake.dnsName);
    expect(view.status?.exitNodes).toEqual([
      { ip: "100.64.0.20", name: "exit-box", online: true, active: false },
    ]);
  });

  it("switches tailnet, off and tailnet again live, and renames", async () => {
    const fake = new FakeTailscale();
    const service = await setUp(fake);
    await service.start();
    await service.update({ publish: "off" });
    expect(fake.serve.size).toBe(0);
    await service.update({ publish: "tailnet", serve_http: false });
    expect([...fake.serve]).toEqual([["443", "https"]]);
    await service.update({ hostname: "parcels" });
    expect(fake.hostname).toBe("parcels");
    expect((await service.view()).overridden).toEqual(["publish", "serve_http", "hostname"]);
    await service.update({ enabled: false });
    expect(fake.backend).toBe("Stopped");
    await service.update({ enabled: true });
    expect(fake.backend).toBe("Running");
  });

  it("refuses Funnel the tailnet does not allow, saving nothing and keeping what is published", async () => {
    const fake = new FakeTailscale();
    fake.funnelAllowed = false;
    const service = await setUp(fake);
    await service.start();
    await expect(service.update({ publish: "public" })).rejects.toThrow(/node attribute "funnel"/);
    expect(service.settings.publish).toBe("tailnet");
    expect(fake.serve.get("443")).toBe("https");
    // Refused with a new name too: the machine keeps its name (AU-1-103).
    const before = fake.hostname;
    await expect(service.update({ publish: "public", hostname: "renamed" })).rejects.toThrow(
      /node attribute "funnel"/,
    );
    expect(fake.hostname).toBe(before);
  });

  it("believes 127.0.0.1 only while tailscale serve proxies over HTTP (AU-1-103)", async () => {
    const fake = new FakeTailscale();
    const service = await setUp(fake);
    await service.start();
    expect(service.forwardsClients).toBe(true);
    await service.update({ serve_protocol: "tcp" });
    expect(service.forwardsClients).toBe(false);
    await service.update({ serve_protocol: "https", publish: "off" });
    expect(service.forwardsClients).toBe(false);
  });

  it("puts the publishing back when tailscale refuses Funnel", async () => {
    const fake = new FakeTailscale();
    const service = await setUp(fake);
    await service.start();
    fake.failNext = { command: "funnel", message: "Funnel not available; made-up reason" };
    const error = await service.update({ publish: "public" }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TailscaleError);
    expect((error as Error).message).toBe("Funnel not available; made-up reason");
    expect(fake.serve.get("443")).toBe("https");
    expect(service.settings.publish).toBe("tailnet");
  });

  it("restarts tailscaled for new arguments, and with the old ones when they fail", async () => {
    const fake = new FakeTailscale();
    const service = await setUp(fake);
    await service.start();
    await service.update({ tailscaled_args: ["--port=41641"] });
    expect(fake.daemonStarts).toEqual([[], ["--port=41641"]]);
    fake.badDaemonArg = "--verbose=9";
    await expect(service.update({ tailscaled_args: ["--verbose=9"] })).rejects.toThrow(
      /previous arguments/,
    );
    expect(fake.daemonStarts.at(-1)).toEqual(["--port=41641"]);
    expect(service.settings.tailscaled_args).toEqual(["--port=41641"]);
  });

  it("starts tailscaled again when it died, on its own and when settings are saved (AU-1-54)", async () => {
    vi.useFakeTimers();
    try {
      const fake = new FakeTailscale();
      const service = await setUp(fake);
      await service.start();
      expect(fake.daemonStarts).toEqual([[]]);
      // It dies; the next look starts it again with the same arguments.
      fake.daemonRunning = false;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fake.daemonStarts).toEqual([[], []]);
      expect(fake.daemonRunning).toBe(true);
      // Dead again: saving unchanged arguments starts it too instead of returning early.
      fake.daemonRunning = false;
      await service.update({ tailscaled_args: [] });
      expect(fake.daemonStarts).toEqual([[], [], []]);
      await service.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("signs in with a key through a private file, never on the command line", async () => {
    const fake = new FakeTailscale();
    fake.backend = "NeedsLogin";
    const service = await setUp(fake);
    expect(await service.signIn(KEY)).toBeNull();
    expect(fake.keysRead).toEqual([KEY]);
    expect(fake.commands.flat().join(" ")).not.toContain(KEY);
    expect(fake.backend).toBe("Running");
    await expect(service.signIn(null)).rejects.toThrow(/sign out first/);
  });

  it("signs in with a login link and publishes once the login is done", async () => {
    const fake = new FakeTailscale();
    fake.backend = "NeedsLogin";
    const service = await setUp(fake);
    expect(await service.signIn(null)).toBe("https://login.example.com/a/made-up");
    expect((await service.view()).loginPending).toBe(true);
    fake.finishLogin?.();
    await service.update({});
    expect(fake.serve.get("443")).toBe("https");
    await service.signOut();
    expect(fake.backend).toBe("NeedsLogin");
  });

  it("is unavailable without TS_STATE_DIR", async () => {
    context = await createTestContext();
    const view = await context.services.tailscale.view();
    expect(view).toMatchObject({ available: false, stateDirSet: false, status: null });
    await expect(context.services.tailscale.update({ ssh: true })).rejects.toThrow(/not set up/);
  });
});

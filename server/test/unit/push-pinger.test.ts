import { afterEach, describe, expect, it, vi } from "vitest";
import type { FetchLike } from "../../src/net/guarded-fetch.js";
import { MAX_PUSH_FAILURES } from "../../src/push/endpoints.js";
import { PUSH_INTERVAL_MS } from "../../src/push/pinger.js";
import { createTestContext, type TestContext } from "../helpers.js";

const ID = "made-up-install-id-0000000001";
const ENDPOINT = "https://push.example.test/upAbCdEf0123456789";

let context: TestContext | undefined;
afterEach(async () => {
  vi.useRealTimers();
  context?.services.pushPinger.stop();
  await context?.close();
  context = undefined;
});

async function setUp(status: () => number): Promise<{
  ctx: TestContext;
  fetchImpl: ReturnType<typeof vi.fn<FetchLike>>;
}> {
  const fetchImpl = vi.fn<FetchLike>(() =>
    Promise.resolve(new Response(null, { status: status() })),
  );
  const ctx = await createTestContext({ fetchImpl });
  context = ctx;
  await ctx.services.pushEndpoints.put({ id: ID, endpoint: ENDPOINT, name: "P", loginId: null });
  return { ctx, fetchImpl };
}

describe("push pings", () => {
  it("are coalesced: one per 30 seconds, a change within the window gets one trailing ping", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { ctx, fetchImpl } = await setUp(() => 200);
    const pinger = ctx.services.pushPinger;
    await pinger.pingAll();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    ctx.clock.advance(10_000);
    await pinger.pingAll();
    await pinger.pingAll();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    ctx.clock.advance(PUSH_INTERVAL_MS - 10_000);
    await vi.advanceTimersByTimeAsync(PUSH_INTERVAL_MS - 10_000);
    await vi.waitFor(() => {
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });
    await vi.advanceTimersByTimeAsync(PUSH_INTERVAL_MS);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("remove an endpoint the push service says is gone", async () => {
    const { ctx } = await setUp(() => 410);
    await ctx.services.pushPinger.pingAll();
    expect(await ctx.services.pushEndpoints.list()).toEqual([]);
  });

  it("count failures, reset them on success and drop the endpoint after too many", async () => {
    let status = 500;
    const { ctx } = await setUp(() => status);
    const pinger = ctx.services.pushPinger;
    await pinger.pingAll();
    ctx.clock.advance(PUSH_INTERVAL_MS);
    await pinger.pingAll();
    expect(await ctx.services.pushEndpoints.list()).toMatchObject([{ failures: 2 }]);

    status = 200;
    ctx.clock.advance(PUSH_INTERVAL_MS);
    await pinger.pingAll();
    const [row] = await ctx.services.pushEndpoints.list();
    expect(row).toMatchObject({ failures: 0, last_ok_at: ctx.clock.now().toISOString() });

    status = 503;
    for (let attempt = 1; attempt < MAX_PUSH_FAILURES; attempt += 1) {
      ctx.clock.advance(PUSH_INTERVAL_MS);
      await pinger.pingAll();
    }
    expect(await ctx.services.pushEndpoints.list()).toMatchObject([
      { failures: MAX_PUSH_FAILURES - 1 },
    ]);
    ctx.clock.advance(PUSH_INTERVAL_MS);
    await pinger.pingAll();
    expect(await ctx.services.pushEndpoints.list()).toEqual([]);
  });

  it("count a network error as a failure", async () => {
    const { ctx, fetchImpl } = await setUp(() => 200);
    fetchImpl.mockRejectedValueOnce(new Error("connect refused"));
    await ctx.services.pushPinger.pingAll();
    expect(await ctx.services.pushEndpoints.list()).toMatchObject([{ failures: 1 }]);
  });
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeJobs, JobWorld } from "../fakes/jobs.js";
import { createTestContext, signIn, type TestContext } from "../helpers.js";

/* Made-up shop, order and product names. */
let context: TestContext;
let connectionId: string;

beforeEach(async () => {
  context = await createTestContext({ providers: [fakeJobs(new JobWorld())] });
  const app = await context.app();
  const session = await signIn(context, app);
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/connections",
    headers: { cookie: session.cookie, "x-csrf-token": session.csrf },
    payload: { provider: "fakejobs", kind: "account", label: "Shop", config: {} },
  });
  connectionId = response.json<{ id: string }>().id;
});

afterEach(async () => {
  await context.close();
});

async function report(items: readonly string[]): Promise<void> {
  await context.services.reconciler.ingest(
    connectionId,
    {
      snapshots: [],
      orders: [
        {
          order: { shop: "fakeshop", orderNumber: "ORDER-LINES" },
          status: "ordered",
          at: context.clock.now().toISOString(),
          items: [...items],
          total: null,
          payment: false,
        },
      ],
      complete: false,
    },
    [],
  );
}

async function lines(): Promise<string[]> {
  const rows = await context.services.db
    .selectFrom("order_items")
    .select("title")
    .orderBy("position")
    .execute();
  return rows.map((row) => row.title);
}

describe("order lines from several emails (AU-1-66)", () => {
  it("keeps a whole title apart from a longer one that starts the same", async () => {
    await report(["Phone X"]);
    await report(["Phone X Case"]);
    expect(await lines()).toEqual(["Phone X", "Phone X Case"]);
  });

  it("takes a title cut short as the line it starts, either way round", async () => {
    await report(["Example kettle…"]);
    await report(["Example kettle, red", "Example kettle"]);
    expect(await lines()).toEqual(["Example kettle…"]);
  });
});

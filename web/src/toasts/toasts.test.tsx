import { act, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockApi, parcelDetail, renderApp, SIGNED_IN } from "../test/helpers";
import { newsOf } from "./news";
import { currentToasts, dismissToast, showToast } from "./store";
import { TOAST_MS } from "./Toasts";

const parcel = parcelDetail({ display_name: "Lamp", raw_status: "Sorted" });
const news = (type: string, payload: unknown) => newsOf(type, JSON.stringify(payload));

describe("the toast for a live event", () => {
  it("names new parcels, orders and returns", () => {
    expect(news("parcel.registered", { parcel })).toMatchObject({
      title: "New parcel",
      text: "Lamp",
    });
    expect(news("order.created", { id: "o1", order_number: "N-1" })).toMatchObject({
      title: "New order",
      text: "N-1",
      subject: { kind: "order", id: "o1" },
    });
    const back = { order_id: "o1", order_number: "N-1", status: "refunded" };
    expect(news("return.updated", { return: back })?.text).toBe("Refunded");
  });

  it("says what changed about a parcel", () => {
    const text = (changes: unknown) => news("parcel.updated", { parcel, changes })?.text;
    expect(text({ stops_away: { old: 5, new: 4 } })).toBe("4 stops away");
    expect(text({ scan: { old: null, new: "Arrived" } })).toBe("Arrived");
    expect(text({ raw_status: { old: null, new: "Sorted" } })).toBe("Sorted");
  });

  it("tells of failures, not of runs that found nothing", () => {
    const connection = { id: "c1", label: "DHL" };
    const run = (ok: boolean, state: string) =>
      news("connection.run_finished", { connection, ok, state, state_reason: null });
    expect(run(false, "error")).toMatchObject({ title: "DHL failed", error: true });
    expect(run(true, "ok")).toBeNull();
    expect(run(true, "idle")).toBeNull();
    expect(news("backup.finished", { ok: false })?.error).toBe(true);
    expect(news("job.finished", { connection, job: { id: "j", state: "done" } })).toBeNull();
    expect(news("health.changed", { checks: { database: "unavailable" } })?.text).toBe("Database");
    expect(news("health.changed", { checks: { connections: "degraded" } })).toBeNull();
  });

  it("is none for changes made here, other events and broken data", () => {
    expect(news("order.updated", { id: "o1", display_name: "Renamed" })).toBeNull();
    expect(news("parcel.live_updated", { parcel })).toBeNull();
    expect(newsOf("parcel.updated", "broken")).toBeNull();
  });
});

describe("toasts", () => {
  afterEach(() => {
    vi.useRealTimers();
    for (const toast of currentToasts()) dismissToast(toast.key);
  });

  const about = (id: string, text: string) =>
    ({ subject: { kind: "parcel", id }, title: "Lamp", text }) as const;

  it("replace an older one about the same parcel, and are never more than four", () => {
    for (const id of ["a", "b", "a", "c", "d", "e"]) showToast(about(id, id));
    expect(currentToasts().map((toast) => toast.text)).toEqual(["a", "c", "d", "e"]);
  });

  it("go away by themselves", async () => {
    mockApi({ "GET /api/v1/session": () => ({ body: SIGNED_IN }) });
    renderApp("/nowhere");
    await screen.findByRole("log");
    vi.useFakeTimers();
    act(() => {
      showToast(about("a", "4 stops away"));
    });
    expect(screen.getByText("4 stops away")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(TOAST_MS);
    });
    expect(screen.queryByText("4 stops away")).toBeNull();
  });
});

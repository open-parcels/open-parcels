import { afterEach, describe, expect, it, vi } from "vitest";
import { displayZone, wallTime } from "./zone";

describe("the zone times are shown in", () => {
  it("is the server's, also when the browser hides its own behind UTC", () => {
    expect(displayZone("Europe/Berlin", "UTC")).toBe("Europe/Berlin");
  });

  it("is the browser's when the server has none set or the page was not filled in", () => {
    expect(displayZone("UTC", "Europe/Paris")).toBe("Europe/Paris");
    expect(displayZone(null, "Europe/Paris")).toBe("Europe/Paris");
    expect(displayZone("%OPENPARCELS_TIMEZONE%", "Europe/Paris")).toBe("Europe/Paris");
  });

  it("gives the wall clock there, in winter and summer and at midnight", () => {
    expect(wallTime(new Date("2026-12-03T14:00:00Z"), "Europe/Berlin")).toBe("2026-12-03T15:00:00");
    expect(wallTime(new Date("2026-07-03T22:00:00Z"), "Europe/Berlin")).toBe("2026-07-04T00:00:00");
  });
});

describe("formatted times on a page from a server in Berlin", () => {
  afterEach(() => {
    document.head.innerHTML = "";
    vi.resetModules();
  });

  it("follow the server's zone, and a step without a time shows its day only", async () => {
    document.head.innerHTML = '<meta name="open-parcels-time-zone" content="Europe/Berlin">';
    vi.resetModules();
    const { formatAge, formatMoment, formatWindow } = await import("./format");
    expect(formatWindow("2026-12-03T14:00:00.000Z", "2026-12-03T17:00:00.000Z")).toMatch(
      /3:00.*6:00|15:00.*18:00/,
    );
    expect(formatMoment("2026-12-03T16:12:00.000Z")).toMatch(/2026.*(5:12|17:12)/);
    const now = Date.parse("2026-12-03T05:17:00.000Z");
    const scan = formatAge("2026-12-03T05:12:00.000Z", now);
    expect(scan.text).toBe("5 minutes ago");
    expect(scan.exact).toMatch(/6:12:00.*(GMT\+1|CET)/);
    const today = formatAge("2026-12-02T23:00:00.000Z", now);
    expect(today.text).toBe("today");
    expect(today.exact).toMatch(/3/);
    expect(today.exact).not.toContain(":");
  });
});

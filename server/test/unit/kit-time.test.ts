import { describe, expect, it } from "vitest";
import { epochIso, isoTime, zonedIso } from "../../src/provider/kit/time.js";

/* OP-120: the time kit, table by table. */

describe("zonedIso", () => {
  it.each([
    // Europe/Berlin: winter UTC+1, summer UTC+2 (clocks change 29 March and 25 October 2026).
    {
      zone: "Europe/Berlin",
      time: { year: 2026, month: 1, day: 15, hour: 12 },
      expected: "2026-01-15T11:00:00.000Z",
    },
    {
      zone: "Europe/Berlin",
      time: { year: 2026, month: 3, day: 28, hour: 12 },
      expected: "2026-03-28T11:00:00.000Z",
    },
    {
      zone: "Europe/Berlin",
      time: { year: 2026, month: 3, day: 30, hour: 12 },
      expected: "2026-03-30T10:00:00.000Z",
    },
    {
      zone: "Europe/Berlin",
      time: { year: 2026, month: 7, day: 1, hour: 12 },
      expected: "2026-07-01T10:00:00.000Z",
    },
    {
      zone: "Europe/Berlin",
      time: { year: 2026, month: 10, day: 26, hour: 12 },
      expected: "2026-10-26T11:00:00.000Z",
    },
    // America/New_York: winter UTC-5, summer UTC-4 (8 March and 1 November 2026).
    {
      zone: "America/New_York",
      time: { year: 2026, month: 3, day: 7, hour: 12 },
      expected: "2026-03-07T17:00:00.000Z",
    },
    {
      zone: "America/New_York",
      time: { year: 2026, month: 3, day: 9, hour: 12 },
      expected: "2026-03-09T16:00:00.000Z",
    },
    {
      zone: "America/New_York",
      time: { year: 2026, month: 11, day: 2, hour: 12 },
      expected: "2026-11-02T17:00:00.000Z",
    },
  ])("$zone $time is $expected", ({ zone, time, expected }) => {
    expect(zonedIso(time, zone)).toBe(expected);
  });

  it.each([
    ["31 February", { year: 2026, month: 2, day: 31 }],
    ["29 February of a common year", { year: 2026, month: 2, day: 29 }],
    ["24:00", { year: 2026, month: 5, day: 1, hour: 24 }],
    ["minute 60", { year: 2026, month: 5, day: 1, hour: 10, minute: 60 }],
  ])("rejects %s", (_name, time) => {
    expect(zonedIso(time, "Europe/Berlin")).toBeNull();
  });

  it("rejects a zone the runtime does not know", () => {
    expect(zonedIso({ year: 2026, month: 5, day: 1 }, "Mars/Olympus_Mons")).toBeNull();
  });
});

describe("epochIso", () => {
  it.each([
    ["seconds read as seconds", 1_800_000_000, "s", "2027-01-15T08:00:00.000Z"],
    ["milliseconds read as milliseconds", 1_800_000_000_000, "ms", "2027-01-15T08:00:00.000Z"],
    ["auto: a small value is seconds", 1_800_000_000, "auto", "2027-01-15T08:00:00.000Z"],
    ["auto: a large value is milliseconds", 1_800_000_000_000, "auto", "2027-01-15T08:00:00.000Z"],
    ["seconds misread as milliseconds", 1_800_000_000, "ms", "1970-01-21T20:00:00.000Z"],
  ] as const)("%s", (_name, value, unit, expected) => {
    expect(epochIso(value, unit)).toBe(expected);
  });

  it("drops implausible instants when asked, and anything that is not a number", () => {
    expect(epochIso(1_800_000_000, "ms", { plausible: true })).toBeNull();
    expect(epochIso(42, "auto", { plausible: true })).toBeNull();
    expect(epochIso("1800000000", "s")).toBeNull();
    expect(epochIso(Number.NaN, "s")).toBeNull();
  });
});

describe("isoTime", () => {
  it.each([
    ["an offset is kept", "2026-07-01T12:00:00+02:00", "2026-07-01T10:00:00.000Z"],
    ["Z is UTC", "2026-07-01T12:00:00Z", "2026-07-01T12:00:00.000Z"],
    ["a space for the T", "2026-07-01 12:00:00+02:00", "2026-07-01T10:00:00.000Z"],
    ["no offset: the carrier's zone", "2026-07-01T12:00:00", "2026-07-01T10:00:00.000Z"],
    ["no offset in winter", "2026-01-15T12:00:00", "2026-01-15T11:00:00.000Z"],
  ] as const)("%s", (_name, value, expected) => {
    expect(isoTime(value, { naive: { zone: "Europe/Berlin" } })).toBe(expected);
  });

  it("never guesses a zone it was not given, and reads numbers only when told how", () => {
    expect(isoTime("2026-07-01T12:00:00", { naive: "reject" })).toBeNull();
    expect(isoTime(1_800_000_000, { naive: "utc" })).toBeNull();
    expect(isoTime(1_800_000_000, { naive: "utc", epoch: "s" })).toBe("2027-01-15T08:00:00.000Z");
  });
});

import { describe, expect, it } from "vitest";
import { withoutPlaceholders } from "../../src/engine/placeholders.js";
import { snapshot } from "../fakes/carriers.js";
import { testManifest } from "../manifests.js";

/* Made-up scans; the history arrives oldest first, as some providers send it. */
const MANIFEST = testManifest("fakelookup", {
  tracking: { accepts: ".*", placeholders: ["^No details yet$"] },
});

describe("placeholder scans", () => {
  it("takes the newest real scan's text by time, not by its place in the list (AU-1-71)", () => {
    const found = snapshot({
      carrier: "fakelookup",
      trackingNumber: "FP1",
      status: "in_transit",
      rawStatus: "No details yet",
      history: [
        {
          at: "2026-11-18T08:00:00Z",
          status: "registered",
          rawStatus: "Announced",
          location: null,
        },
        { at: "2026-11-18T12:00:00Z", status: "in_transit", rawStatus: "Sorted", location: null },
        { at: "2026-11-18T14:00:00Z", status: null, rawStatus: "No details yet", location: null },
      ],
    });
    const [cleaned] = withoutPlaceholders(MANIFEST, {
      snapshots: [found],
      complete: true,
    }).snapshots;
    expect(cleaned?.rawStatus).toBe("Sorted");
    expect(cleaned?.history.map((event) => event.rawStatus)).toEqual(["Announced", "Sorted"]);
  });
});

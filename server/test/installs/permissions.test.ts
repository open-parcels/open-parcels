import { describe, expect, it } from "vitest";
import { permissionsOf } from "../../src/installs/code.js";
import { testManifest } from "../manifests.js";

/* Two versions of a made-up provider's manifest. */
const before = testManifest("made_up", {
  provides: { connections: ["tracking"] },
  tracking: { accepts: "MU[0-9]{8}" },
});
const after = testManifest("made_up", {
  provides: { connections: ["tracking", "account"], live: true },
  tracking: { accepts: ".*" },
});

describe("what an update asks for more (AU-1-39)", () => {
  const added = (wide: boolean) => {
    const had = new Set(permissionsOf("provider", before, wide));
    return permissionsOf("provider", after, wide).filter((entry) => !had.has(entry));
  };

  it("counts a wider reach for code the owner did not sign", () => {
    expect(added(true)).toEqual(["connection account", "courier map", "numbers .*"]);
  });

  it("counts only permissions for official releases", () => {
    expect(added(false)).toEqual([]);
  });
});

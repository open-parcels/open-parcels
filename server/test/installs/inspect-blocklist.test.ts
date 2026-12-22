import { describe, expect, it } from "vitest";
import { parseRepositoryUrl } from "../../src/installs/forge.js";
import { inspectRepository } from "../../src/installs/inspect.js";
import { testManifest } from "../manifests.js";
import { FakeRemote } from "./fake-remote.js";

/* A made-up repository on a fake GitHub. */
const REPO = "https://github.com/example/op-extras";
const V1 = "1".repeat(40);
const RAW = (file: string) => `https://raw.githubusercontent.com/example/op-extras/${V1}/${file}`;

function remote(): FakeRemote {
  const fake = new FakeRemote();
  fake.json("https://api.github.com/repos/example/op-extras/tags?per_page=100", [
    { name: "v1.0.0", commit: { sha: V1 } },
  ]);
  fake.json(RAW("open-parcels-repo.json"), {
    schema: 1,
    providers: [{ id: "extra_carrier", kind: "code", folder: "providers/extra_carrier" }],
    themes: [],
  });
  fake.json(
    RAW("providers/extra_carrier/open-parcels-provider.json"),
    testManifest("extra_carrier"),
  );
  return fake;
}

describe("a blocklist entry for one version (AU-1-37)", () => {
  it("refuses that release of the item, and only that one", async () => {
    const fake = remote();
    const offer = async (versions: string[]) =>
      inspectRepository(fake.fetch, parseRepositoryUrl(REPO), undefined, {
        reserved: () => false,
        blocklist: [
          { id: "extra_carrier", versions, severity: "block", reason: "Made-up reason." },
        ],
      });
    expect((await offer(["v1.0.0"])).items[0]).toMatchObject({ refusal: "blocked" });
    expect((await offer(["v0.9.0"])).items[0]?.refusal).not.toBe("blocked");
  });
});

describe("installing one item (AU-1-41)", () => {
  it("looks at that item only, and never reads code to learn it is there", async () => {
    const fake = remote();
    const offer = await inspectRepository(fake.fetch, parseRepositoryUrl(REPO), undefined, {
      reserved: () => false,
      blocklist: [],
      only: { kind: "theme", id: "extra_carrier" },
    });
    expect(offer.items).toEqual([]);
    expect(fake.asked.some((url) => url.includes("open-parcels-provider.json"))).toBe(false);
    // The provider alone; its code is probed for one byte, never read whole.
    fake.files.set(RAW("providers/extra_carrier/provider.mjs"), "export default {};");
    const one = await inspectRepository(fake.fetch, parseRepositoryUrl(REPO), undefined, {
      reserved: () => false,
      blocklist: [],
      only: { kind: "provider", id: "extra_carrier" },
    });
    expect(one.items).toMatchObject([{ id: "extra_carrier", refusal: null }]);
  });
});

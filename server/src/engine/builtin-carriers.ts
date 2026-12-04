import { demoCarrier } from "../carriers/demo/index.js";
import { demoShop } from "../carriers/demo_shop/index.js";
import mDemo from "../carriers/demo/open-parcels-provider.json" with { type: "json" };
import mDemoShop from "../carriers/demo_shop/open-parcels-provider.json" with { type: "json" };
import { parseManifest } from "../provider/manifest.js";
import type { CarrierProvider } from "../provider/api.js";
import { register, type RegisteredProvider } from "./registry.js";

/** Registers a built-in carrier with the manifest in its folder (`open-parcels-provider.json`). */
function builtin<Config, Secret>(
  code: CarrierProvider<Config, Secret>,
  manifest: unknown,
  folder: string,
): RegisteredProvider {
  return register(code, parseManifest(manifest, `carriers/${folder}`));
}

/**
 * The providers built into the server: only the demo providers, which serve made-up data for the
 * demo mode and the tests. The official carriers are verified installs from the official
 * repository's signed package (decision record 0006, `installs/official.ts`).
 */
export const BUILTIN_CARRIERS: readonly RegisteredProvider[] = [
  builtin(demoCarrier, mDemo, "demo"),
  builtin(demoShop, mDemoShop, "demo_shop"),
];

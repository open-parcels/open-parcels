import { describe, expect, it } from "vitest";
import { GeocodeError, Geocoder } from "../../src/geo/geocoder.js";
import type { FetchLike } from "../../src/net/guarded-fetch.js";

const PLACE = [{ display_name: "Testtown", lat: "53.5", lon: "10.0" }];

function geocoder(answer: (url: URL) => Response | Promise<Response>) {
  const asked: URL[] = [];
  const fetchImpl: FetchLike = async (url) => {
    asked.push(url);
    return answer(url);
  };
  const service = new Geocoder({
    userAgent: () => "test",
    endpoint: () => "https://geo.example/search?key=secret",
    fetchImpl,
    sleep: () => Promise.resolve(),
  });
  return { service, asked };
}

describe("the geocoder (AU-1-101)", () => {
  it("keeps the endpoint's own query, a keyed service's key, on a reverse lookup", async () => {
    const { service, asked } = geocoder(() => Response.json({ address: { town: "Testtown" } }));
    await expect(service.addressAt({ latitude: 53.5, longitude: 10 })).resolves.toBe("Testtown");
    expect(asked[0]?.pathname).toBe("/reverse");
    expect(asked[0]?.searchParams.get("key")).toBe("secret");
    expect(asked[0]?.searchParams.get("lat")).toBe("53.5");
  });

  it("sends the same search asked twice at once only once", async () => {
    const { service, asked } = geocoder(() => Response.json(PLACE));
    const [one, two] = await Promise.all([service.search("Testtown"), service.search("testtown")]);
    expect(one).toEqual(two);
    expect(asked).toHaveLength(1);
  });

  it("refuses searches past the waiting limit and answers too large", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { service } = geocoder(async () => {
      await gate;
      return Response.json(PLACE);
    });
    const searches = Array.from({ length: 21 }, (_, index) => service.search(`Town ${index}`));
    await expect(searches[20]).rejects.toBeInstanceOf(GeocodeError);
    release();
    await Promise.all(searches.slice(0, 20));

    const big = geocoder(() => new Response("x".repeat(1024 * 1024 + 1)));
    await expect(big.service.search("Testtown")).rejects.toThrow("too much");
  });
});

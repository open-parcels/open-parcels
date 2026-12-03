import { z } from "zod";
import path from "node:path";
import { ImageProxy, ImageProxyError } from "../../images/proxy.js";
import { logoHost, logoPath } from "../../logos.js";
import type { Services } from "../../services.js";
import type { TypedApp } from "../app.js";
import { notFound } from "../errors.js";

/**
 * Serves providers' logos, fetched from the address their manifest names (`logos.ts`). Public like
 * the web UI's own files: a logo says nothing about the user. The URL carries a hash of the
 * address (`logoPath`), so browsers keep it for good; a logo that cannot be had is a 404 and the
 * UI draws a monogram instead.
 */
export function registerLogoRoutes(app: TypedApp, services: Services): void {
  const logos = new ImageProxy({
    secretKey: services.secrets.derive("logo proxy"),
    cacheDir: path.join(services.config.dataDir, "logos"),
    logger: services.logger,
    svg: true,
    // Only the hosts the providers' logo addresses name, redirects included.
    allowedHosts: () =>
      services.registry
        .list()
        .map((provider) => logoHost(provider.info.logoUrl))
        .filter((host): host is string => host !== null),
  });
  app.get(
    "/api/v1/carriers/:id/logo",
    {
      schema: {
        tags: ["connections"],
        summary: "A provider's logo (SVG or PNG); the carrier list gives its URL.",
        security: [],
        params: z.object({ id: z.string() }),
        querystring: z.object({ v: z.string().optional() }),
      },
    },
    async (request, reply) => {
      const provider = services.registry.list().find((p) => p.info.id === request.params.id);
      const url = provider?.info.logoUrl ?? null;
      if (provider === undefined || url === null) {
        throw notFound("route");
      }
      let logo: { body: Buffer; type: string } | undefined;
      try {
        await logos.keep(url);
        logo = await logos.cached(url);
      } catch (error) {
        if (!(error instanceof ImageProxyError)) throw error;
      }
      if (logo === undefined) {
        throw notFound("route");
      }
      const current = logoPath(provider.info.id, url)?.endsWith(`v=${request.query.v ?? ""}`);
      return reply
        .header("content-type", logo.type)
        .header(
          "cache-control",
          current === true ? "public, max-age=31536000, immutable" : "no-cache",
        )
        .header("x-content-type-options", "nosniff")
        .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'")
        .send(logo.body);
    },
  );
}

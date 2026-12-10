import { z } from "zod";
import type { Services } from "../../services.js";
import type { TypedApp } from "../app.js";
import { requireScope } from "../auth-plugin.js";
import { ApiError, errorBodySchema } from "../errors.js";
import { MAX_PUSH_ENDPOINTS } from "../../push/endpoints.js";

const idParams = z.object({
  id: z
    .string()
    .regex(/^[A-Za-z0-9_-]{22,64}$/)
    .describe(
      "The app installation's random id (22 to 64 letters, digits, `-` and `_`). Whoever knows it may replace or remove the endpoint, so it must be unguessable.",
    ),
});

const endpointBody = z.object({
  endpoint: z
    .url({ protocol: /^https$/ })
    .max(2048)
    .describe("The UnifiedPush endpoint the distributor (e.g. ntfy) gave the app; https only."),
  name: z
    .string()
    .min(1)
    .max(100)
    .describe('What the app calls itself, e.g. "Android app on Pixel 8".'),
});

export function registerPushRoutes(app: TypedApp, services: Services): void {
  const read = requireScope("read");

  app.put(
    "/api/v1/push/endpoints/:id",
    {
      preHandler: read,
      config: { readerMayWrite: true },
      schema: {
        tags: ["push"],
        summary: "Register or replace an app's UnifiedPush endpoint for sync pings.",
        description:
          "When something changes, the server POSTs an empty JSON object (`{}`) to the endpoint, " +
          "at most once every 30 seconds, so the app syncs (`GET /api/v1/sync`) instead of " +
          "polling. The ping carries no parcel data. Allowed to readers, and to anyone while " +
          "reading needs no login. An endpoint registered with a token login is removed when that " +
          "login ends; one that answers 404 or 410, or fails 20 times in a row, is removed too. " +
          `At most ${String(MAX_PUSH_ENDPOINTS)} endpoints are kept: a new one beyond that is ` +
          "refused with 409 `too_many_push_endpoints`.",
        params: idParams,
        body: endpointBody,
        response: { 204: z.null(), 409: errorBodySchema },
      },
    },
    async (request, reply) => {
      const auth = request.auth;
      const added = await services.pushEndpoints.put({
        id: request.params.id,
        endpoint: request.body.endpoint,
        name: request.body.name,
        loginId: auth?.kind === "login" ? auth.loginId : null,
      });
      if (!added) {
        throw new ApiError(
          409,
          "too_many_push_endpoints",
          `Too many push endpoints are registered (at most ${String(MAX_PUSH_ENDPOINTS)}). Remove one first.`,
          { max: MAX_PUSH_ENDPOINTS },
        );
      }
      return reply.code(204).send(null);
    },
  );

  app.delete(
    "/api/v1/push/endpoints/:id",
    {
      preHandler: read,
      config: { readerMayWrite: true },
      schema: {
        tags: ["push"],
        summary: "Remove an app's push endpoint.",
        description: "Answers 204 whether or not the endpoint was registered.",
        params: idParams,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await services.pushEndpoints.delete(request.params.id);
      return reply.code(204).send(null);
    },
  );
}

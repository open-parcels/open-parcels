import { z } from "zod";
import { SCOPES } from "../../auth/store.js";
import type { Services } from "../../services.js";
import type { TypedApp } from "../app.js";
import { requireScope } from "../auth-plugin.js";
import { ApiError, errorBodySchema, notFound } from "../errors.js";
import { snakeCased } from "../snake-case.js";

const tokenInfoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  scopes: z.array(z.enum(SCOPES)),
  created_at: z.string(),
  last_used_at: z.string().nullable(),
  expires_at: z.string().nullable(),
});

export function registerTokenRoutes(app: TypedApp, services: Services): void {
  const admin = requireScope("admin");

  app.get(
    "/api/v1/tokens",
    {
      preHandler: admin,
      schema: {
        tags: ["tokens"],
        summary: "List API tokens (values are never shown again).",
        response: { 200: z.array(tokenInfoSchema) },
      },
    },
    async () => (await services.auth.listTokens()).map((token) => snakeCased(token)),
  );

  app.post(
    "/api/v1/tokens",
    {
      preHandler: admin,
      schema: {
        tags: ["tokens"],
        summary: "Create an API token. The value is returned once.",
        body: z.object({
          name: z.string().min(1).max(80),
          scopes: z.array(z.enum(SCOPES)).min(1),
          expires_at: z.iso.datetime({ offset: true }).nullable().default(null),
        }),
        response: {
          201: z.object({ token: z.string(), info: tokenInfoSchema }),
          400: errorBodySchema,
        },
      },
    },
    async (request, reply) => {
      // Stored as a UTC ISO string, so it compares with the clock as text; a time already past
      // makes a token that never works (AU-1-22).
      const expiresAt =
        request.body.expires_at === null ? null : new Date(request.body.expires_at).toISOString();
      if (expiresAt !== null && Date.parse(expiresAt) <= services.clock.now().getTime()) {
        throw new ApiError(400, "invalid_range", "The expiry time has already passed.");
      }
      const { token, info } = await services.auth.createToken(
        request.body.name,
        request.body.scopes,
        expiresAt,
      );
      return reply.code(201).send({
        token,
        info: snakeCased(info),
      });
    },
  );

  app.delete(
    "/api/v1/tokens/:id",
    {
      preHandler: admin,
      schema: {
        tags: ["tokens"],
        summary: "Revoke an API token.",
        params: z.object({ id: z.uuid() }),
        response: { 204: z.null(), 404: errorBodySchema },
      },
    },
    async (request, reply) => {
      if (!(await services.auth.deleteToken(request.params.id))) {
        throw notFound("token");
      }
      return reply.code(204).send(null);
    },
  );
}

import type { OutgoingHttpHeaders } from "node:http";
import { z } from "zod";
import { EVENT_TYPES, type OutboxEvent } from "../../events/types.js";
import type { Services } from "../../services.js";
import type { TypedApp } from "../app.js";
import { credentialCheck, requireScope } from "../auth-plugin.js";
import { accountNames, maskerFor, type Masker } from "../privacy.js";

/**
 * `ping` messages keep proxies (and Home Assistant ingress) from closing an idle stream, and let
 * clients notice a connection that died without a word.
 */
const HEARTBEAT_MS = 25_000;

/**
 * Every message type the stream sends: the stored live events, the courier position and the two
 * control messages. Documented as an enum so the web client's generated types name them all.
 */
const streamMessageSchema = z.object({
  event: z.enum([...EVENT_TYPES, "parcel.live_position", "ping", "ready", "resync"]),
  id: z.number().int().optional(),
  data: z.unknown(),
});

/** One live event as an SSE message; `mask` hides accounts from a caller without a login. */
function formatEvent(event: OutboxEvent, mask: Masker | null): string {
  const payload = mask === null ? event.payload : mask(event.payload);
  return `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(payload)}\n\n`;
}

function parseLastEventId(
  header: string | undefined,
  query: number | undefined,
): number | undefined {
  if (query !== undefined) {
    return query;
  }
  if (header === undefined || !/^\d+$/.test(header)) {
    return undefined;
  }
  return Number(header);
}

export function registerEventRoutes(app: TypedApp, services: Services): void {
  app.get(
    "/api/v1/events",
    {
      preHandler: requireScope("read"),
      schema: {
        tags: ["events"],
        summary: "Server-Sent Events stream of live events about parcels, orders and connections.",
        description:
          "Each message carries `id` (the outbox sequence), `event` (the live event type) and JSON `data`. " +
          "Reconnect with `Last-Event-ID` (or `?last_event_id=`) to replay up to 24 hours of missed live events. " +
          "A stream without one starts with `ready` (its `id` is the current sequence). When the " +
          "given id is newer than any event or older than what is kept, `resync` (also carrying the " +
          "current sequence as `id`) tells the client to reload everything over REST. " +
          "`parcel.live_position` messages carry the courier's position while on the road until " +
          "the delivery ends: `parcel_id`, `latitude`, `longitude`, `accuracy`, `position_at`, " +
          "`stops_away`, `speed_kmh` (km/h, null when not known) and `home_km` (km from home, null without a home); they have no `id` and are never replayed. A `ping` comes every 25 seconds: " +
          "a client that hears nothing for a minute should reconnect.",
        querystring: z.object({
          last_event_id: z.coerce.number().int().nonnegative().optional(),
          access_token: z
            .string()
            .optional()
            .describe(
              "A login's access token (`POST /api/v1/logins`), for clients that cannot send headers (browsers' EventSource). API tokens go in the Authorization header only.",
            ),
        }),
        produces: ["text/event-stream"],
        response: { 200: streamMessageSchema },
      },
    },
    async (request, reply) => {
      const mask = maskerFor(request, accountNames(services));
      const headerValue = request.headers["last-event-id"];
      const since = parseLastEventId(
        typeof headerValue === "string" ? headerValue : undefined,
        request.query.last_event_id,
      );

      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        // What hooks set before the hijack (CORS), which Fastify no longer sends once hijacked.
        ...(reply.getHeaders() as OutgoingHttpHeaders),
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        // Disables response buffering in nginx-style reverse proxies.
        "x-accel-buffering": "no",
      });

      // Once hijacked, nothing else ends the response: every exit path goes through `close`.
      let closed = false;
      const cleanups: (() => void)[] = [];
      const close = (): void => {
        if (closed) {
          return;
        }
        closed = true;
        for (const cleanup of cleanups.splice(0)) {
          cleanup();
        }
        raw.destroy();
      };
      request.raw.on("close", close);
      raw.on("error", close);
      raw.on("close", close);
      /**
       * Writes a chunk. A client that lets more than MAX_BUFFERED_BYTES pile up is cut off; it
       * reconnects with Last-Event-ID and is replayed from where it was, without a gap.
       */
      const write = (chunk: string): void => {
        if (closed) {
          return;
        }
        raw.write(chunk);
        if (raw.writableLength > MAX_BUFFERED_BYTES) {
          services.logger.warn("An event stream client fell too far behind; closing it.");
          close();
        }
      };
      /** Waits until the socket has room again, so a long replay never floods the buffer. */
      const drained = async (): Promise<void> => {
        if (!closed && raw.writableNeedDrain) {
          await new Promise<void>((resolve) => {
            raw.once("drain", resolve);
            cleanups.push(resolve);
          });
        }
      };

      write("retry: 5000\n\n");

      // Subscribe before replaying so nothing committed in between is lost; the seq guard drops
      // duplicates. Until the replay has caught up, live events wait in `pending`.
      let lastSent = 0;
      const pending: OutboxEvent[] = [];
      let replaying = true;
      const send = (event: OutboxEvent): void => {
        if (replaying) {
          pending.push(event);
          // A client that stopped reading mid-replay: closed rather than piling events up; it
          // reconnects with Last-Event-ID (AU-1-45).
          if (pending.length > MAX_PENDING_EVENTS) close();
          return;
        }
        if (event.seq <= lastSent) {
          return;
        }
        lastSent = event.seq;
        write(formatEvent(event, mask));
      };
      cleanups.push(services.bus.subscribe(send));
      // Courier positions: no `id`, so they are never part of a replay.
      cleanups.push(
        services.bus.subscribeEphemeral((message) => {
          write(`event: ${message.type}\ndata: ${JSON.stringify(message.payload)}\n\n`);
        }),
      );
      // Each heartbeat also checks the credential: a signed-out session or a revoked token ends
      // the stream within one heartbeat instead of streaming on until the client goes away.
      const stillAllowed = credentialCheck(request, {
        store: services.auth,
        logins: services.logins,
        access: services.access,
      });
      const heartbeat = setInterval(() => {
        stillAllowed().then(
          (allowed) => {
            if (allowed) {
              write("event: ping\ndata: {}\n\n");
            } else {
              close();
            }
          },
          (error: unknown) => {
            // Access that cannot be confirmed is not assumed: the client reconnects and is
            // checked afresh (AU-1-45).
            services.logger.warn({ err: error }, "Checking an event stream's access failed.");
            close();
          },
        );
      }, HEARTBEAT_MS);
      cleanups.push(() => {
        clearInterval(heartbeat);
      });

      try {
        lastSent = await catchUp(services, since, { write, drained, isClosed: () => closed }, mask);
      } catch (error) {
        services.logger.error({ err: error }, "Replaying events failed.");
        close();
        return;
      }
      replaying = false;
      for (const event of pending.splice(0)) {
        send(event);
      }
    },
  );
}

/** Bytes a client may leave unread before its stream is closed. */
const MAX_BUFFERED_BYTES = 4 * 1024 * 1024;
/** Live events held back while a replay runs, at most. */
const MAX_PENDING_EVENTS = 5000;

/**
 * Brings a (re)connecting client up to the bus head and returns the seq it now stands at.
 *
 * - No `Last-Event-ID`: a `ready` message carries the current seq as its id, so a client that
 *   loads its state over REST and then reconnects resumes from here.
 * - A `Last-Event-ID` the server cannot serve (newer than any event, or older than retention):
 *   a `resync` message, also carrying the current seq. The client reloads everything over REST.
 * - Otherwise every missed event, page by page, up to the head.
 */
async function catchUp(
  services: Services,
  since: number | undefined,
  stream: {
    readonly write: (chunk: string) => void;
    readonly drained: () => Promise<void>;
    readonly isClosed: () => boolean;
  },
  mask: Masker | null,
): Promise<number> {
  const { write, drained, isClosed } = stream;
  const { bus } = services;
  const head = bus.lastSeq;
  if (since === undefined) {
    write(controlMessage("ready", head, { seq: head }));
    return head;
  }
  // When the outbox is empty, everything up to the head has expired.
  const oldest = (await bus.oldestRetained()) ?? head + 1;
  const reason = since > head ? "ahead" : since < oldest - 1 ? "expired" : null;
  if (reason !== null) {
    write(controlMessage("resync", head, { seq: head, reason }));
    return head;
  }
  let cursor = since;
  for (;;) {
    const page = await bus.replayPage(cursor);
    // Waits for the socket after each event that fills it, not after a whole page, so a client
    // reading at its own pace never trips the buffer cut-off during a replay (AU-1-45).
    for (const event of page.events) {
      if (isClosed()) return cursor;
      write(formatEvent(event, mask));
      cursor = event.seq;
      await drained();
    }
    cursor = page.last;
    if (!page.more || isClosed()) {
      return cursor;
    }
  }
}

function controlMessage(type: "ready" | "resync", seq: number, data: unknown): string {
  return `id: ${String(seq)}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
}

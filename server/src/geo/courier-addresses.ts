import { sql, type Kysely } from "kysely";
import type { Logger } from "pino";
import { z } from "zod";
import { isoNow, type Clock } from "../clock.js";
import type { Database } from "../db/schema.js";
import { appendEvent, type EventBus } from "../events/bus.js";
import { parcelEventPayload } from "../events/payload.js";
import { ParcelRepository, type Presentation } from "../parcels/repository.js";
import { GeocodeError } from "./geocoder.js";

interface Point {
  readonly latitude: number;
  readonly longitude: number;
}

export interface CourierAddressDeps {
  readonly db: Kysely<Database>;
  readonly geocoder: { addressAt(point: Point): Promise<string | null> };
  readonly bus: EventBus;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly presentation: Presentation;
  /**
   * Whether places may be looked up (`OPENPARCELS_GEOCODING`), read on every run: courier
   * positions near the owner's door go to the geocoder only while it is on (AU-1-49).
   */
  readonly enabled?: () => boolean;
}

/** A stop of a courier usually takes a minute or more; a new one is looked up this soon. */
const RUN_INTERVAL_MS = 15_000;
/** The geocoder spaces lookups a second apart, so a run takes a few seconds. */
const LOOKUPS_PER_RUN = 5;
/** Newest positions considered per run: more than a whole tour. */
const POSITIONS_PER_RUN = 300;

/** The `places` key of a position, to about ten metres: the same doorstep is asked for once. */
function positionKey({ latitude, longitude }: Point): string {
  return `@${latitude.toFixed(4)},${longitude.toFixed(4)}`;
}

const storedSchema = z.array(z.object({ label: z.string() }));

/** The known addresses of these positions; `null` for a position without one, unknown ones left out. */
export async function knownAddresses(
  db: Kysely<Database>,
  points: readonly Point[],
): Promise<(point: Point) => string | null | undefined> {
  const keys = [...new Set(points.map(positionKey))];
  const rows =
    keys.length === 0
      ? []
      : await db
          .selectFrom("places")
          .select(["key", "candidates"])
          .where("key", "in", keys)
          .execute();
  const known = new Map(
    rows.map((row) => [row.key, storedSchema.parse(JSON.parse(row.candidates))[0]?.label ?? null]),
  );
  return (point) => known.get(positionKey(point));
}

/** Looks up the street address of each place in the timeline where a courier was. */
export class CourierAddresses {
  #timer: ReturnType<typeof setInterval> | undefined;
  #running = false;

  constructor(private readonly deps: CourierAddressDeps) {}

  start(): void {
    this.#timer ??= setInterval(() => {
      this.runOnce().catch((error: unknown) => {
        this.deps.logger.warn({ err: error }, "Looking up courier addresses failed.");
      });
    }, RUN_INTERVAL_MS);
  }

  stop(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  /** One pass, newest positions first; returns how many addresses were looked up. */
  /**
   * Drops the addresses of courier positions no parcel keeps any more (AU-1-50): one row per
   * doorstep a courier passed, which otherwise grows without bound and rides in every backup.
   * Positions still on a parcel's journey or timeline keep theirs. Returns how many went.
   */
  async prune(): Promise<number> {
    const result = await this.deps.db
      .deleteFrom("places")
      .where("key", "like", "@%")
      .where(
        "key",
        "not in",
        sql<string>`(
          select printf('@%.4f,%.4f', latitude, longitude) from courier_positions
          union
          select printf('@%.4f,%.4f', latitude, longitude) from timeline_entries
          where latitude is not null and longitude is not null
        )`,
      )
      .executeTakeFirst();
    return Number(result.numDeletedRows);
  }

  async runOnce(): Promise<number> {
    if (this.#running) return 0;
    this.#running = true;
    try {
      return await this.#run();
    } finally {
      this.#running = false;
    }
  }

  async #run(): Promise<number> {
    const { db, clock, geocoder } = this.deps;
    if (!(this.deps.enabled?.() ?? true)) return 0;
    const rows = await db
      .selectFrom("timeline_entries")
      .innerJoin("parcels", "parcels.id", "timeline_entries.parcel_id")
      .select(["parcels.id as parcel", "timeline_entries.latitude", "timeline_entries.longitude"])
      .where("timeline_entries.kind", "=", "live")
      .where("parcels.archived_at", "is", null)
      .where("timeline_entries.latitude", "is not", null)
      .orderBy("timeline_entries.at", "desc")
      .limit(POSITIONS_PER_RUN)
      .execute();
    const positions = rows.flatMap(({ parcel, latitude, longitude }) =>
      latitude === null || longitude === null ? [] : [{ parcel, latitude, longitude }],
    );
    const known = await knownAddresses(db, positions);
    // One lookup per place, announced to every parcel that was there.
    const open = new Map<string, { latitude: number; longitude: number; parcels: Set<string> }>();
    for (const position of positions) {
      if (known(position) !== undefined) continue;
      const key = positionKey(position);
      const entry = open.get(key) ?? { ...position, parcels: new Set<string>() };
      entry.parcels.add(position.parcel);
      open.set(key, entry);
    }
    const touched = new Set<string>();
    let looked = 0;
    for (const [key, { parcels, latitude, longitude }] of [...open].slice(0, LOOKUPS_PER_RUN)) {
      let label: string | null;
      try {
        label = await geocoder.addressAt({ latitude, longitude });
      } catch (error) {
        if (!(error instanceof GeocodeError)) throw error;
        this.deps.logger.debug({ err: error }, "Address lookup failed; retrying later.");
        break;
      }
      const found = label === null ? [] : [{ label, latitude, longitude, importance: null }];
      await db
        .insertInto("places")
        .values({ key, candidates: JSON.stringify(found), looked_at: isoNow(clock) })
        .onConflict((oc) => oc.doNothing())
        .execute();
      looked += 1;
      if (label !== null) for (const parcel of parcels) touched.add(parcel);
    }
    await this.#announce(touched);
    return looked;
  }

  async #announce(parcels: ReadonlySet<string>): Promise<void> {
    if (parcels.size === 0) return;
    const { db, clock, presentation, bus } = this.deps;
    const repository = new ParcelRepository(db, presentation);
    for (const parcelId of parcels) {
      const parcel = await repository.get(parcelId);
      if (parcel === undefined) continue;
      const payload = parcelEventPayload(parcel);
      await appendEvent(db, clock, { type: "parcel.location_changed", parcelId, payload });
    }
    await bus.notify();
  }
}

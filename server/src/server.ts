import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sql, type Kysely } from "kysely";
import { HealthWatch } from "./status/health-watch.js";
import { fileURLToPath } from "node:url";
import { buildApp, type App } from "./api/app.js";
import { HA_INGRESS_ADDRESS } from "./api/auth-plugin.js";
import { systemClock } from "./clock.js";
import { loadConfig } from "./config.js";
import { loadSecretKey, SecretBox } from "./crypto/secrets.js";
import { migrateToLatest, openDatabase, pendingMigrations } from "./db/database.js";
import type { Database } from "./db/schema.js";
import { backupFileName } from "./data/backup.js";
import { cleanupMailFalsePositives } from "./engine/mail-cleanup.js";
import { loadRules } from "open-parcels-rules";
import {
  announceToHomeAssistant,
  appOptionKeys,
  isSupervised,
  settingsTokenVault,
  supervisedEnvironment,
} from "./ha/supervisor.js";
import { createLogger, type Logger } from "./log/logger.js";
import { createServices, repairOnStart, type Services } from "./services.js";
import { tailscaleEnv } from "./tailscale/env.js";

const MAINTENANCE_INTERVAL_MS = 60 * 60 * 1000;
const FIRST_MAINTENANCE_DELAY_MS = 60 * 1000;
/** How long a shutdown waits for carrier runs in flight (Docker kills after 10 s by default). */
const RUNS_GRACE_MS = 4_000;
/** How long requests in flight may finish once the server stops listening. */
const HTTP_GRACE_MS = 1_000;

/**
 * Stops listening and ends every connection: event streams never end on their own, so after a
 * short grace for requests in flight the rest is closed instead of keeping the process up.
 */
async function closeServer(server: App): Promise<void> {
  const grace = setTimeout(() => {
    server.server.closeAllConnections();
  }, HTTP_GRACE_MS);
  grace.unref();
  try {
    await server.close();
  } finally {
    clearTimeout(grace);
  }
}

/** A started server: its services, and the one way to stop it cleanly. */
export interface RunningServer {
  readonly services: Services;
  readonly logger: Logger;
  stop(): Promise<void>;
}

async function runMaintenance(services: Services): Promise<void> {
  const sessions = await services.auth.pruneExpiredSessions();
  const logins = await services.logins.pruneExpired();
  const tombstones = await services.sync.pruneTombstones();
  const events = await services.bus.pruneExpired();
  const images = await services.images.prune();
  const deliveryPhotos = await services.deliveryPhotos.prune();
  const tiles = await services.tiles.prune();
  const collages = await services.collages.prune();
  const courierPlaces = await services.courierAddresses.prune();
  const retention = await services.parcels.applyRetention(services.config.retention);
  const notifications = await services.notifications.prune();
  services.logger.debug(
    {
      sessions,
      logins,
      tombstones,
      events,
      images,
      deliveryPhotos,
      tiles,
      collages,
      courierPlaces,
      notifications,
      ...retention,
    },
    "Maintenance finished.",
  );
}

/**
 * A copy of the database before migrations change it, in the backup folder under the usual name
 * (so it is pruned like the others): some migrations merge and delete rows (AU-1-31). Nothing on a
 * fresh database or when nothing is pending; a failed copy stops the start.
 */
async function backUpBeforeMigrating(
  db: Kysely<Database>,
  directory: string,
  logger: Logger,
): Promise<void> {
  const { pending, applied } = await pendingMigrations(db);
  if (pending === 0 || applied === 0) return;
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, backupFileName(new Date()));
  writeFileSync(file, "", { mode: 0o600, flag: "wx" });
  await sql`vacuum into ${file}`.execute(db);
  logger.info({ file: path.basename(file), pending }, "Database copied before migrating.");
}

/**
 * Opens the database, starts the API (and the Home Assistant ingress listener) and every background
 * service, in the order that keeps clients from seeing state a start-up repair is about to change.
 */
export async function startServer(processEnv: NodeJS.ProcessEnv): Promise<RunningServer> {
  const supervised = isSupervised(processEnv);
  const env = supervised ? supervisedEnvironment(processEnv) : processEnv;
  const config = loadConfig(env, supervised ? appOptionKeys(processEnv, env) : new Set());
  const logger = createLogger(config.logLevel);
  // A new data directory is owner-only (AU-1-34); an existing one keeps the mode it was given.
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });

  const { db } = openDatabase(config.databasePath);
  await backUpBeforeMigrating(db, config.backup.directory, logger);
  const applied = await migrateToLatest(db);
  if (applied.length > 0) {
    logger.info({ migrations: applied }, "Database migrated.");
  }

  // A database that holds encrypted sign-ins never gets a new key on its own: one restored or
  // moved without `secret.key` would lock every sign-in for good (AU-1-28). The server refuses to
  // start instead and says what is missing.
  const encrypted = await db
    .selectFrom("connections")
    .select("id")
    .where((eb) => eb.or([eb("secret_blob", "is not", null), eb("session_blob", "is not", null)]))
    .executeTakeFirst();
  const { key, created } = loadSecretKey(config.secretKey, config.dataDir, {
    create: encrypted === undefined,
  });
  if (created) {
    logger.warn(
      "Created a new encryption key in the data directory. Back it up together with the database.",
    );
  }

  const services = await createServices({
    config,
    db,
    logger,
    clock: systemClock,
    secrets: new SecretBox(key),
    tailscaleEnv: tailscaleEnv(processEnv, config.port),
  });
  if (services.access.setupCode !== undefined) {
    logger.warn(
      `First start: open the web UI and enter the setup code ${services.access.setupCode} to set the admin password (or set OPENPARCELS_ADMIN_PASSWORD).`,
    );
  }

  // Before listening, so no client loads the state it is about to change.
  await repairOnStart(services);
  const cleanup = await cleanupMailFalsePositives(db, systemClock, loadRules());
  if (cleanup.ran) {
    logger.info(
      { archived: cleanup.archived, boilerplateItemsRemoved: cleanup.boilerplateItemsRemoved },
      "Mail false-positive cleanup finished.",
    );
    await services.bus.notify();
  }

  // server/dist/server.js → web/dist at the repository (or image) root.
  const webDir = config.webDir ?? fileURLToPath(new URL("../../web/dist", import.meta.url));
  const servers: App[] = [await buildApp(services, { webDir })];
  await servers[0]?.listen({ host: config.host, port: config.port });
  if (config.ingressPort !== undefined) {
    const ingress = await buildApp(services, {
      trustedIngressAddress: HA_INGRESS_ADDRESS,
      webDir,
    });
    await ingress.listen({ host: config.host, port: config.ingressPort });
    servers.push(ingress);
  }

  await services.reconciler.repair();
  await services.backups.secure().catch((error: unknown) => {
    logger.error({ err: error }, "Restricting the backup files' permissions failed.");
  });
  services.scheduler.start();
  await services.jobs.start();
  services.live.start();
  services.places.start();
  services.courierAddresses.start();
  await services.mail.start();
  services.notifications.start();
  services.pushPinger.start();
  // In the background, retried until the repository answers: the image carries no providers or
  // themes, a fresh server installs the official set from its repository (decision record 0007).
  services.installs.beginOfficialSet();
  // In the background: tailscale may take a while, and the server is reachable without it.
  services.tailscale.start().catch((error: unknown) => {
    logger.warn({ err: error }, "Tailscale: applying the saved settings at start failed.");
  });
  const health = new HealthWatch(services);
  health.start();

  const supervisorToken = processEnv["SUPERVISOR_TOKEN"];
  if (supervised && supervisorToken !== undefined) {
    announceToHomeAssistant({
      token: supervisorToken,
      auth: services.auth,
      vault: settingsTokenVault(services.db, services.secrets, services.clock),
      port: config.port,
      logger,
    }).catch((error: unknown) => {
      logger.warn(
        { err: error },
        "Announcing to Home Assistant failed; add the integration by hand.",
      );
    });
  }

  const maintain = (): void => {
    runMaintenance(services).catch((error: unknown) => {
      logger.error({ err: error }, "Maintenance failed.");
    });
    // On its own, so a failing clean-up never holds up a backup or the other way round.
    services.backups.runIfDue().catch((error: unknown) => {
      logger.error({ err: error }, "Checking for a due backup failed.");
    });
    services.installs
      .updateIfDue()
      .then((results) => {
        for (const { id, error } of results) {
          if (error === null) logger.info({ install: id }, "Updated an installed item.");
          else logger.warn({ install: id, error }, "Updating an installed item failed.");
        }
      })
      .catch((error: unknown) => {
        logger.error({ err: error }, "Checking installed items for updates failed.");
      });
  };
  const maintenance = setInterval(maintain, MAINTENANCE_INTERVAL_MS);
  // Also once shortly after start: a server restarted more often than hourly would otherwise
  // never prune sessions, events and caches, apply retention or take a due backup.
  const firstMaintenance = setTimeout(maintain, FIRST_MAINTENANCE_DELAY_MS);

  return {
    services,
    logger,
    async stop() {
      clearInterval(maintenance);
      clearTimeout(firstMaintenance);
      // Each step runs whatever another one does: a failing step must not keep the database open
      // (AU-1-10). Failures are logged and reported together at the end.
      const failures: unknown[] = [];
      const step = async (name: string, run: () => unknown): Promise<void> => {
        try {
          await run();
        } catch (error) {
          logger.error({ err: error, step: name }, "A shutdown step failed.");
          failures.push(error);
        }
      };
      await step("scheduler", () => {
        services.scheduler.stop();
      });
      await step("jobs", () => {
        services.jobs.stop();
      });
      await step("live", () => {
        services.live.stop();
      });
      await step("places", () => {
        services.places.stop();
      });
      await step("courier addresses", () => {
        services.courierAddresses.stop();
      });
      await step("notifications", () => {
        services.notifications.stop();
      });
      await step("push", () => {
        services.pushPinger.stop();
      });
      await step("provider pool", () => {
        services.providerPool?.stop();
      });
      await step("installs", () => {
        services.installs.stop();
      });
      await step("tailscale", () => services.tailscale.stop());
      await step("health", () => {
        health.stop();
      });
      await step("mail", () => services.mail.stop());
      // Runs in flight finish (a rotated sign-in token gets saved) within a bound.
      await step("runs", () => services.scheduler.settled(RUNS_GRACE_MS));
      await step("http", () => Promise.all(servers.map((server) => closeServer(server))));
      await step("database", () => db.destroy());
      if (failures.length > 0) throw new AggregateError(failures, "Shutdown failed.");
    },
  };
}

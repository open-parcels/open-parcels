import { startServer } from "./server.js";

const SHUTDOWN_DEADLINE_MS = 8_000;

startServer(process.env)
  .then((server) => {
    const shutdown = (signal: string): void => {
      server.logger.info({ signal }, "Shutting down.");
      // Exit before Docker's default 10 s kill, whatever step hangs (AU-1-10).
      setTimeout(() => {
        server.logger.error("Shutdown took too long; exiting.");
        process.exit(1);
      }, SHUTDOWN_DEADLINE_MS).unref();
      server
        .stop()
        .then(() => process.exit(0))
        .catch((error: unknown) => {
          server.logger.error({ err: error }, "Shutdown failed.");
          process.exit(1);
        });
    };
    process.once("SIGTERM", () => {
      shutdown("SIGTERM");
    });
    process.once("SIGINT", () => {
      shutdown("SIGINT");
    });
  })
  .catch((error: unknown) => {
    // The logger may not exist yet (bad configuration), so this is the one place that writes to stderr directly.
    process.stderr.write(
      `open-parcels failed to start: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(1);
  });

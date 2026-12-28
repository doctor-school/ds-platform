import "reflect-metadata";
import * as Sentry from "@sentry/node";
import { createApiApplication, listenApiServer } from "./api-application.js";
import { prepareApiStop } from "./api-shutdown.js";
import { initSentry } from "./observability/instrument.js";
import { runBootstrap } from "./observability/run-bootstrap.js";

async function bootstrap(): Promise<void> {
  // Error monitoring (GlitchTip, DSO-125) — initialised BEFORE the app so the
  // SDK's global handlers register first. No-op when SENTRY_DSN is unset.
  initSentry();
  const app = await createApiApplication();
  const stop = prepareApiStop(app);
  // Listening also starts the server's Telegram poller (048 EARS-24).
  const listening = listenApiServer(app, Number(process.env.PORT ?? 3000));
  // A signal during the boot waits for it: a half-built graph cannot be closed. No
  // exit at the end: the process ends by itself once nothing is left to finish.
  const signals = ["SIGTERM", "SIGINT", "SIGHUP"] as const;
  const onSignal = (): void => {
    void listening
      .then(stop, () => undefined)
      // Should something still hold the process, the next signal ends it.
      .then(() => {
        for (const signal of signals) process.off(signal, onSignal);
      })
      .catch((error: unknown) => {
        console.error("api shutdown failed", error);
        process.exit(1);
      });
  };
  for (const signal of signals) process.on(signal, onSignal);
  await listening;
}

// A failed boot exits non-zero so Docker's restart policy retries it (#3412).
void runBootstrap(bootstrap, {
  exit: (code) => process.exit(code),
  flush: (timeoutMs) => Sentry.flush(timeoutMs),
  log: (message, error) => console.error(message, error),
  // No-op when SENTRY_DSN is unset (the SDK was never initialised).
  capture: (error) => Sentry.captureException(error),
});

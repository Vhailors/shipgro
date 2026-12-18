import { execFileSync } from "node:child_process";
import * as Sentry from "@sentry/node";
import { dataCollection, scrubBreadcrumb, scrubEvent, sentryDsn, sentryEnvironment } from "./sentry.ts";

function commit() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: import.meta.dirname,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2000,
    }).trim();
  } catch {
    return undefined;
  }
}

// Loaded with `node --import` before the app's own modules, so the SDK sees every module the app loads.
export function startSentry(app: "api" | "worker" | "runner") {
  const dsn = sentryDsn(process.env.SENTRY_DSN);
  const environment = sentryEnvironment(process.env.SENTRY_ENVIRONMENT ?? process.env.VERCEL_ENV);
  Sentry.init({
    dsn,
    enabled: dsn !== undefined && environment !== undefined,
    environment,
    release: environment && (process.env.SENTRY_RELEASE || commit()),
    initialScope: { tags: { app } },
    dataCollection,
    tracesSampleRate: 0,
    integrations: [
      // Sentry's default only warns, which would keep a process alive that Node itself would stop.
      Sentry.onUnhandledRejectionIntegration({ mode: "strict" }),
    ],
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  });
}

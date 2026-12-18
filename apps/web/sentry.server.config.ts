import * as Sentry from "@sentry/nextjs";
import {
  dataCollection,
  scrubBreadcrumb,
  scrubEvent,
  sentryDsn,
  sentryEnvironment,
} from "../../packages/observe/src/sentry";

const dsn = sentryDsn(process.env.NEXT_PUBLIC_SENTRY_DSN);
const environment = sentryEnvironment(process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT);

Sentry.init({
  dsn,
  enabled: dsn !== undefined && environment !== undefined,
  environment,
  initialScope: { tags: { app: "web" } },
  dataCollection,
  tracesSampleRate: 0,
  // Answers the browser's tunnel requests, so ad blockers that block Sentry's own address do not drop errors.
  integrations: [Sentry.serveTunnelIntegration()],
  beforeSend: scrubEvent,
  beforeBreadcrumb: scrubBreadcrumb,
});

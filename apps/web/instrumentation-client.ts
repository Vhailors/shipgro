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
  tunnel: true,
  beforeSend: scrubEvent,
  beforeBreadcrumb: scrubBreadcrumb,
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;

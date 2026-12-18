import type { Breadcrumb, ErrorEvent, NodeOptions } from "@sentry/node";

// Each installation sets its own Sentry project's address; without one nothing is sent, so a self-hosted copy
// never reports to someone else's project.
export function sentryDsn(value: string | undefined) {
  return value?.trim() || undefined;
}

// Local and self-hosted previews run with sample credentials; only deployed builds report errors.
const reporting = new Set(["production", "preview"]);

export function sentryEnvironment(value: string | undefined) {
  const environment = value?.trim();
  return environment && reporting.has(environment) ? environment : undefined;
}

type DataCollection = NonNullable<NodeOptions["dataCollection"]>;

// Every key and nested key the SDK defines, none optional: a category left out collects by default, so an SDK
// upgrade that adds one must fail the typecheck here rather than start collecting.
type EveryCategory = {
  [K in keyof DataCollection]-?: Exclude<DataCollection[K], undefined> extends infer V
    ? V extends readonly unknown[]
      ? V
      : V extends object
        ? Required<V>
        : V
    : never;
};

// Sentry 11 replaced sendDefaultPii with per-category switches that collect by default; turn every user data category off.
export const dataCollection = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  // Source lines around a stack frame come from the deployed code, not from users, so traces keep the SDK's default.
  frameContextLines: 5,
} satisfies EveryCategory;

const withoutQuery = (url: string) => url.split(/[?#]/, 1)[0];

// Query strings carry tokens and visit codes, headers carry sign-ins, and console output can carry terminal text;
// none of it may leave the deployment.
export function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb | null {
  if (crumb.category === "console") return null;
  if (crumb.data) {
    const data = { ...crumb.data };
    for (const key of ["url", "from", "to"])
      if (typeof data[key] === "string") data[key] = withoutQuery(data[key]);
    delete data["http.query"];
    delete data["http.fragment"];
    crumb.data = data;
  }
  return crumb;
}

export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    const { method, url } = event.request;
    event.request = { method, url: url && withoutQuery(url) };
  }
  delete event.user;
  event.breadcrumbs = event.breadcrumbs?.flatMap((crumb) => scrubBreadcrumb(crumb) ?? []);
  return event;
}

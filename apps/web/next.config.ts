import { execFileSync } from "node:child_process";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants";
import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";
import { contactPanel, searchable, visitCounter } from "./app/site";

function commit() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return undefined;
  }
}

// Tend's live observation compares this header with the approved commit (PR-12), so it must name the
// commit this build was made from and is left out when that is unknown.
const buildCommit = [process.env.VERCEL_GIT_COMMIT_SHA, process.env.SOURCE_COMMIT, commit()].find(
  (sha) => sha && /^[a-f0-9]{40}$/.test(sha),
);

// Next.js puts inline scripts and styles in pages built ahead of time, which cannot carry a per-request nonce.
// Development also evaluates code and keeps a socket open for live reload.
const development = process.env.NODE_ENV === "development";
// Messages and visit counts go to the same host.
const raijuna = contactPanel() ?? visitCounter();
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${development ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  `connect-src 'self'${raijuna ? ` ${new URL(raijuna.url).origin}` : ""}${development ? " ws:" : ""}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  // The guides are listed on the blog page, so a shortened guide address lands on that list.
  async redirects() {
    return [{ source: "/guides", destination: "/blog#guides", permanent: true }];
  },
  // Every visitor gets the title and description in the head, also on the example room, which is built on request.
  htmlLimitedBots: /.*/,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Permissions-Policy",
            value: "camera=(), geolocation=(), microphone=()",
          },
          ...(buildCommit ? [{ key: "X-Release-Sha", value: buildCommit }] : []),
        ],
      },
      // A header also keeps files that hold no meta tag, such as the share image, out of search.
      {
        source: searchable() ? "/projects/(.*)" : "/(.*)",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
    ];
  },
  // The Sentry setup is shared with the Node apps from packages/observe, outside this folder, so webpack must compile it.
  experimental: { externalDir: true },
  // Read at build time so the browser bundle, the server and the edge runtime all agree on whether to report.
  env: {
    NEXT_PUBLIC_SENTRY_ENVIRONMENT:
      process.env.SENTRY_ENVIRONMENT ?? process.env.VERCEL_ENV ?? "",
    NEXT_PUBLIC_SENTRY_DSN: process.env.SENTRY_DSN ?? "",
  },
};

const config = withSentryConfig(nextConfig, {
  // Source maps upload to the installation's own Sentry project, only when the host provides SENTRY_ORG,
  // SENTRY_PROJECT and SENTRY_AUTH_TOKEN.
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  release: {
    name:
      process.env.SENTRY_RELEASE ||
      process.env.VERCEL_GIT_COMMIT_SHA ||
      commit(),
  },
  sourcemaps: { deleteSourcemapsAfterUpload: true },
  // Keep error capture synchronous without shipping unused tracing and SDK debug code.
  bundleSizeOptimizations: { excludeTracing: true, excludeDebugStatements: true },
  telemetry: false,
  silent: !process.env.CI,
});

export default function configure(phase: string) {
  if (phase === PHASE_PRODUCTION_BUILD || phase === PHASE_DEVELOPMENT_SERVER) {
    execFileSync(process.execPath, ["prepare-blog.mjs", phase], { stdio: "inherit" });
  }
  return config;
}

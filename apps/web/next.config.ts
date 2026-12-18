import { execFileSync } from "node:child_process";
import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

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

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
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

export default withSentryConfig(nextConfig, {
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
  telemetry: false,
  silent: !process.env.CI,
});

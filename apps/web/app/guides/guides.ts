import type { Post } from "../blog/posts";
import { guide as agentsThatOpenDrafts } from "./pages/ai-agents-that-open-draft-pull-requests";
import { guide as orchestrators } from "./pages/coding-agent-orchestrators-compared";
import { guide as cost } from "./pages/cost-of-a-self-hosted-coding-agent-workflow";
import { guide as codeReview } from "./pages/free-multi-agent-code-review";
import { guide as launchResults } from "./pages/link-releases-to-launch-results";
import { guide as openhands } from "./pages/openhands-or-shipgro";
import { guide as sandboxTool } from "./pages/sandbox-tool-for-codex-and-claude-code";
import { guide as devin } from "./pages/self-hosted-alternative-to-devin";
import { guide as verifyRelease } from "./pages/verify-a-release-and-open-an-incident";

/** One guide: a page that answers a question people ask before they choose a tool. */
export type Guide = Omit<Post, "date" | "updated">;

// The day all nine went live. A guide whose words change later gets its own `updated` here.
const published = { date: "2026-12-25", updated: "2026-12-25" };

export const guides: Post[] = [
  sandboxTool, openhands, devin, orchestrators, agentsThatOpenDrafts, codeReview, verifyRelease, launchResults, cost,
].map((guide) => ({ ...published, ...guide }));
export const guidePath = (guide: Post) => `/guides/${guide.slug}` as const;

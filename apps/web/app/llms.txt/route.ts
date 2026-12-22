import { displayName, sourceUrl } from "../worlds/Brand";
import { description, maker, operator, siteUrl } from "../site";

export const dynamic = "force-static";

/** The site in plain text for answer engines (llmstxt.org). */
export function GET() {
  const site = siteUrl() ?? "";
  const source = sourceUrl();
  const text = `# ${displayName()}

> ${description}

${displayName()} is a private preview made by ${maker.name} (${maker.url}). It is not a hosted service: a team runs it on its own machines. Every figure on this website is a labelled synthetic sample, not customer data.

One change passes through three parts, and a person approves every step that reaches the outside:

- Build: a planner, a builder, a reviewer and a tester agent work on the change in sandboxes and save its diff.
- Tend: compares the approved commit with the commit the live page reports, and opens an incident when they differ.
- Grow: drafts the launch post, and turns what visitors did into the next proposed task.

## Pages

- [Walkthrough](${site}/): one sample change followed through Build, Tend and Grow
${operator() ? `- [Privacy](${site}/privacy): what this website processes\n- [Terms](${site}/terms): the terms of this website\n` : ""}${source ? `\n## Source\n\n- [Repository](${source}): code, setup guide and product requirements, under AGPL-3.0\n` : ""}`;
  return new Response(text, { headers: { "content-type": "text/plain; charset=utf-8" } });
}

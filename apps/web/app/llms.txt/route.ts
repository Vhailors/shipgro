import { displayName, sourceUrl } from "../worlds/Brand";
import { about, posts, postPath } from "../blog/posts";
import { guidePath, guides } from "../guides/guides";
import run from "../real-run.json";
import { description, maker, operator, siteUrl } from "../site";

export const dynamic = "force-static";

/** The site in plain text for answer engines (llmstxt.org). */
export function GET() {
  const site = siteUrl() ?? "";
  const source = sourceUrl();
  const text = `# ${displayName()}

> ${description}

${displayName()} is open-source software made by ${maker.name} (${maker.url}). It is not a hosted service: a team runs it on its own machines. This website shows an example with labelled sample data, and the record of one real run of the demo on ${run.date}, whose agent was scripted and ran no model. Neither is customer data.

One change passes through three parts, and a person approves every step that reaches the outside:

- Build: a planner, a builder, a reviewer and a tester agent work on the change in sandboxes and save its diff.
- Tend: compares the approved commit with the commit the live page reports, and opens an incident when they differ.
- Grow: on request, starts a post about a healthy release for the followers of one locked Mastodon account, then counts the visits of people who agree, and proposes the next task.

## Run it yourself

It needs Linux, Docker Engine with Compose 2.23.1 or later, Git, and Node 24 with npm. The demo needs no account or model. A first run takes about ten minutes or more.

    git clone ${source ?? "<this repository>"} shipgro && cd shipgro
    npm run demo

With Codex or Claude Code in place of the scripted agent, each agent sends the code it works on to its own model host.

## Pages

- [Example](${site}/): one sample change followed through Build, Tend and Grow
- [A real run](${site}/#real-run): the steps, sandbox receipts, diff, draft pull request and release check of one recorded demo run
- [Run it yourself](${site}/#run): what it needs and the commands
- [Blog](${site}/blog): ${about}
${posts.map((post) => `- [${post.title}](${site}${postPath(post)}): ${post.description}\n`).join("")}${guides.map((guide) => `- [${guide.title}](${site}${guidePath(guide)}): ${guide.description}\n`).join("")}${operator() ? `- [Privacy](${site}/privacy): what this website processes\n- [Terms](${site}/terms): the terms of this website\n` : ""}${source ? `\n## Source\n\n- [Repository](${source}): code, setup guide and product requirements, under AGPL-3.0\n` : ""}`;
  return new Response(text, { headers: { "content-type": "text/plain; charset=utf-8" } });
}

import type { Guide } from "../guides";

function Body() {
  return (
    <>
      <p className="post-lead">
        ShipGro keeps the release, the launch post and the visits it brought in one record, on your own machine. If you post
        to many networks or want full web statistics, combine Postiz and Plausible instead and note the release yourself.
      </p>

      <h2>What “linked” should mean</h2>
      <p>
        A chart with a spike does not tell you which change people came for. To answer that you need three facts in one place:
        which commit went live, which post announced it, and which visits came through that post’s link.
      </p>

      <h2>How ShipGro links them</h2>
      <ol>
        <li>Tend sees the approved commit on your live address and marks the release healthy.</li>
        <li>You ask Grow for a campaign for that release. It reads the released page and takes its title as the first draft, for you to edit. It refuses when your robots.txt blocks any path.</li>
        <li>A second person approves the time, and Grow posts to Mastodon with a link of its own. For now only the followers of one locked account see the post.</li>
        <li>Visitors who agree are counted for seven days. The rest are not.</li>
        <li>After three counted visits, or when you add a note yourself, Grow proposes the next change. It keeps a link back to the post and the release.</li>
      </ol>
      <p>
        You can publish the result as a ship receipt: one page with the commit, the checks, the post and the visits. You can
        take it back at any time.
      </p>

      <h2>ShipGro or Postiz with Plausible</h2>
      <div className="wide">
        <table>
          <thead><tr><th scope="col" /><th scope="col">ShipGro</th><th scope="col">Postiz and Plausible</th></tr></thead>
          <tbody>
            <tr><th scope="row">Price to host yourself</th><td>Free, AGPL-3.0</td><td>Both free, both AGPL-3.0</td></tr>
            <tr><th scope="row">Where it can post</th><td>Mastodon only, to the followers of one locked account</td><td>Every network Postiz supports, once you have set up an app on each</td></tr>
            <tr><th scope="row">What it measures</th><td>Visits through the post’s link, with consent, for seven days</td><td>All traffic to your site, and campaigns through tagged links</td></tr>
            <tr><th scope="row">Knows the release</th><td>Yes, by its commit</td><td>No. You write a note on the chart, if your Plausible version has notes</td></tr>
            <tr><th scope="row">Work for you</th><td>One installation</td><td>Two installations and a naming habit</td></tr>
          </tbody>
        </table>
      </div>

      <h2>Where Postiz and Plausible are better</h2>
      <p>
        In reach and in numbers. ShipGro cannot post to X, LinkedIn or Instagram, or publicly on Mastodon, and it is no replacement for web
        statistics: it does not show your other traffic, your top pages or where visitors come from.
      </p>

      <h2>If you combine tools, use the commit as the name</h2>
      <p>Put the short commit in the campaign tag of every link you post:</p>
      <pre className="own-code">https://example.com/new-signup?utm_source=mastodon&amp;utm_campaign=release-0db165f</pre>
      <p>
        Then the statistics and the Git history share a word, and you can go from a visit to a change without guessing. It
        only works if nobody forgets it.
      </p>

      <h2>What we can show so far</h2>
      <p>
        The figures on our home page are sample data, marked as such. Our recorded demo run stopped at a campaign draft, so we
        have no real launch results to show yet.
      </p>

      <h2>Sources</h2>
      <p>All read on 24 December 2026.</p>
      <ul>
        <li><a href="https://github.com/gitroomhq/postiz-app">Postiz: README, with hosted and self-hosted compared</a></li>
        <li><a href="https://github.com/plausible/analytics">Plausible: README, with the self-hosted edition</a></li>
        <li><a href="https://plausible.io/docs/annotations">Plausible: notes on the chart</a></li>
        <li><a href="https://plausible.io/docs/manual-link-tagging">Plausible: tagged links</a></li>
        <li><a href="https://github.com/Vhailors/shipgro#ship-receipts">ShipGro: ship receipts</a></li>
      </ul>
    </>
  );
}

export const guide: Guide = {
  slug: "link-releases-to-launch-results",
  title: "Self-hosted tools that link releases to launch results",
  description:
    "How to see which release a launch post announced and what its visitors did: ShipGro compared with Postiz and Plausible, all self-hosted and free.",
  Body,
};

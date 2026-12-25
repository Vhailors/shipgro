import { Facts, pageFacts } from "../facts";
import { guidePath, guides } from "../guides/guides";
import { pageMetadata } from "../site";
import { displayName } from "../worlds/Brand";
import { SiteFooter } from "../worlds/SiteFooter";
import { SiteHeader } from "../worlds/SiteHeader";
import { about, day, posts, postPath } from "./posts";

const title = `Blog · ${displayName()}`;
export const metadata = pageMetadata("/blog", title, about);

const blogFacts = (site: string) => ({
  ...pageFacts("Blog", "/blog", title, about)(site),
  blogPost: posts.map((post) => ({
    "@type": "BlogPosting",
    headline: post.title,
    url: site + postPath(post),
    datePublished: post.date,
  })),
});

export default function Blog() {
  return (
    <>
      <Facts of={blogFacts} />
      <SiteHeader />
      <main className="legal post w-tend">
        <article>
          <h1 className="h">Blog</h1>
          <p className="post-lead">
            This blog is about knowing what you shipped: which commit is live, who approved it, and what visitors did next.
            Every article answers one question, with commands you can copy and the results we got ourselves.
          </p>
          <p>
            We make {displayName()}, a free, open-source tool that takes a change from AI agents through a person’s approval
            to a checked release. Building it raises the questions we write about. An agent can report success while the old
            version is still live. A page can answer 200 and be last week’s. A launch post can bring visitors whom nobody
            connects to the change they came for.
          </p>
          <p>
            We test on our own sites and give the date of each test. Facts about other people’s software link to the page we
            read them on. Where our own tool is the wrong choice, the guides below say so. AI helps us write, and a person
            reads and approves each text before it goes out. If you find a mistake, tell us through Contact and we will
            correct the page and its date.
          </p>
          <ul className="blog-list">
            {posts.map((post) => (
              <li key={post.slug} className="card">
                <time className="mono" dateTime={post.date}>{day(post.date)}</time>
                <h2><a href={postPath(post)}>{post.title}</a></h2>
                <p>{post.description}</p>
              </li>
            ))}
          </ul>
          <h2 id="guides">Guides for choosing a tool</h2>
          <p>Short comparisons with dated sources, for people who have not picked a tool yet.</p>
          <ul>
            {guides.map((guide) => <li key={guide.slug}><a href={guidePath(guide)}>{guide.title}</a></li>)}
          </ul>
        </article>
      </main>
      <SiteFooter />
    </>
  );
}

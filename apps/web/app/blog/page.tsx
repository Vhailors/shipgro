import { pageMetadata } from "../site";
import { displayName } from "../worlds/Brand";
import { SiteFooter } from "../worlds/SiteFooter";
import { SiteHeader } from "../worlds/SiteHeader";
import { about, day, posts, postPath } from "./posts";

export const metadata = pageMetadata("/blog", `Blog · ${displayName()}`, about);

export default function Blog() {
  return (
    <>
      <SiteHeader />
      <main className="legal post w-tend">
        <article>
          <h1 className="h">Blog</h1>
          <p className="post-lead">{about}</p>
          <ul className="blog-list">
            {posts.map((post) => (
              <li key={post.slug} className="card">
                <time className="mono" dateTime={post.date}>{day(post.date)}</time>
                <h2><a href={postPath(post)}>{post.title}</a></h2>
                <p>{post.description}</p>
              </li>
            ))}
          </ul>
        </article>
      </main>
      <SiteFooter />
    </>
  );
}

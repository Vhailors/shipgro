import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Facts, publisher } from "../facts";
import { maker, pageMetadata, shareImage } from "../site";
import { displayName } from "../worlds/Brand";
import { SiteFooter } from "../worlds/SiteFooter";
import { SiteHeader } from "../worlds/SiteHeader";
import { day, type Post } from "./posts";

type Props = { params: Promise<{ slug: string }> };
type Path = (post: Post) => `/blog/${string}` | `/guides/${string}`;

const articleFacts = (post: Post, path: string) => (site: string) => ({
  "@type": "Article",
  headline: post.title,
  description: post.description,
  url: site + path,
  mainEntityOfPage: site + path,
  image: site + shareImage.url,
  datePublished: post.date,
  dateModified: post.updated,
  inLanguage: "en",
  author: publisher,
  publisher,
});

/** The pages of one list of articles: what `[slug]/page.tsx` exports for the blog and for the guides. */
export function articlePages(posts: Post[], path: Path, section: ReactNode) {
  const find = async ({ params }: Props) => {
    const { slug } = await params;
    return posts.find((post) => post.slug === slug) ?? notFound();
  };
  return {
    generateStaticParams: () => posts.map(({ slug }) => ({ slug })),
    generateMetadata: async (props: Props) => {
      const post = await find(props);
      // A search result shows about 60 characters of a title, so a long one goes without the site's name.
      const title = `${post.title} · ${displayName()}`;
      return pageMetadata(path(post), title.length > 60 ? post.title : title, post.description, "article");
    },
    Page: async (props: Props) => {
      const post = await find(props);
      return (
        <>
          <Facts of={articleFacts(post, path(post))} />
          <SiteHeader />
          <main className="legal post w-tend">
            <article>
              <p className="mono">{section}, <time dateTime={post.date}>{day(post.date)}</time>{post.updated !== post.date && <>, updated <time dateTime={post.updated}>{day(post.updated)}</time></>}, by <a href={maker.url} rel="author">{maker.name}</a></p>
              <h1 className="h">{post.title}</h1>
              <post.Body />
              <p className="mono">Written with AI help. We check the sources before publication.</p>
            </article>
          </main>
          <SiteFooter />
        </>
      );
    },
  };
}

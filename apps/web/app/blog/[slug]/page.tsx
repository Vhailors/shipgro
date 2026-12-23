import { notFound } from "next/navigation";
import { maker, pageMetadata, shareImage, siteUrl } from "../../site";
import { displayName } from "../../worlds/Brand";
import { SiteFooter } from "../../worlds/SiteFooter";
import { SiteHeader } from "../../worlds/SiteHeader";
import { day, posts, postPath, type Post } from "../posts";

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => posts.map(({ slug }) => ({ slug }));

async function find({ params }: Props) {
  const { slug } = await params;
  return posts.find((post) => post.slug === slug) ?? notFound();
}

export async function generateMetadata(props: Props) {
  const post = await find(props);
  return pageMetadata(postPath(post), `${post.title} · ${displayName()}`, post.description, "article");
}

function structuredData(post: Post) {
  const site = siteUrl();
  if (!site) return null;
  const publisher = { "@type": "Organization", "@id": `${maker.url}/#organization`, name: maker.name, url: maker.url };
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Article",
    headline: post.title,
    description: post.description,
    url: site + postPath(post),
    mainEntityOfPage: site + postPath(post),
    image: site + shareImage.url,
    datePublished: post.date,
    dateModified: post.updated,
    inLanguage: "en",
    author: publisher,
    publisher,
  }).replaceAll("<", "\\u003c");
}

export default async function Article(props: Props) {
  const post = await find(props);
  const facts = structuredData(post);
  return (
    <>
      {facts && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: facts }} />}
      <SiteHeader />
      <main className="legal post w-tend">
        <article>
          <p className="mono"><a href="/blog">Blog</a>, <time dateTime={post.date}>{day(post.date)}</time></p>
          <h1 className="h">{post.title}</h1>
          <post.Body />
        </article>
      </main>
      <SiteFooter />
    </>
  );
}

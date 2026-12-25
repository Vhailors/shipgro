import { maker, siteUrl, updatedOn, type PublicPath } from "./site";

type Fact = Record<string, unknown>;

/** The maker as every page's publisher. One @id ties the pages to the same organization on raijuna.com. */
export const publisher = {
  "@type": "Organization",
  "@id": `${maker.url}/#organization`,
  name: maker.name,
  url: maker.url,
  sameAs: maker.profiles,
};

/** Schema.org facts for search and answer engines. A copy without an address of its own shows none. */
export function Facts({ of }: { of: (site: string) => Fact }) {
  const site = siteUrl();
  if (!site) return null;
  const json = JSON.stringify({ "@context": "https://schema.org", ...of(site) }).replaceAll("<", "\\u003c");
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />;
}

/** What every page can say about itself; type is the Schema.org type that fits it. */
export const pageFacts = (type: string, path: PublicPath, name: string, description: string) => (site: string): Fact => ({
  "@type": type,
  "@id": `${site}${path}#page`,
  url: site + path,
  name,
  description,
  inLanguage: "en",
  dateModified: updatedOn(path),
  isPartOf: { "@id": `${site}/#website` },
  publisher,
});

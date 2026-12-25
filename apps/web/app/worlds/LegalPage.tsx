import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { Facts, pageFacts } from "../facts";
import { operator, updatedOn, type PublicPath } from "../site";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";

export function Operator() {
  const who = operator();
  if (!who) notFound();
  return (
    <address>
      <b>{who.name}</b>
      {who.details.map((line) => <span key={line}>{line}</span>)}
      <a href={`mailto:${who.contact}`}>{who.contact}</a>
      {who.seller && <a href={who.seller}>Seller details</a>}
    </address>
  );
}

export function LegalPage({ path, title, about, children }: { path: PublicPath; title: string; about: string; children: ReactNode }) {
  if (!operator()) notFound();
  return (
    <>
      <Facts of={pageFacts("WebPage", path, title, about)} />
      <SiteHeader />
      <main className="legal w-tend">
        <article>
          <h1 className="h">{title}</h1>
          <p className="mono">Last changed <time dateTime={updatedOn(path)}>{updatedOn(path)}</time></p>
          {children}
        </article>
      </main>
      <SiteFooter />
    </>
  );
}

import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { operator, updatedOn, type PublicPath } from "../site";
import { Brand } from "./Brand";
import { SiteFooter } from "./SiteFooter";

export function Operator() {
  const who = operator();
  if (!who) notFound();
  return (
    <address>
      <b>{who.name}</b>
      {who.details.map((line) => <span key={line}>{line}</span>)}
      <a href={`mailto:${who.contact}`}>{who.contact}</a>
    </address>
  );
}

export function LegalPage({ path, title, children }: { path: PublicPath; title: string; children: ReactNode }) {
  if (!operator()) notFound();
  return (
    <>
      <header className="legal-head w-build"><Brand /></header>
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

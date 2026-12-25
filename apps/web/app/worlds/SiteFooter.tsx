import { contactPanel, maker, operator, visitCounter } from "../site";
import { sourceUrl } from "./Brand";
import { ContactPanel } from "./Contact";
import { VisitCount } from "./VisitCount";

export function SiteFooter() {
  const who = operator();
  const source = sourceUrl();
  const panel = contactPanel();
  const counter = visitCounter();
  return (
    <>
    <footer className="site-foot w-build">
      <a href={maker.url}>Made by {maker.name}</a>
      <a href="/blog">Blog</a>
      <a href="/blog#guides">Guides</a>
      {who && (
        <nav aria-label="Legal and contact">
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms</a>
          {who.seller && <a href={who.seller}>Seller details</a>}
          <a href={`mailto:${who.contact}`}>{who.contact}</a>
        </nav>
      )}
      {source && <a href={source}>Source</a>}
    </footer>
    {panel && <ContactPanel {...panel} />}
    {counter && <VisitCount {...counter} />}
    </>
  );
}

import { contactPanel, maker, operator } from "../site";
import { sourceUrl } from "./Brand";
import { ContactPanel } from "./Contact";

export function SiteFooter() {
  const contact = operator()?.contact;
  const source = sourceUrl();
  const panel = contactPanel();
  return (
    <>
    <footer className="site-foot w-build">
      <a href={maker.url}>Made by {maker.name}</a>
      <a href="/blog">Blog</a>
      {contact && (
        <nav aria-label="Legal and contact">
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms</a>
          <a href={`mailto:${contact}`}>{contact}</a>
        </nav>
      )}
      {source && <a href={source}>Source</a>}
    </footer>
    {panel && <ContactPanel {...panel} />}
    </>
  );
}

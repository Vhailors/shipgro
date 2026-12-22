import { maker, operator } from "../site";
import { sourceUrl } from "./Brand";

export function SiteFooter() {
  const contact = operator()?.contact;
  const source = sourceUrl();
  return (
    <footer className="site-foot w-build">
      <a href={maker.url}>Made by {maker.name}</a>
      {contact && (
        <nav aria-label="Legal and contact">
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms</a>
          <a href={`mailto:${contact}`}>{contact}</a>
        </nav>
      )}
      {source && <a href={source}>Source</a>}
    </footer>
  );
}

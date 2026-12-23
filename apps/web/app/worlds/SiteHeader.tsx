import { contactPanel } from "../site";
import { Brand } from "./Brand";
import { ContactButton } from "./Contact";

/** The links every public page's header carries. The panel the button opens sits beside the footer. */
export function SiteNav() {
  return (
    <nav className="site-nav" aria-label="Site">
      <a href="/blog">Blog</a>
      {contactPanel() && <ContactButton />}
    </nav>
  );
}

export function SiteHeader() {
  return (
    <header className="legal-head w-build">
      <Brand />
      <SiteNav />
    </header>
  );
}

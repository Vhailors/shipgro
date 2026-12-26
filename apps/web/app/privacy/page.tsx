import { displayName } from "../worlds/Brand";
import { LegalPage, Operator } from "../worlds/LegalPage";
import { contactPanel, pageMetadata, visitCounter } from "../site";

const about = `What the ${displayName()} website processes when you visit it, who receives it and what you can ask for.`;
export const metadata = pageMetadata("/privacy", `Privacy · ${displayName()}`, about);

const host = process.env.VERCEL ? "Vercel" : "Our hosting provider";
const errors = process.env.SENTRY_DSN;

export default function Privacy() {
  const panel = contactPanel();
  const counter = visitCounter();
  return (
    <LegalPage path="/privacy" title="Privacy notice" about={about}>
      <p>
        When you visit this site, {host} receives your connection data, such as your IP address.
        {errors && " If a page fails, Sentry receives a technical report without your identity."}
        {panel && " If you use the contact panel, your message passes through our own site raijuna.com and Resend to our mailbox at Namecheap."}
      </p>
      <p>
        This website shows an example with made-up data and the record of one demo run. It has no accounts,
        payments{counter ? " or advertising" : ", advertising or analytics"}, and its public pages set no cookies.
        {counter && " We count page visits without following anyone."}
      </p>
      <h2>Controller</h2>
      <p>The controller under the <a href="https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng">GDPR</a> is:</p>
      <Operator />
      <h2>Visiting the site</h2>
      <p>
        {host} delivers the pages and, to do so, processes the technical data every connection carries: your IP
        address, the time, the page asked for and your browser’s name. Legal basis: Art. 6 (1) (f) GDPR, our interest in
        delivering the site and keeping it secure.
      </p>
      {counter && (
        <>
          <h2>Counting visits</h2>
          <p>
            We count how often each public page is opened. Your browser tells our own site raijuna.com the page and where
            you came from: a search engine, an AI assistant, a social network, another website, another page here, or
            directly. For social visits, your browser also sends the network name if it recognizes the link’s source
            tag or the referring site. It sends neither the tag nor the referring address. We store the day, the site,
            the page, the source group, the network if known and a count for 13 months. We set no cookie for
            this and store nothing about you or your device. Your IP address is used in memory for one minute, to stop
            floods. Legal basis: Art. 6 (1) (f) GDPR, our interest in knowing which pages are read.
          </p>
        </>
      )}
      {errors && (
        <>
          <h2>Error reports</h2>
          <p>
            When a page fails, a technical report goes to Sentry{errors.includes(".de.sentry.io") && " (EU region)"}.
            We leave out your identity, IP address, cookies and anything after “?” in the page’s address. Legal basis:
            Art. 6 (1) (f) GDPR, our interest in repairing faults.
          </p>
        </>
      )}
      <h2 id="messages">Writing to us</h2>
      {panel && (
        <p>
          The contact panel sends us your email address, the subject you pick, your message and the address of the page
          you wrote from. Your browser sends them to raijuna.com, our own site on Vercel, which also uses your IP address
          for a short time to limit repeated messages. Resend delivers them to our mailbox, {panel.contact}, which
          Namecheap hosts, and <a href="https://resend.com/pricing">keeps its own copy for 30 days</a> (its
          pricing page, read on 24 December 2026). This website stores none of it.
        </p>
      )}
      <p>
        If you write to us{panel && ", in the panel or by email"}, we use your address and message to answer you and
        delete them once they are no longer needed for that or for a legal duty. Legal basis: Art. 6 (1) (f) GDPR, our
        interest in answering you.
      </p>
      <h2>Data outside the EU</h2>
      <p>
        Where a provider processes data outside the EU, it does so under the{" "}
        <a href="https://eur-lex.europa.eu/eli/dec_impl/2023/1795/oj/eng">EU–US Data Privacy Framework</a> or the EU{" "}
        <a href="https://eur-lex.europa.eu/eli/dec_impl/2021/914/oj/eng">standard contractual clauses</a>.
      </p>
      <h2>Your rights</h2>
      <p>
        You may ask for access, correction, deletion, restriction and a copy of your data, and object to processing
        based on our interests. Write to the controller above. You may also complain to the{" "}
        <a href="https://www.edpb.europa.eu/about-edpb/our-members_en">data protection authority</a> of the EU
        country you live in or of the controller’s country.
      </p>
      <h2>Copies run by others</h2>
      <p>
        The software can be installed by anyone. This notice covers this website only; whoever runs another copy is
        responsible for the data in it.
      </p>
    </LegalPage>
  );
}

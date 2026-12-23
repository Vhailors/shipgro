import { displayName } from "../worlds/Brand";
import { LegalPage, Operator } from "../worlds/LegalPage";
import { contactPanel, pageMetadata } from "../site";

export const metadata = pageMetadata(
  "/privacy",
  `Privacy · ${displayName()}`,
  `What the ${displayName()} website processes when you visit it, who receives it and what you can ask for.`,
);

const host = process.env.VERCEL ? "Vercel" : "Our hosting provider";
const errors = process.env.SENTRY_DSN;

export default function Privacy() {
  const panel = contactPanel();
  return (
    <LegalPage path="/privacy" title="Privacy notice">
      <p>
        This website shows an example with made-up data and the record of one demo run. It has no accounts,
        payments, advertising or analytics, and its public pages set no cookies.
      </p>
      <h2>Controller</h2>
      <p>The controller under the GDPR is:</p>
      <Operator />
      <h2>Visiting the site</h2>
      <p>
        {host} delivers the pages and, to do so, processes the technical data every connection carries: your IP
        address, the time, the page asked for and your browser’s name. Legal basis: Art. 6 (1) (f) GDPR, our interest in
        delivering the site and keeping it secure.
      </p>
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
          Namecheap hosts, and keeps its own copy for 30 days. This website stores none of it.
        </p>
      )}
      <p>
        If you write to us{panel && ", in the panel or by email"}, we use your address and message to answer you and
        delete them once they are no longer needed for that or for a legal duty. Legal basis: Art. 6 (1) (f) GDPR, our
        interest in answering you.
      </p>
      <h2>Data outside the EU</h2>
      <p>
        Where a provider processes data outside the EU, it does so under the EU–US Data Privacy Framework or the EU
        standard contractual clauses.
      </p>
      <h2>Your rights</h2>
      <p>
        You may ask for access, correction, deletion, restriction and a copy of your data, and object to processing
        based on our interests. Write to the controller above. You may also complain to the data protection authority of
        the EU country you live in or of the controller’s country.
      </p>
      <h2>Copies run by others</h2>
      <p>
        The software can be installed by anyone. This notice covers this website only; whoever runs another copy is
        responsible for the data in it.
      </p>
    </LegalPage>
  );
}

import { displayName, sourceUrl } from "../worlds/Brand";
import { LegalPage, Operator } from "../worlds/LegalPage";
import { operator, pageMetadata } from "../site";

export const metadata = pageMetadata(
  "/terms",
  `Terms · ${displayName()}`,
  `The terms for using the ${displayName()} website: a free, read-only preview with sample data.`,
);

export default function Terms() {
  const source = sourceUrl();
  const contact = operator()?.contact;
  return (
    <LegalPage path="/terms" title="Terms of use">
      <h2>Who runs this site</h2>
      <Operator />
      <h2>What the site offers</h2>
      <p>
        A free, read-only preview of {displayName()}. You need only a current web browser. There is no account and
        nothing to buy, and you can stop using the site at any time by closing it.
      </p>
      <h2>Sample data</h2>
      <p>
        The change, release, figures and launch clip in the walkthrough are made up to show how the product works. They
        are not results from a real customer or a promise of results.
      </p>
      <h2>Fair use</h2>
      <p>Do not use the site to break the law, disturb its operation or try to get around its security.</p>
      <h2>Software and content</h2>
      <p>
        {source ? <>The software’s <a href={source}>source code</a> is</> : "The software is"} available under the GNU
        Affero General Public License, version 3, with the exceptions its notice file lists. That licence, not these
        terms, governs copying, changing and running it.
      </p>
      <h2>Liability</h2>
      <p>
        The preview can change, contain mistakes or be offline. As far as the law allows, we are not liable for loss
        caused by relying on it. Nothing here limits liability for intent or gross negligence, or the rights a consumer
        has by law.
      </p>
      <h2>Complaints</h2>
      <p>
        Write to <a href={`mailto:${contact}`}>{contact}</a> if something is wrong. We answer within 14 days.
      </p>
      <h2>Law</h2>
      <p>
        The law of the operator’s country applies. If you are a consumer, you keep the protection of the mandatory law
        of the country you live in.
      </p>
      <h2>Changes</h2>
      <p>When we change these terms, we change the date at the top of this page.</p>
    </LegalPage>
  );
}

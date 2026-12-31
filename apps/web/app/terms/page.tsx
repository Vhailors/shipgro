import { displayName, sourceUrl } from "../worlds/Brand";
import { LegalPage, Operator } from "../worlds/LegalPage";
import { operator, pageMetadata } from "../site";

const about = `The terms for using the ${displayName()} website: a free page about open-source software you run yourself.`;
export const metadata = pageMetadata("/terms", `Terms · ${displayName()}`, about);

export default function Terms() {
  const source = sourceUrl();
  const contact = operator()?.contact;
  return (
    <LegalPage path="/terms" title="Terms of use" about={about}>
      <p>
        These terms cover your use of this website, a free description of the open-source software {displayName()}. They do
        not cover the software itself, which has its own licence, the AGPL-3.0.
      </p>
      <h2>Who runs this site</h2>
      <Operator />
      <h2>What the site offers</h2>
      <p>
        A free description of {displayName()}, which is open-source software you run on your own machine. Reading the site
        needs only a current web browser. There is no account and nothing to buy, and you can stop using the site at any
        time by closing it.
      </p>
      <h2>Example and recorded run</h2>
      <p>
        The change, release, figures and launch clip in the example are made up to show how the product works. The section
        “A real run” records one run of the demo in the source code, with a scripted agent. Neither shows results from a
        real customer or promises any.
      </p>
      <h2>Fair use</h2>
      <p>Do not use the site to break the law, disturb its operation or try to get around its security.</p>
      <h2>Software and content</h2>
      <p>
        {source ? <>The software’s <a href={source}>source code</a> is</> : "The software is"} available under the{" "}
        <a href="https://github.com/Vhailors/shipgro/blob/master/LICENSE">GNU Affero General Public License, version 3</a>, with the exceptions its notice file lists. That licence, not these
        terms, governs copying, changing and running it.
      </p>
      <h2>Liability</h2>
      <p>
        The site can change, contain mistakes or be offline. As far as the law allows, we are not liable for loss
        caused by relying on it. Nothing here limits liability for intent or gross negligence, or the rights a consumer
        has by law.
      </p>
      <h2>Complaints</h2>
      <p>
        Write to <a href={`mailto:${contact}`}>{contact}</a> if something is wrong. We answer within 14 days.
      </p>
      <h2>Law</h2>
      <p>
        The law of the operator’s country applies. If you are a consumer, you keep the protection of the{" "}
        <a href="https://publications.europa.eu/resource/cellar/3db0a06f-cae9-433d-a229-dde3e68d6dc7.0006.03/DOC_1#art_6"
          title="Rome I Regulation, Article 6(2): consumer contracts">mandatory law of the country you live in</a>.
      </p>
      <h2>Changes</h2>
      <p>When we change these terms, we change the date at the top of this page.</p>
    </LegalPage>
  );
}

import { notFound } from 'next/navigation';
import { SiteHeader } from '../worlds/SiteHeader';
import { SiteFooter } from '../worlds/SiteFooter';
import { Checkout } from './Checkout';
import { completed, supportOrigin, testKey } from './stripe';

export const metadata = { title: 'Team support test · ShipGro', robots: { index: false, follow: false } };

type Query = { session?: string | string[]; cancelled?: string };

export default async function Support({ searchParams }: { searchParams: Promise<Query> }) {
  if (!supportOrigin()) notFound();
  const { session, cancelled } = await searchParams;
  const paid = typeof session === 'string' && await completed(session);
  return (
    <>
      <SiteHeader />
      <main className="legal w-tend">
        <article>
          <h1 className="h">Team setup and support</h1>
          <p className="mono">Test only · €99 per team each month</p>
          <p>Raijuna helps your team set up ShipGro on your own machines and troubleshoot issues such as a runner that won’t connect. You manage your servers and pay your model provider separately.</p>
          <p>All ShipGro software stays free and open source, with or without support. <a href="/#run">Run it yourself</a>.</p>
          <h2>{paid ? 'Test subscription confirmed' : 'Monthly subscription test'}</h2>
          <p>No real charge, order or support starts here.</p>
          {session !== undefined ? (
            !paid && <p>We couldn’t verify this test payment. Check the test subscription in Stripe before trying again.</p>
          ) : (
            <>
              {cancelled === '1' && <p>You left test checkout. You can start again below.</p>}
              <p>The test subscription renews monthly until cancelled in Stripe’s test dashboard. Use only a test email and Stripe test card.</p>
              {testKey() ? <Checkout /> : <p>Test checkout is unavailable on this installation.</p>}
            </>
          )}
        </article>
      </main>
      <SiteFooter />
    </>
  );
}

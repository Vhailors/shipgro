// A separate rehearsal for a service, never an entitlement for the software.
export function supportOrigin() {
  const origin = process.env.SHIPGRO_SUPPORT_TEST_ORIGIN;
  if (!origin || !URL.canParse(origin) || new URL(origin).origin !== origin) return null;
  if (process.env.VERCEL_ENV) {
    return process.env.VERCEL_ENV === 'preview' && origin === `https://${process.env.VERCEL_URL}` ? origin : null;
  }
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) ? origin : null;
}

export function testKey() {
  const key = process.env.SHIPGRO_STRIPE_TEST_KEY;
  return key && /^(sk|rk)_test_[a-zA-Z0-9]+$/.test(key) ? key : null;
}

const service = 'team-support';
const amount = 9900;

async function session(path: string, body?: URLSearchParams) {
  const key = testKey();
  if (!key || !supportOrigin()) return null;
  try {
    const response = await fetch(`https://api.stripe.com/v1/checkout/sessions${path}`, {
      method: body ? 'POST' : 'GET', body,
      headers: { Authorization: `Bearer ${key}` },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data?.livemode === false && data.mode === 'subscription' && data.metadata?.app === 'shipgro' &&
      data.metadata.service === service && data.currency === 'eur' && data.amount_total === amount ? data : null;
  } catch {
    return null;
  }
}

export async function startCheckout(origin: string) {
  const body = new URLSearchParams({
    mode: 'subscription',
    'payment_method_types[0]': 'card',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'eur',
    'line_items[0][price_data][unit_amount]': String(amount),
    'line_items[0][price_data][recurring][interval]': 'month',
    'line_items[0][price_data][product_data][name]': 'ShipGro team setup and support (test)',
    success_url: `${origin}/support?session={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/support?cancelled=1`,
  });
  for (const prefix of ['metadata', 'subscription_data[metadata]']) {
    body.set(`${prefix}[app]`, 'shipgro');
    body.set(`${prefix}[service]`, service);
  }
  const checkout = await session('', body);
  const url = checkout?.url;
  return typeof url === 'string' && url.startsWith('https://checkout.stripe.com/') ? url : null;
}

export async function completed(id: string) {
  if (!/^cs_test_[a-zA-Z0-9]+$/.test(id)) return false;
  const checkout = await session(`/${id}`);
  return checkout?.id === id && checkout.status === 'complete' && checkout.payment_status === 'paid' && !!checkout.subscription;
}

import { startCheckout, supportOrigin } from '../stripe';

export async function POST(request: Request) {
  const origin = supportOrigin();
  if (!origin || request.headers.get('origin') !== origin) return new Response(null, { status: 403 });
  const url = await startCheckout(origin);
  return url ? Response.json({ url }) : new Response(null, { status: 503 });
}

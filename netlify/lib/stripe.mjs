// Deposits through Stripe Checkout. Stripe hosts the payment page, so card details never touch
// this site. Needs two environment variables in Netlify:
//   STRIPE_SECRET_KEY      from Stripe, Developers, API keys (sk_test_... while testing, sk_live_... after)
//   STRIPE_WEBHOOK_SECRET  from the webhook endpoint for /api/stripe/webhook (whsec_...)
// Without the secret key, deposits stay off everywhere.
import { createHmac, timingSafeEqual } from 'node:crypto';

const API = () => (process.env.STRIPE_API_BASE || 'https://api.stripe.com').replace(/\/$/, '');
const key = () => process.env.STRIPE_SECRET_KEY || '';

export const stripeEnabled = () => /^(sk|rk)_(test|live)_/.test(key());
export const webhookEnabled = () => Boolean(process.env.STRIPE_WEBHOOK_SECRET);
export const stripeMode = () => (/_live_/.test(key()) ? 'live' : 'test');

// Stripe takes form-encoded bodies with nested keys: a[b][0][c]=x
function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null || v === '') continue;
    const name = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') form(v, name, out);
    else out.append(name, String(v));
  }
  return out;
}

async function call(method, path, body, idempotencyKey) {
  const headers = { authorization: `Bearer ${key()}`, 'stripe-version': '2024-06-20' };
  if (body) headers['content-type'] = 'application/x-www-form-urlencoded';
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  const res = await fetch(`${API()}${path}`, { method, headers, body: body ? form(body).toString() : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Stripe ${res.status}: ${(data.error && data.error.message) || 'request failed'}`);
    err.name = 'StripeError';
    throw err;
  }
  return data;
}

// A hosted payment page for one deposit. Stripe makes sessions last at least 30 minutes.
export function createDepositCheckout({ appt, amount, description, successUrl, cancelUrl, expiresAt }) {
  return call(
    'POST',
    '/v1/checkout/sessions',
    {
      mode: 'payment',
      client_reference_id: appt.id,
      customer_email: appt.email || undefined,
      expires_at: Math.floor(expiresAt / 1000),
      success_url: successUrl,
      cancel_url: cancelUrl,
      line_items: {
        0: {
          quantity: 1,
          price_data: {
            currency: 'usd',
            unit_amount: Math.round(amount * 100),
            product_data: { name: `Deposit: ${appt.services.map((s) => s.name).join(', ')}`.slice(0, 250), description },
          },
        },
      },
      metadata: { appointment: appt.id, month: appt.date.slice(0, 7) },
      payment_intent_data: { description: `Deposit for ${appt.name}, ${description}`.slice(0, 1000), metadata: { appointment: appt.id } },
    },
    `deposit-${appt.id}`,
  );
}

export const getCheckout = (id) => call('GET', `/v1/checkout/sessions/${encodeURIComponent(id)}`);

export const expireCheckout = (id) => call('POST', `/v1/checkout/sessions/${encodeURIComponent(id)}/expire`, {});

// Checks the Stripe-Signature header against the raw request body. Returns the event, or null.
export function readWebhook(raw, header, now = Date.now()) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET || '';
  if (!secret || !header) return null;
  const parts = Object.fromEntries(
    String(header)
      .split(',')
      .map((p) => p.split('='))
      .filter((p) => p.length === 2 && p[0] !== 'v1'),
  );
  const signatures = String(header)
    .split(',')
    .filter((p) => p.startsWith('v1='))
    .map((p) => p.slice(3));
  const t = Number(parts.t);
  if (!t || Math.abs(now / 1000 - t) > 300) return null;
  const expected = Buffer.from(createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex'));
  const ok = signatures.some((s) => {
    const b = Buffer.from(s);
    return b.length === expected.length && timingSafeEqual(b, expected);
  });
  if (!ok) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// Where Ionee finds a payment in her Stripe dashboard, to see it or refund it.
export function dashboardUrl(paymentIntent, livemode) {
  if (!paymentIntent) return '';
  return `https://dashboard.stripe.com/${livemode ? '' : 'test/'}payments/${paymentIntent}`;
}

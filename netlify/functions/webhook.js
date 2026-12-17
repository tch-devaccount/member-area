/**
 * The Cyber Hut — Stripe webhook handler
 * Acknowledges Stripe events. Subscription status is checked
 * directly via Stripe in data.js — no role updates needed.
 *
 * Required env vars: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
 */

exports.handler = async function(event) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method not allowed' };
  }

  const sig  = event.headers['stripe-signature'];
  const body = event.isBase64Encoded
    ? Buffer.from(event.body, 'base64').toString('utf8')
    : event.body;

  let stripeEvent;
  try {
    const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY, {
      apiVersion: '2025-03-31.basil'
    });
    stripeEvent = stripe.webhooks.constructEvent(body, sig, process.env.STRIPE_WEBHOOK_SECRET);
    console.log('[webhook] event received:', stripeEvent.type);
  } catch(err) {
    console.error('[webhook] signature error:', err.message);
    return { statusCode: 400, body: `Webhook error: ${err.message}` };
  }

  // Log key events for audit trail
  if (stripeEvent.type === 'checkout.session.completed') {
    const s = stripeEvent.data.object;
    console.log('[webhook] payment complete — customer:', s.customer, 'email:', s.customer_email, 'amount:', s.amount_total);
  }

  if (stripeEvent.type === 'customer.subscription.deleted') {
    const s = stripeEvent.data.object;
    console.log('[webhook] subscription cancelled — customer:', s.customer);
  }

  return { statusCode: 200, body: 'OK' };
};

/**
 * The Cyber Hut — IAM Market Intelligence
 * Creates a Stripe Checkout session for the selected plan.
 *
 * Query params:
 *   plan = "monthly" | "annual"
 *
 * Required env vars:
 *   STRIPE_SECRET_KEY
 *   STRIPE_PRICE_MONTHLY
 *   STRIPE_PRICE_ANNUAL
 *   URL (auto-set by Netlify)
 *   NETLIFY_SITE_ID
 */

const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY, {
  apiVersion: '2025-03-31.basil'
});

exports.handler = async function(event, context) {
  // Must be logged in
  const user = context.clientContext && context.clientContext.user;
  if (!user) {
    return { statusCode: 401, body: JSON.stringify({ error: 'Unauthorized' }) };
  }

  const plan = (event.queryStringParameters || {}).plan || 'monthly';
  const priceId = plan === 'annual'
    ? process.env.STRIPE_PRICE_ANNUAL
    : process.env.STRIPE_PRICE_MONTHLY;

  if (!priceId) {
    return { statusCode: 500, body: JSON.stringify({ error: 'Price not configured' }) };
  }

  try {
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer_email: user.email,
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${process.env.URL}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url:  `${process.env.URL}/?checkout=cancelled`,
      metadata: {
        netlify_user_id:   user.sub,
        netlify_site_id:   process.env.NETLIFY_SITE_ID,
        netlify_site_url:  process.env.URL,
      },
      subscription_data: {
        metadata: {
          netlify_user_id: user.sub,
        }
      }
    });

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: session.url })
    };
  } catch(err) {
    console.error('Stripe checkout error:', err.message);
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
};

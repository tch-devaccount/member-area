/**
 * The Cyber Hut — IAM Market Intelligence
 * Data function — fetches directly from Google Sheets API.
 * Checks Stripe for active subscription.
 *
 * Required env vars:
 *   GOOGLE_SERVICE_ACCOUNT_KEY  (full JSON key file contents)
 *   GOOGLE_SPREADSHEET_ID
 *   STRIPE_SECRET_KEY
 */

const { getGoogleAccessToken } = require('./google-auth');

const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY, {
  apiVersion: '2025-03-31.basil'
});

const SHEETS = {
  vendors:  'Vendors',
  taxonomy: 'Taxonomy',
  backlog:  'Backlog'
};

exports.handler = async function(event, context) {
  const user = context.clientContext && context.clientContext.user;
  if (!user) {
    return { statusCode: 401, body: JSON.stringify({ error: 'Unauthorized' }) };
  }

  // ── Check access ────────────────────────────────────────────────────────────
  const email      = user.email;
  const trialStart = user.user_metadata && user.user_metadata.trial_start;
  const trialDays  = trialStart
    ? Math.floor((Date.now() - new Date(trialStart)) / 86400000)
    : null;
  const inTrial    = trialDays !== null && trialDays <= 7;

  let isSubscriber = false;
  try {
    const customers = await stripe.customers.list({ email, limit: 1 });
    if (customers.data.length) {
      // Check for active OR trialing (free trial on a paid subscription)
      const [activeSubs, trialSubs] = await Promise.all([
        stripe.subscriptions.list({ customer: customers.data[0].id, status: 'active',   limit: 1 }),
        stripe.subscriptions.list({ customer: customers.data[0].id, status: 'trialing', limit: 1 })
      ]);
      isSubscriber = activeSubs.data.length > 0 || trialSubs.data.length > 0;
    }
  } catch(err) {
    console.error('[data] Stripe check error:', err.message);
  }

  console.log(`[data] ${email} — subscriber:${isSubscriber} inTrial:${inTrial} trialDays:${trialDays}`);

  if (!isSubscriber && !inTrial) {
    return {
      statusCode: 403,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        error:        'subscription_required',
        trialExpired: trialStart !== null && trialStart !== undefined,
        trialDays
      })
    };
  }

  // ── Fetch from Google Sheets API ────────────────────────────────────────────
  const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
  if (!spreadsheetId) {
    return { statusCode: 500, body: JSON.stringify({ error: 'GOOGLE_SPREADSHEET_ID not set' }) };
  }

  try {
    const token  = await getGoogleAccessToken(['https://www.googleapis.com/auth/spreadsheets.readonly']);
    const ranges = [SHEETS.vendors, SHEETS.taxonomy, `${SHEETS.backlog}!A:B`];
    const url    = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?ranges=${ranges.map(encodeURIComponent).join('&ranges=')}&majorDimension=ROWS`;

    const res  = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const data = await res.json();

    if (!res.ok) throw new Error(data.error?.message || `Sheets API error ${res.status}`);

    const [vendorData, taxonomyData, backlogData] = data.valueRanges.map(r => r.values || []);

    return {
      statusCode: 200,
      headers: {
        'Content-Type':  'application/json',
        'Cache-Control': 'private, max-age=600',
      },
      body: JSON.stringify({
        rows:         vendorData,
        taxonomy:     taxonomyData,
        backlog:      backlogData,
        isSubscriber,
        trialDays:    (inTrial && !isSubscriber) ? trialDays : null,
      })
    };
  } catch(err) {
    console.error('[data] Sheets error:', err.message);
    return { statusCode: 502, body: JSON.stringify({ error: err.message }) };
  }
};

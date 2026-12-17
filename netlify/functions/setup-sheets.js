/**
 * TCH — One-time setup: creates Evidence and Claims sheets with headers.
 * Run once from the analyst workbench. Analyst role required.
 */

const { getGoogleAccessToken } = require('./google-auth');

const SHEETS = {
  Evidence: [
    'ID', 'Vendor', 'Date', 'Sources Fetched', 'Sources Count',
    'Assigned Codes', 'In Their Words', 'Evidence Summary',
    'Confidence', 'Analyst Note', 'Status', 'Approved By', 'Approved Date'
  ],
  Claims: [
    'Evidence ID', 'Vendor', 'Date', 'Cap Code', 'Verdict',
    'Evidence', 'Source URL', 'Source Type', 'Status'
  ]
};

exports.handler = async function(event, context) {
  const user = context.clientContext && context.clientContext.user;
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Unauthorized' }) };
  const roles = (user.app_metadata && user.app_metadata.roles) || [];
  if (!roles.includes('analyst')) return { statusCode: 403, body: JSON.stringify({ error: 'Analyst access required' }) };

  const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
  try {
    const token   = await getGoogleAccessToken(['https://www.googleapis.com/auth/spreadsheets']);
    const hdrs    = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const baseUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}`;

    // Get existing sheets
    const metaRes = await fetch(`${baseUrl}?fields=sheets.properties.title`, { headers: hdrs });
    const meta    = await metaRes.json();
    const existing = (meta.sheets || []).map(s => s.properties.title);

    const results = [];
    for (const [title, headers] of Object.entries(SHEETS)) {
      if (!existing.includes(title)) {
        await fetch(`${baseUrl}:batchUpdate`, {
          method: 'POST', headers: hdrs,
          body: JSON.stringify({ requests: [{ addSheet: { properties: { title } } }] })
        });
        results.push(`Created ${title}`);
      } else {
        results.push(`${title} already exists`);
      }
      // Always write headers to row 1
      await fetch(`${baseUrl}/values/${encodeURIComponent(title + '!A1')}?valueInputOption=RAW`, {
        method: 'PUT', headers: hdrs,
        body: JSON.stringify({ values: [headers] })
      });
    }

    return { statusCode: 200, body: JSON.stringify({ success: true, results }) };
  } catch(err) {
    return { statusCode: 502, body: JSON.stringify({ error: err.message }) };
  }
};

/**
 * TCH Feedback — appends to Feedback sheet, creating it if needed.
 */

const { getGoogleAccessToken } = require('./google-auth');

const FEEDBACK_SHEET = 'Feedback';
const HEADERS        = [['Timestamp', 'Vendor', 'Email', 'Comment']];

exports.handler = async function(event, context) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const user = context.clientContext && context.clientContext.user;
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Unauthorized' }) };

  let body;
  try { body = JSON.parse(event.body); }
  catch(e) { return { statusCode: 400, body: JSON.stringify({ error: 'Invalid body' }) }; }

  const { vendor, comment } = body;
  if (!vendor || !comment || !comment.trim()) {
    return { statusCode: 400, body: JSON.stringify({ error: 'Vendor and comment required' }) };
  }

  const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
  if (!spreadsheetId) {
    return { statusCode: 500, body: JSON.stringify({ error: 'GOOGLE_SPREADSHEET_ID not set' }) };
  }

  try {
    const token   = await getGoogleAccessToken(['https://www.googleapis.com/auth/spreadsheets']);
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const baseUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}`;

    // Step 1: get spreadsheet metadata to check if Feedback sheet exists
    const metaRes  = await fetch(`${baseUrl}?fields=sheets.properties.title`, { headers });
    const meta     = await metaRes.json();
    if (!metaRes.ok) throw new Error(meta.error?.message || 'Could not read spreadsheet');

    const sheets       = meta.sheets || [];
    const sheetExists  = sheets.some(s => s.properties.title === FEEDBACK_SHEET);

    // Step 2: create sheet and add headers if it doesn't exist
    if (!sheetExists) {
      console.log('[feedback] creating Feedback sheet');
      const createRes = await fetch(`${baseUrl}:batchUpdate`, {
        method:  'POST',
        headers,
        body: JSON.stringify({
          requests: [{ addSheet: { properties: { title: FEEDBACK_SHEET } } }]
        })
      });
      const createData = await createRes.json();
      if (!createRes.ok) throw new Error(createData.error?.message || 'Could not create sheet');

      // Add headers
      await fetch(`${baseUrl}/values/${encodeURIComponent(FEEDBACK_SHEET + '!A1')}?valueInputOption=RAW`, {
        method:  'PUT',
        headers,
        body: JSON.stringify({ values: HEADERS })
      });
    }

    // Step 3: append the feedback row
    const row = [new Date().toISOString(), vendor, user.email, comment.trim()];
    const appendUrl = `${baseUrl}/values/${encodeURIComponent(FEEDBACK_SHEET)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
    const appendRes = await fetch(appendUrl, {
      method:  'POST',
      headers,
      body: JSON.stringify({ values: [row] })
    });
    const appendData = await appendRes.json();
    if (!appendRes.ok) throw new Error(appendData.error?.message || `Append error ${appendRes.status}`);

    console.log('[feedback] appended row for', vendor, 'from', user.email);
    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ success: true })
    };
  } catch(err) {
    console.error('[feedback] error:', err.message);
    return {
      statusCode: 502,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: err.message })
    };
  }
};

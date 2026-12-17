/**
 * TCH — Returns Vendor Sources sheet data for the analyst workbench.
 * Analyst role required.
 */

const { getGoogleAccessToken } = require('./google-auth');

exports.handler = async function(event, context) {
  const user = context.clientContext && context.clientContext.user;
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Unauthorized' }) };

  const roles = (user.app_metadata && user.app_metadata.roles) || [];
  if (!roles.includes('analyst')) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Analyst access required' }) };
  }

  const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
  if (!spreadsheetId) return { statusCode: 500, body: JSON.stringify({ error: 'Config error' }) };

  try {
    const token   = await getGoogleAccessToken(['https://www.googleapis.com/auth/spreadsheets.readonly']);
    const headers = { Authorization: `Bearer ${token}` };
    const res     = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent('Vendor Sources')}`,
      { headers }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || 'Could not read Vendor Sources');

    const rows = data.values || [];
    const hdr  = rows[0] || [];

    const idx = {
      name:    hdr.findIndex(h => h.toLowerCase().includes('name')),
      web:     hdr.findIndex(h => h.toLowerCase().includes('web url')),
      docs:    hdr.findIndex(h => h.toLowerCase().includes('docs')),
      dev:     hdr.findIndex(h => h.toLowerCase().includes('dev')),
      x:       hdr.findIndex(h => h.toLowerCase().includes('x handle')),
      youtube: hdr.findIndex(h => h.toLowerCase().includes('youtube')),
      blog:    hdr.findIndex(h => h.toLowerCase().includes('blog')),
    };

    const sources = rows.slice(1)
      .filter(r => (r[idx.name] || '').trim())
      .map(r => ({
        name:    (r[idx.name]    || '').trim(),
        web:     (r[idx.web]     || '').trim(),
        docs:    (r[idx.docs]    || '').trim(),
        dev:     (r[idx.dev]     || '').trim(),
        x:       (r[idx.x]       || '').trim(),
        youtube: (r[idx.youtube] || '').trim(),
        blog:    (r[idx.blog]    || '').trim(),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sources })
    };
  } catch(err) {
    console.error('[vendor-sources] error:', err.message);
    return { statusCode: 502, body: JSON.stringify({ error: err.message }) };
  }
};

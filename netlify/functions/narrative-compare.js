/**
 * TCH — Narrative Comparison Function
 * Compares the narrative positioning of 2-5 vendors using
 * ITW from Vendors sheet and latest Claims from Claims sheet.
 * Analyst role required.
 */

const { getGoogleAccessToken } = require('./google-auth');

exports.handler = async function(event, context) {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const user = context.clientContext && context.clientContext.user;
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Unauthorized' }) };

  const roles = (user.app_metadata && user.app_metadata.roles) || [];
  if (!roles.includes('analyst')) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Analyst access required' }) };
  }

  let body;
  try { body = JSON.parse(event.body); }
  catch(e) { return { statusCode: 400, body: JSON.stringify({ error: 'Invalid body' }) }; }

  const { vendorNames } = body;
  if (!vendorNames || vendorNames.length < 2 || vendorNames.length > 5) {
    return { statusCode: 400, body: JSON.stringify({ error: 'Select 2-5 vendors to compare' }) };
  }

  const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
  const anthropicKey  = process.env.ANTHROPIC_API_KEY;

  try {
    const token   = await getGoogleAccessToken(['https://www.googleapis.com/auth/spreadsheets.readonly']);
    const hdrs    = { Authorization: `Bearer ${token}` };
    const base    = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}`;

    // ── 1. Read Vendors sheet for ITW and caps ──────────────────────────────
    const vRes  = await fetch(`${base}/values/${encodeURIComponent('Vendors')}`, { headers: hdrs });
    const vData = await vRes.json();
    const vRows = vData.values || [];
    const vHdr  = vRows[0] || [];

    const nameIdx = vHdr.findIndex(h => h.toLowerCase().includes('name'));
    const itwIdx  = vHdr.findIndex(h => h.toLowerCase().includes('in their words'));
    const capIdx  = vHdr.findIndex(h => h.toLowerCase().includes('primary'));
    const tchIdx  = vHdr.findIndex(h => h.toLowerCase().includes('cyber hut comment'));

    const vendorData = {};
    vRows.slice(1).forEach(r => {
      const name = (r[nameIdx] || '').trim();
      if (vendorNames.some(v => v.toLowerCase() === name.toLowerCase())) {
        vendorData[name] = {
          name,
          itw:  (r[itwIdx]  || '').trim(),
          caps: (r[capIdx]  || '').trim(),
          tch:  (r[tchIdx]  || '').trim(),
          claims: []
        };
      }
    });

    // ── 2. Read Claims sheet for latest key claims per vendor ───────────────
    const cRes  = await fetch(`${base}/values/${encodeURIComponent('Claims')}`, { headers: hdrs });
    const cData = await cRes.json();
    const cRows = (cData.values || []).slice(1);
    const cHdr  = (cData.values || [])[0] || [];

    const vendorIdx  = cHdr.findIndex(h => h.toLowerCase().includes('vendor'));
    const typeIdx    = cHdr.findIndex(h => h.toLowerCase().includes('type'));
    const contentIdx = cHdr.findIndex(h => h.toLowerCase().includes('evidence') || h.toLowerCase().includes('content'));
    const dateIdx    = cHdr.findIndex(h => h.toLowerCase().includes('date'));

    // Get latest claims per vendor (Key Claim type only)
    const vendorLatestDate = {};
    cRows.forEach(r => {
      const vName = (r[vendorIdx] || '').trim();
      const date  = (r[dateIdx]   || '').trim();
      if (vendorNames.some(v => v.toLowerCase() === vName.toLowerCase())) {
        if (!vendorLatestDate[vName] || date > vendorLatestDate[vName]) {
          vendorLatestDate[vName] = date;
        }
      }
    });

    cRows.forEach(r => {
      const vName   = (r[vendorIdx]  || '').trim();
      const type    = (r[typeIdx]    || '').trim();
      const content = (r[contentIdx] || '').trim();
      const date    = (r[dateIdx]    || '').trim();
      const matched = Object.keys(vendorData).find(k => k.toLowerCase() === vName.toLowerCase());
      if (matched && type === 'Key Claim' && date === vendorLatestDate[vName]) {
        vendorData[matched].claims.push(content);
      }
    });

    // ── 3. Build narrative context for Claude ───────────────────────────────
    const narrativeContext = Object.values(vendorData).map(v => {
      const claimsText = v.claims.length
        ? `Key claims:\n${v.claims.map(c => `  - ${c}`).join('\n')}`
        : 'No structured claims available yet.';
      return `VENDOR: ${v.name}
Capability codes: ${v.caps}
In Their Words: "${v.itw || 'Not yet captured'}"
${claimsText}`;
    }).join('\n\n---\n\n');

    // ── 4. Claude narrative analysis ────────────────────────────────────────
    const prompt = `You are a senior analyst at The Cyber Hut, a cybersecurity research firm specialising in Identity and Access Management.

You have been given narrative data for ${vendorNames.length} IAM vendors. Analyse their positioning and messaging.

${narrativeContext}

Produce a structured narrative comparison. Return ONLY valid JSON:

{
  "shared_language": [
    "term or phrase used by multiple vendors e.g. 'zero trust', 'least privilege'"
  ],
  "vendor_positioning": [
    {
      "vendor": "vendor name",
      "core_position": "1-2 sentence summary of their distinct narrative position",
      "dominant_terms": ["3-5 most distinctive terms or phrases they use"],
      "tone": "technical | business | hybrid",
      "target_buyer": "who their messaging is aimed at e.g. CISO, developer, IAM team",
      "differentiation_strength": "Strong | Moderate | Weak",
      "differentiation_rationale": "why their narrative is or isn't differentiated"
    }
  ],
  "positioning_gaps": [
    "capability or theme that none of these vendors are leading with but represents an opportunity"
  ],
  "commoditised_claims": [
    "claims that appear across multiple vendors and therefore offer no differentiation"
  ],
  "narrative_summary": "3-4 sentence overview of how these vendors compare as a competitive set — who leads, who follows, where the market is converging"
}`;

    const claudeRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type':      'application/json',
        'x-api-key':         anthropicKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model:      'claude-haiku-4-5-20251001',
        max_tokens: 3000,
        messages:   [{ role: 'user', content: prompt }]
      })
    });

    if (!claudeRes.ok) throw new Error(`Claude API error ${claudeRes.status}`);
    const claudeData = await claudeRes.json();
    const rawText    = claudeData.content[0].text.trim();

    let analysis;
    try {
      const jsonStr = rawText.replace(/```json|```/g, '').trim();
      const start   = jsonStr.indexOf('{');
      const end     = jsonStr.lastIndexOf('}');
      analysis      = JSON.parse(jsonStr.slice(start, end + 1));
    } catch(e) {
      throw new Error('Claude returned non-JSON: ' + rawText.substring(0, 200));
    }

    console.log('[narrative] complete for:', vendorNames.join(', '));

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        success:    true,
        vendors:    vendorNames,
        analysis,
        vendorData: Object.values(vendorData).map(v => ({
          name: v.name, itw: v.itw, claimCount: v.claims.length
        }))
      })
    };

  } catch(err) {
    console.error('[narrative] error:', err.message);
    return {
      statusCode: 502,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: err.message })
    };
  }
};

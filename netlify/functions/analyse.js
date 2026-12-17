/**
 * The Cyber Hut — Vendor Analysis v3
 * Evidence collection anchored to taxonomy codes.
 * For each assigned cap code: find evidence supporting, contradicting or absent.
 * Flag emerging codes not yet assigned.
 */

const { getGoogleAccessToken } = require('./google-auth');

const VENDOR_SOURCES_SHEET = 'Vendor Sources';
const VENDORS_SHEET        = 'Vendors';
const TAXONOMY_SHEET       = 'Taxonomy';
const EVIDENCE_SHEET       = 'Evidence';
const CLAIMS_SHEET         = 'Claims';

const EVIDENCE_HEADERS = [
  'ID', 'Vendor', 'Date', 'Sources Fetched', 'Sources Count',
  'Assigned Codes', 'In Their Words', 'Evidence Summary',
  'Confidence', 'Analyst Note', 'Status', 'Approved By', 'Approved Date'
];

const CLAIMS_HEADERS = [
  'Evidence ID', 'Vendor', 'Date', 'Cap Code', 'Verdict',
  'Evidence', 'Source URL', 'Source Type', 'Status'
];
// Verdict: Supported | Weak | Not Found | Contradicted | Emerging

async function fetchPage(url, timeoutMs = 8000) {
  try {
    if (!url.startsWith('http')) url = 'https://' + url;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TCH-Research/1.0)' },
      redirect: 'follow'
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const html = await res.text();

    // Strip noise
    let clean = html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<nav[\s\S]*?<\/nav>/gi, '')
      .replace(/<footer[\s\S]*?<\/footer>/gi, '')
      .replace(/<header[\s\S]*?<\/header>/gi, '');

    // Extract sections using headings as anchors
    // Replace headings with a labelled marker so Claude knows where content begins
    clean = clean
      .replace(/<h1[^>]*>(.*?)<\/h1>/gi,  (_, t) => `
## H1: ${t.replace(/<[^>]+>/g,'').trim()}
`)
      .replace(/<h2[^>]*>(.*?)<\/h2>/gi,  (_, t) => `
## H2: ${t.replace(/<[^>]+>/g,'').trim()}
`)
      .replace(/<h3[^>]*>(.*?)<\/h3>/gi,  (_, t) => `
## H3: ${t.replace(/<[^>]+>/g,'').trim()}
`)
      .replace(/<li[^>]*>(.*?)<\/li>/gi,  (_, t) => `• ${t.replace(/<[^>]+>/g,'').trim()}
`)
      .replace(/<p[^>]*>(.*?)<\/p>/gi,    (_, t) => `${t.replace(/<[^>]+>/g,'').trim()}
`)
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    // Extract article links from index pages inline (avoids storing large HTML)
    let articleLinks = '';
    try {
      const isIndex = /blog|resource|news|insight|press|article/i.test(url);
      if (isIndex) {
        const links = await extractArticleLinks(html, url);
        if (links.length > 0) {
          articleLinks = '\n\nARTICLES ON THIS PAGE:\n' + links.map(l => `- "${l.title}" → ${l.url}`).join('\n');
        }
      }
    } catch(e2) {}

    return { text: clean.substring(0, 2500) + articleLinks };
  } catch(e) { return null; }
}

async function extractArticleLinks(html, baseUrl) {
  // Extract article/blog post links from index pages
  try {
    const base    = new URL(baseUrl);
    const links   = [];
    const linkRe  = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = linkRe.exec(html)) !== null && links.length < 10) {
      let href  = m[1].trim();
      const txt = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      // Only keep links that look like article URLs (have a path depth > 1)
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || txt.length < 10) continue;
      if (!href.startsWith('http')) {
        href = href.startsWith('/') ? `${base.protocol}//${base.hostname}${href}` : `${baseUrl}/${href}`;
      }
      try {
        const u = new URL(href);
        // Must be same domain and have a meaningful path
        if (u.hostname !== base.hostname) continue;
        const parts = u.pathname.split('/').filter(Boolean);
        if (parts.length < 2) continue;
        links.push({ url: href, title: txt.substring(0, 120) });
      } catch(e) {}
    }
    // Deduplicate
    const seen = new Set();
    return links.filter(l => { if (seen.has(l.url)) return false; seen.add(l.url); return true; });
  } catch(e) { return []; }
}

async function fetchNewsForVendor(vendorName) {
  try {
    const query   = `"${vendorName}" (announcement OR funding OR "press release" OR launch OR partnership)`;
    const feedUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-GB&gl=GB&ceid=GB:en`;
    const res     = await fetch(feedUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TCH-Research/1.0)' },
      redirect: 'follow'
    });
    if (!res.ok) return null;
    const xml  = await res.text();
    const dec  = s => (s||'').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>');
    const items = [];
    const itemRe = /<item>([\s\S]*?)<\/item>/g;
    let m;
    while ((m = itemRe.exec(xml)) !== null && items.length < 8) {
      const block = m[1];
      const get   = tag => {
        const r = new RegExp(`<${tag}[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/${tag}>`).exec(block);
        return r ? dec(r[1].trim()) : '';
      };
      const title   = get('title').replace(/ - [^-]+$/, ''); // strip source suffix
      const pubDate = get('pubDate');
      const source  = block.match(/<source[^>]*>([^<]+)<\/source>/)?.[1] || '';
      if (title) items.push(`[${pubDate ? new Date(pubDate).toISOString().slice(0,10) : 'recent'}] ${title}${source ? ' (' + source + ')' : ''}`);
    }
    return items.length ? items.join('\n') : null;
  } catch(e) {
    return null;
  }
}

async function sheetValues(baseUrl, headers, sheet) {
  const res  = await fetch(`${baseUrl}/values/${encodeURIComponent(sheet)}`, { headers });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || `Could not read ${sheet}`);
  return data.values || [];
}


async function appendRows(baseUrl, headers, sheet, rows) {
  const res  = await fetch(
    `${baseUrl}/values/${encodeURIComponent(sheet)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    { method: 'POST', headers, body: JSON.stringify({ values: rows }) }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || `Append to ${sheet} failed`);
}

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

  const { vendorName } = body;
  if (!vendorName) return { statusCode: 400, body: JSON.stringify({ error: 'vendorName required' }) };

  const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;
  const anthropicKey  = process.env.ANTHROPIC_API_KEY;
  if (!spreadsheetId || !anthropicKey) {
    return { statusCode: 500, body: JSON.stringify({ error: 'Server configuration error' }) };
  }

  try {
    const token       = await getGoogleAccessToken(['https://www.googleapis.com/auth/spreadsheets']);
    const shHdrs      = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const baseUrl     = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}`;

    // ── 1. Read vendor assigned caps from Vendors sheet ─────────────────────
    // Read all three sheets in parallel
    const [vendorRows, taxRows, srcRows] = await Promise.all([
      sheetValues(baseUrl, shHdrs, VENDORS_SHEET),
      sheetValues(baseUrl, shHdrs, TAXONOMY_SHEET),
      sheetValues(baseUrl, shHdrs, VENDOR_SOURCES_SHEET)
    ]);
    const vHdr       = vendorRows[0] || [];
    const nameIdx    = vHdr.findIndex(h => h.toLowerCase().includes('name'));
    const capIdx     = vHdr.findIndex(h => h.toLowerCase().includes('primary'));
    const secIdx     = vHdr.findIndex(h => h.toLowerCase().includes('secondary'));
    const itwIdx     = vHdr.findIndex(h => h.toLowerCase().includes('in their words'));

    const vendorRow  = vendorRows.slice(1).find(r =>
      (r[nameIdx] || '').trim().toLowerCase() === vendorName.trim().toLowerCase()
    );
    if (!vendorRow) {
      return { statusCode: 404, body: JSON.stringify({ error: `"${vendorName}" not found in Vendors sheet` }) };
    }

    const primaryCaps = (vendorRow[capIdx] || '').split(',').map(c => c.trim()).filter(Boolean);
    const secCaps     = (vendorRow[secIdx] || '').split(',').map(c => c.trim()).filter(Boolean);
    const allCaps     = [...new Set([...primaryCaps, ...secCaps])];
    const currentITW  = (vendorRow[itwIdx] || '').trim();

    if (allCaps.length === 0) {
      return { statusCode: 400, body: JSON.stringify({ error: `No taxonomy codes assigned to "${vendorName}"` }) };
    }

    // ── 2. Read taxonomy descriptions ───────────────────────────────────────
    const taxHdr  = taxRows[0] || [];
    const txCodeIdx  = taxHdr.findIndex(h => h.toLowerCase().includes('code') || h.toLowerCase() === 'capability');
    const txDescIdx  = taxHdr.findIndex(h => h.toLowerCase().includes('description') || h.toLowerCase().includes('notes'));

    const taxonomy = {};
    taxRows.slice(1).forEach(r => {
      const code = (r[txCodeIdx >= 0 ? txCodeIdx : 0] || '').trim();
      const desc = (r[txDescIdx >= 0 ? txDescIdx : 1] || '').trim();
      if (code) taxonomy[code] = desc;
    });

    // Build taxonomy context for prompt
    const taxContext = allCaps.map(code => {
      const label = primaryCaps.includes(code) ? 'PRIMARY' : 'SECONDARY';
      const desc  = taxonomy[code] || 'No description available';
      return `  ${code} [${label}]: ${desc}`;
    }).join('\n');

    // ── 3. Read Vendor Sources ───────────────────────────────────────────────
    const sHdr    = srcRows[0] || [];
    const sIdx    = {
      name: sHdr.findIndex(h => h.toLowerCase().includes('name')),
      web:  sHdr.findIndex(h => h.toLowerCase().includes('web url')),
      docs: sHdr.findIndex(h => h.toLowerCase().includes('docs')),
      dev:  sHdr.findIndex(h => h.toLowerCase().includes('dev')),
      x:    sHdr.findIndex(h => h.toLowerCase().includes('x handle')),
      yt:   sHdr.findIndex(h => h.toLowerCase().includes('youtube')),
      blog: sHdr.findIndex(h => h.toLowerCase().includes('blog')),
    };

    const srcRow = srcRows.slice(1).find(r =>
      (r[sIdx.name] || '').trim().toLowerCase() === vendorName.trim().toLowerCase()
    );
    if (!srcRow) {
      return { statusCode: 404, body: JSON.stringify({ error: `"${vendorName}" not found in Vendor Sources` }) };
    }

    const get = idx => idx >= 0 ? (srcRow[idx] || '').trim() : '';

    // ── 4. Fetch content ─────────────────────────────────────────────────────
    const sources = [];
    const webBase = get(sIdx.web);
    if (webBase) {
      const base = webBase.replace(/\/$/, '').replace(/^(?!https?:\/\/)/, 'https://');
      for (const path of ['', '/product', '/about']) {
        sources.push({ type: 'Website', url: base + path });
      }
    }
    [
      { key: 'docs', type: 'Documentation' },
      { key: 'dev',  type: 'Developer' },
      { key: 'blog', type: 'Blog' },
      { key: 'yt',   type: 'YouTube' },
    ].forEach(({ key, type }) => {
      const u = get(sIdx[key]);
      if (u) sources.push({ type, url: u.startsWith('http') ? u : 'https://' + u });
    });

    const xHandle = get(sIdx.x);
    if (xHandle) {
      sources.push({ type: 'Social', url: `https://nitter.net/${xHandle.replace(/^@/,'')}` });
    }

    const contentParts  = [];
    const fetchedSources = [];
    for (const src of sources) {
      const result = await fetchPage(src.url);
      if (result && result.text && result.text.length > 100) {
        const urlObj  = (() => { try { return new URL(src.url); } catch(e) { return null; } })();
        const path    = urlObj ? (urlObj.pathname === '/' ? '/homepage' : urlObj.pathname) : '';
        const domain  = urlObj ? urlObj.hostname : src.url;
        const label   = `[${src.type}] ${domain}${path}`;

        // For blog/resource/news index pages, append list of article links
        let articleLinks = '';
        const isIndex = /blog|resource|news|insight|press|article/i.test(src.url);
        if (isIndex && result.html) {
          const links = await extractArticleLinks(result.html, src.url);
          if (links.length > 0) {
            articleLinks = '\n\nARTICLES FOUND ON THIS PAGE (use these URLs when citing specific articles):\n'
              + links.map(l => `- "${l.title}" → ${l.url}`).join('\n');
          }
        }

        contentParts.push(`SOURCE: ${src.url}\nLABEL: ${label}\n\n${result.text}${articleLinks}`);
        fetchedSources.push({ ...src, label });
        console.log('[analyse] fetched:', label, isIndex && articleLinks ? '+ article links' : '');
      }
    }

    // Fetch recent news/press releases
    const newsContent = await fetchNewsForVendor(vendorName);
    if (newsContent) {
      contentParts.push(`[News/PR] Google News
${newsContent}`);
      fetchedSources.push({ type: 'News/PR', url: 'news.google.com' });
      console.log('[analyse] fetched news items');
    }

    if (contentParts.length === 0) {
      return { statusCode: 502, body: JSON.stringify({ error: 'Could not fetch any content' }) };
    }

    const combinedContent = contentParts.join('\n\n---\n\n').substring(0, 15000);

    // ── 5. Claude analysis anchored to taxonomy ──────────────────────────────
    const prompt = `You are a research assistant for The Cyber Hut, a cybersecurity analyst firm specialising in Identity and Access Management.

Vendor: "${vendorName}"
${currentITW ? `Current "In Their Words": "${currentITW}"` : ''}

ASSIGNED TAXONOMY CODES (verify each one):
${taxContext}

YOUR TASK:
1. For each assigned taxonomy code above, find evidence in the vendor content that SUPPORTS, WEAKENS, CONTRADICTS, or is ABSENT for that assignment.
2. Identify any EMERGING capabilities in their content that suggest new codes not yet assigned.
3. Extract or update the "In Their Words" — the vendor's single most representative verbatim statement about themselves.

SOURCE URLS AVAILABLE:
${fetchedSources.map((s,i) => `SOURCE_${i+1} [${s.type}]: ${s.url}`).join('\n')}

Return ONLY valid JSON:
{
  "in_their_words": "verbatim quote from their content, or updated version if current one is outdated",
  "itw_changed": true | false,
  "evidence_summary": "3-4 sentences on overall evidence quality and key findings",
  "confidence": "High | Medium | Low",
  "capability_verdicts": [
    {
      "cap_code": "B2E-IGA",
      "verdict": "Supported | Weak | Not Found | Contradicted | Emerging",
      "evidence": "specific description of what was found or not found",
      "source_url": "exact URL from SOURCE list above where evidence was found, or empty if not found"
    }
  ],
  "emerging_caps": [
    {
      "capability": "plain English description of what the vendor is doing e.g. AI agent access governance",
      "closest_existing_code": "the closest code from the assigned list, or empty if none",
      "why_different": "what makes this distinct from existing assigned codes",
      "suggested_new_code": "suggested code using ONLY existing domain prefixes (B2E-, B2C-, NHI-, Agent-) followed by a short descriptor e.g. Agent-Gov, NHI-Secrets",
      "source_url": "URL where this was observed"
    }
  ]
}

VENDOR CONTENT:
${combinedContent}`;

    const claudeRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type':      'application/json',
        'x-api-key':         anthropicKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model:      'claude-haiku-4-5-20251001',
        max_tokens: 4000,
        messages:   [{ role: 'user', content: prompt }]
      })
    });

    if (!claudeRes.ok) throw new Error(`Claude API error ${claudeRes.status}`);
    const claudeData = await claudeRes.json();
    const rawText    = claudeData.content[0].text.trim();
    console.log('[analyse] Claude raw (first 300):', rawText.substring(0, 300));

    let analysis;
    try {
      let jsonStr = rawText.replace(/```json|```/g, '').trim();
      const start = jsonStr.indexOf('{');
      const end   = jsonStr.lastIndexOf('}');
      if (start >= 0 && end > start) jsonStr = jsonStr.slice(start, end + 1);
      analysis = JSON.parse(jsonStr);
    } catch(e) {
      throw new Error('Claude returned non-JSON: ' + rawText.substring(0, 200));
    }

    // Strip any hallucinated codes not in the assigned list
    if (analysis.capability_verdicts) {
      const validSet = new Set(allCaps);
      const before   = analysis.capability_verdicts.length;
      analysis.capability_verdicts = analysis.capability_verdicts.filter(v => validSet.has(v.cap_code));
      if (analysis.capability_verdicts.length < before) {
        console.log('[analyse] stripped', before - analysis.capability_verdicts.length, 'hallucinated cap codes');
      }
    }

    console.log('[analyse] complete, confidence:', analysis.confidence,
      '| verdicts:', (analysis.capability_verdicts || []).length,
      '| emerging:', (analysis.emerging_caps || []).length);

    // ── 6. Write to sheets ───────────────────────────────────────────────────
    const id   = vendorName.substring(0, 3).toUpperCase().replace(/[^A-Z]/g, 'X') + '-' + Date.now().toString().slice(-6);
    const date = new Date().toISOString();

    // Evidence row
    await appendRows(baseUrl, shHdrs, EVIDENCE_SHEET, [[
      id, vendorName, date,
      fetchedSources.map(s => s.url).join(', '),
      fetchedSources.length,
      allCaps.join(', '),
      analysis.in_their_words   || '',
      analysis.evidence_summary || '',
      analysis.confidence       || '',
      '', 'Pending', '', ''
    ]]);

    // Claims — one row per capability verdict
    const claimRows = [];
    (analysis.capability_verdicts || []).forEach(v => {
      claimRows.push([
        id, vendorName, date,
        v.cap_code  || '',
        v.verdict   || '',
        v.evidence  || '',
        v.source_url || '',
        fetchedSources.find(s => s.url === v.source_url)?.type || '',
        'Pending'
      ]);
    });

    // Emerging caps
    (analysis.emerging_caps || []).forEach(e => {
      const content = [
        e.capability      ? 'Capability: ' + e.capability : '',
        e.why_different   ? 'Why different: ' + e.why_different : '',
        e.closest_existing_code ? 'Closest existing: ' + e.closest_existing_code : ''
      ].filter(Boolean).join(' | ');
      claimRows.push([
        id, vendorName, date,
        e.suggested_new_code || 'EMERGING',
        'Emerging',
        content || e.rationale || '',
        e.source_url || '',
        '',
        'Pending'
      ]);
    });

    if (claimRows.length > 0) {
      await appendRows(baseUrl, shHdrs, CLAIMS_SHEET, claimRows);
    }

    console.log('[analyse] claimRows count:', claimRows.length);
    console.log('[analyse] written:', id, '|', claimRows.length, 'claim rows');

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        success: true, id, vendorName,
        sourcesAnalysed:      fetchedSources.length,
        assignedCodes:        allCaps,
        in_their_words:       analysis.in_their_words,
        itw_changed:          analysis.itw_changed,
        evidence_summary:     analysis.evidence_summary,
        confidence:           analysis.confidence,
        capability_verdicts:  analysis.capability_verdicts  || [],
        emerging_caps:        analysis.emerging_caps || []
      })
    };

  } catch(err) {
    console.error('[analyse] error:', err.message);
    return {
      statusCode: 502,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: err.message })
    };
  }
};

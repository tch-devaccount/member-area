/**
 * The Cyber Hut — IAM Market Intelligence — news.js
 * Merges: vendor blog feed + vendor YouTube feed + vendor X (via Nitter) from the
 * "Vendor Sources" sheet, plus Google News. Login required.
 * Each item: { title, link, source, pubDate, type: 'blog'|'video'|'social'|'news' }
 */
const { getGoogleAccessToken } = require('./google-auth');

const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; TCH-IAM/1.0)' };
const dec = s => (s||'').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>');
const esc = s => (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const strip = s => (s||'').replace(/<[^>]+>/g,'').trim();

async function get(url, ms = 6000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers: UA, redirect: 'follow', signal: ctl.signal });
    if (!r.ok) return null;
    return await r.text();
  } catch { return null; } finally { clearTimeout(t); }
}

const tag = (block, name) => {
  const r = new RegExp(`<${name}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${name}>`).exec(block);
  return r ? dec(r[1].trim()) : '';
};

function parseFeed(xml, source, type, max = 5) {
  if (!xml) return [];
  const out = [];
  const re = /<(item|entry)[\s>]([\s\S]*?)<\/\1>/g;
  let m;
  while ((m = re.exec(xml)) !== null && out.length < max) {
    const b = m[2];
    const title = strip(tag(b, 'title'));
    let link = tag(b, 'link');
    if (!link || !link.startsWith('http')) {
      const h = b.match(/<link[^>]*href=["']([^"']+)["']/);
      link = h ? dec(h[1]) : tag(b, 'guid');
    }
    const pub = tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated');
    if (title && link && link.startsWith('http')) out.push({ title: esc(title), link, source: esc(source), pubDate: pub, type });
  }
  return out;
}

async function blogItems(blogUrl, vendor) {
  if (!blogUrl) return [];
  let base;
  try { base = new URL(blogUrl); } catch { return []; }
  const cands = [];
  const html = await get(blogUrl);
  if (html && /<(rss|feed)[\s>]/.test(html.slice(0, 500))) return parseFeed(html, vendor + ' blog', 'blog');
  if (html) {
    const re = /<link[^>]+type=["']application\/(?:rss|atom)\+xml["'][^>]*>/gi;
    let l;
    while ((l = re.exec(html)) !== null) {
      const h = l[0].match(/href=["']([^"']+)["']/);
      if (h) { try { cands.push(new URL(dec(h[1]), base).href); } catch {} }
    }
  }
  const root = base.href.replace(/\/$/, '');
  cands.push(root + '/feed', root + '/rss', root + '/feed.xml', root + '/rss.xml');
  for (const c of [...new Set(cands)].slice(0, 5)) {
    const items = parseFeed(await get(c, 4000), vendor + ' blog', 'blog');
    if (items.length) return items;
  }
  return [];
}

async function youtubeItems(yt, vendor) {
  if (!yt) return [];
  let feed = null;
  const ch = yt.match(/channel\/(UC[\w-]{20,})/);
  if (ch) feed = `https://www.youtube.com/feeds/videos.xml?channel_id=${ch[1]}`;
  else {
    const url = yt.startsWith('http') ? yt : `https://www.youtube.com/${yt.startsWith('@') ? yt : '@' + yt}`;
    const html = await get(url);
    const id = html && (html.match(/"channelId":"(UC[\w-]{20,})"/) || html.match(/channel_id=(UC[\w-]{20,})/));
    if (id) feed = `https://www.youtube.com/feeds/videos.xml?channel_id=${id[1]}`;
  }
  return feed ? parseFeed(await get(feed), vendor + ' on YouTube', 'video') : [];
}

async function xItems(handle, vendor) {
  if (!handle) return [];
  const h = handle.replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//, '').replace(/^@/, '').split(/[/?]/)[0];
  if (!h) return [];
  const xml = await get(`https://nitter.net/${encodeURIComponent(h)}/rss`, 4000);
  return parseFeed(xml, `@${h}`, 'social', 3);
}

async function googleNews(q) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q + ' identity security IAM')}&hl=en-GB&gl=GB&ceid=GB:en`;
  const xml = await get(url, 7000);
  if (!xml) return [];
  const out = [];
  const re = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = re.exec(xml)) !== null && out.length < 6) {
    const b = m[1];
    let title = tag(b, 'title');
    const md = title.match(/^\[(.+)\]\(https?:\/\/[^)]+\)$/);
    if (md) title = md[1];
    const src = b.match(/<source[^>]*>([^<]+)<\/source>/)?.[1]?.trim() || '';
    if (src && title.endsWith(' - ' + src)) title = title.slice(0, -(src.length + 3));
    const hrefM = tag(b, 'description').match(/href=["']([^"']+)["']/);
    const link = (hrefM && hrefM[1].startsWith('http')) ? hrefM[1] : (tag(b, 'link') || tag(b, 'guid'));
    if (title && link && link.startsWith('http')) out.push({ title: esc(title), link, source: esc(src), pubDate: tag(b, 'pubDate'), type: 'news' });
  }
  return out;
}

async function vendorSource(name) {
  const id = process.env.GOOGLE_SPREADSHEET_ID;
  if (!id) return null;
  try {
    const token = await getGoogleAccessToken(['https://www.googleapis.com/auth/spreadsheets.readonly']);
    const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${encodeURIComponent('Vendor Sources')}`,
      { headers: { Authorization: `Bearer ${token}` } });
    const d = await r.json();
    if (!r.ok) return null;
    const rows = d.values || [], hdr = (rows[0] || []).map(h => (h || '').toLowerCase());
    const f = k => hdr.findIndex(h => h.includes(k));
    const i = { n: f('name'), x: f('x handle'), y: f('youtube'), b: f('blog') };
    const row = rows.slice(1).find(r => (r[i.n] || '').trim().toLowerCase() === name.toLowerCase());
    if (!row) return null;
    return { x: (row[i.x] || '').trim(), yt: (row[i.y] || '').trim(), blog: (row[i.b] || '').trim() };
  } catch (e) { console.error('[news] sources:', e.message); return null; }
}

exports.handler = async function(event, context) {
  const user = context.clientContext && context.clientContext.user;
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Unauthorized', items: [] }) };

  const q = ((event.queryStringParameters || {}).q || '').trim().slice(0, 100);
  if (!q) return { statusCode: 400, body: JSON.stringify({ error: 'Missing q', items: [] }) };

  try {
    const [src, news] = await Promise.all([vendorSource(q), googleNews(q)]);
    const [blog, video, social] = src
      ? await Promise.all([blogItems(src.blog, q), youtubeItems(src.yt, q), xItems(src.x, q)])
      : [[], [], []];

    const ts = i => { const t = Date.parse(i.pubDate); return isNaN(t) ? 0 : t; };
    const seen = new Set();
    const items = [...blog, ...video, ...social, ...news]
      .filter(i => !seen.has(i.link) && seen.add(i.link))
      .sort((a, b) => ts(b) - ts(a))
      .slice(0, 12);

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=3600' },
      body: JSON.stringify({ items, query: q })
    };
  } catch (err) {
    return { statusCode: 502, body: JSON.stringify({ error: err.message, items: [] }) };
  }
};

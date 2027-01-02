// Free Markdown negotiation and site search for the public Unseen Faultlines site.
const HOST = 'unseenfaultlines.com';
const MAX_RESULTS = 8;

const FRONT_MATTER = [
  '---',
  'agent:',
  '  instructions: "Use this search API to find relevant content across this site with keywords or natural-language queries, instead of crawling individual pages. Results are returned in Markdown."',
  '  endpoint: "https://unseenfaultlines.com/.well-known/search?q={query}"',
  '  method: "GET"',
  '  documentation: "https://developers.cloudflare.com/ai-search/how-to/search-for-agents/"',
  '---',
  '',
  '',
].join('\n');

const STOP_WORDS = new Set([
  'a','an','and','are','as','at','be','by','can','did','do','does','for','from','how',
  'i','in','is','it','of','on','or','the','to','was','were','what','when','where',
  'which','who','why','with','about',
]);

let cachedIndex = null;
let cachedAt = 0;
let cachedOrigin = '';

function wantsMarkdown(accept) {
  if (!accept || !accept.toLowerCase().includes('text/')) return false;
  const ranges = accept.toLowerCase().split(',').map((part) => {
    const [type, ...params] = part.split(';').map((s) => s.trim());
    let q = 1;
    for (const p of params) {
      if (p.startsWith('q=')) {
        const n = Number(p.slice(2));
        q = Number.isFinite(n) ? n : 0;
      }
    }
    return { type, q };
  });
  const md = ranges.find((r) => r.type === 'text/markdown');
  if (!md || md.q <= 0) return false;
  const html = ranges.find((r) => r.type === 'text/html');
  return !html || md.q >= html.q;
}

function addVary(headers) {
  const current = headers.get('Vary');
  if (!current) {
    headers.set('Vary', 'Accept');
    return;
  }
  const values = current.split(',').map((s) => s.trim().toLowerCase());
  if (!values.includes('accept') && !values.includes('*')) {
    headers.set('Vary', current + ', Accept');
  }
}

function markdownPath(pathname) {
  if (pathname.endsWith('/')) return pathname + 'index.md';
  if (pathname.endsWith('.html')) return pathname.slice(0, -5) + '.md';
  if (!pathname.split('/').pop().includes('.')) return pathname + '/index.md';
  return null;
}

const normalize = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const words = (s) => normalize(s).match(/[\p{L}\p{N}]+/gu) || [];
const escapeMarkdown = (s) => String(s).replace(/[\\[\]<>*_#]/g, '\\$&');

async function getIndex(origin) {
  if (cachedIndex && cachedOrigin === origin && Date.now() - cachedAt < 60000) return cachedIndex;
  const res = await fetch(origin + '/search-index.json', { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error('Search index returned ' + res.status);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error('Invalid search index');
  cachedIndex = data.map((e) => ({
    ...e,
    titleNorm: normalize(e.title),
    descNorm: normalize(e.description),
    textNorm: normalize(e.text),
  }));
  cachedAt = Date.now();
  cachedOrigin = origin;
  return cachedIndex;
}

function searchResponse(body, status, head, extra = {}) {
  const headers = new Headers({
    'Content-Type': 'text/markdown; charset=utf-8',
    'Accept-Query': 'application/x-www-form-urlencoded',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': status === 200 ? 'public, max-age=300' : 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  });
  return new Response(head ? null : body, { status, headers });
}

function snippet(entry, terms) {
  const text = entry.text || entry.description || '';
  const lower = entry.text ? entry.textNorm : normalize(text);
  let pos = -1;
  for (const t of terms) {
    const i = lower.indexOf(t);
    if (i >= 0 && (pos < 0 || i < pos)) pos = i;
  }
  if (pos < 0) return entry.description || text.slice(0, 240);
  // Normalization can change string length; keep the snippet within bounds.
  const start = Math.max(0, Math.min(pos, text.length) - 80);
  const end = Math.min(text.length, start + 260);
  return (start > 0 ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '');
}

async function search(request, url) {
  const head = request.method === 'HEAD';
  if (request.method !== 'GET' && !head) {
    return searchResponse('# Search results\n\nUse GET /.well-known/search?q={query}.\n', 405, false, { Allow: 'GET, HEAD' });
  }
  const raw = (url.searchParams.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!raw) {
    return searchResponse('# Search results\n\nProvide a search query, for example https://unseenfaultlines.com/.well-known/search?q=Oroville%20Dam . Browse all episodes at https://unseenfaultlines.com/episodes/.\n', 200, head);
  }
  let terms = [...new Set(words(raw))];
  const meaningful = terms.filter((t) => !STOP_WORDS.has(t));
  if (meaningful.length) terms = meaningful;
  terms = terms.slice(0, 12);

  let index;
  try {
    index = await getIndex(url.origin);
  } catch (err) {
    console.error('Search index unavailable:', String(err));
    return searchResponse('# Search results\n\nSearch is temporarily unavailable. Please try again shortly.\n', 503, head, { 'Retry-After': '60' });
  }

  const phrase = normalize(raw);
  const results = [];
  for (const entry of index) {
    let score = 0;
    let matched = 0;
    for (const term of terms) {
      let s = 0;
      if (entry.titleNorm.includes(term)) s += 8;
      if (entry.descNorm.includes(term)) s += 4;
      if (entry.textNorm.includes(term)) s += 1;
      if (s) matched++;
      score += s;
    }
    // Match numeric terms such as 51 only as whole words.
    if (!matched) continue;
    if (entry.titleNorm.includes(phrase)) score += 12;
    if (entry.descNorm.includes(phrase) || entry.textNorm.includes(phrase)) score += 10;
    score += matched * 3;
    if (matched === terms.length) score += 8;
    if (/\/episodes\/.+/.test(new URL(entry.url).pathname)) score += 2;
    results.push({ entry, score, matched });
  }
  // For multiword queries, require all words when possible; otherwise prefer
  // results containing most of the query words.
  const required = terms.length <= 2 ? terms.length : Math.ceil(terms.length / 2);
  const filtered = results.filter((r) => r.matched >= required);
  // Remove partial numeric matches such as "51" inside "1951".
  const exact = filtered.filter((r) => terms.every((t) => {
    if (!/^\d+$/.test(t)) return true;
    const e = r.entry;
    return words(e.title + ' ' + e.description + ' ' + e.text).includes(t);
  }));
  exact.sort((a, b) => b.score - a.score || a.entry.url.localeCompare(b.entry.url));
  const top = exact.slice(0, MAX_RESULTS);

  let body = '# Search results\n\n';
  if (!top.length) {
    body += 'No public pages on Unseen Faultlines match "' + escapeMarkdown(raw) + '".\n';
  } else {
    body += 'Results for "' + escapeMarkdown(raw) + '":\n\n';
    for (const { entry } of top) {
      body += '## [' + escapeMarkdown(entry.title) + '](' + entry.url + ')\n\n' + snippet(entry, terms).replace(/[<>]/g, '') + '\n\n';
    }
    if (exact.length > top.length) {
      body += 'Showing the top ' + top.length + ' of ' + exact.length + ' matching pages.\n';
    }
  }
  return searchResponse(body.trimEnd() + '\n', 200, head);
}

async function handle(request) {
  const url = new URL(request.url);
  if (url.hostname !== HOST) return fetch(request);

  if (url.pathname === '/.well-known/search') return search(request, url);

  const readable = request.method === 'GET' || request.method === 'HEAD';
  const mdPath = readable ? markdownPath(url.pathname) : null;

  if (mdPath && wantsMarkdown(request.headers.get('Accept'))) {
    // Preserve origin redirects for page URLs without a trailing slash.
    if (!url.pathname.endsWith('/') && !url.pathname.endsWith('.html')) {
      const original = await fetch(request);
      if (!(original.headers.get('Content-Type') || '').toLowerCase().includes('text/html')) return original;
      const response = await fetchMarkdown(request, url, mdPath);
      if (response) {
        if (original.body) await original.body.cancel();
        return response;
      }
      return withVary(original);
    }
    const response = await fetchMarkdown(request, url, mdPath);
    if (response) return response;
  }

  const original = await fetch(request);
  const type = (original.headers.get('Content-Type') || '').toLowerCase();
  if (type.includes('text/html') || (original.status === 304 && mdPath)) return withVary(original);
  return original;
}

async function fetchMarkdown(request, url, mdPath) {
  const twin = new URL(mdPath, url.origin);
  if (url.search) twin.search = url.search;
  const md = await fetch(twin.toString(), {
    method: 'GET',
    headers: { Accept: 'text/plain' },
    redirect: 'manual',
  });
  if (!md.ok || (md.headers.get('Content-Type') || '').toLowerCase().includes('text/html')) {
    if (md.body) await md.body.cancel();
    return null;
  }
  const body = await md.text();
  const headers = new Headers(md.headers);
  for (const h of ['Content-Length', 'Content-Encoding', 'ETag', 'Last-Modified']) headers.delete(h);
  headers.set('Content-Type', 'text/markdown; charset=utf-8');
  headers.set('Access-Control-Allow-Origin', '*');
  addVary(headers);
  return new Response(request.method === 'HEAD' ? null : FRONT_MATTER + body, {
    status: 200,
    headers,
  });
}

function withVary(response) {
  const headers = new Headers(response.headers);
  addVary(headers);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request) {
    try {
      return await handle(request);
    } catch (err) {
      console.error('Worker error; serving origin:', String(err));
      return fetch(request);
    }
  },
};

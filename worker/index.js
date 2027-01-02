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

// ---------------------------------------------------------------------------
// Read-only MCP server (Streamable HTTP), discovery documents and health check.
// ---------------------------------------------------------------------------
const SITE = 'https://unseenfaultlines.com';
const MCP_VERSION = '1.0.0';
const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_QUERY = 200;
const MAX_MCP_RESULTS = 8;
const MAX_BODY_BYTES = 16384;

const SERVER_CARD = {
  $schema: 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
  name: 'com.unseenfaultlines/episodes',
  version: MCP_VERSION,
  title: 'Unseen Faultlines',
  description: 'Read-only search of Unseen Faultlines documentary episodes and their cited sources.',
  remotes: [{ type: 'streamable-http', url: SITE + '/mcp' }],
};

const TOOLS = [
  {
    name: 'search_episodes',
    title: 'Search Unseen Faultlines episodes',
    description: 'Search public Unseen Faultlines documentary episodes and pages by keyword. Returns matching titles, page URLs, slugs and short snippets.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words to search for, for example "Oroville Dam". Up to 200 characters.', maxLength: MAX_QUERY },
        limit: { type: 'integer', description: 'Maximum number of results, 1 to 8. Default 5.', minimum: 1, maximum: MAX_MCP_RESULTS, default: 5 },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'get_episode',
    title: 'Get an Unseen Faultlines episode',
    description: 'Return one public episode as Markdown, including its summary, chapters, cited sources and YouTube link. The slug is the last part of the episode page address, for example "oroville-3-44-p-m-188-000-told-to-leave". Call without a slug to list every public episode and its slug.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Episode slug, for example "oroville-3-44-p-m-188-000-told-to-leave".', maxLength: 200 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

function jsonResponse(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data, null, 2) + '\n', {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      ...extra,
    },
  });
}

function slugOf(url) {
  const m = /^\/episodes\/([^/]+)\/$/.exec(new URL(url).pathname);
  return m ? m[1] : null;
}

async function episodeList(origin) {
  const index = await getIndex(origin);
  return index
    .map((e) => ({ slug: slugOf(e.url), title: e.title, url: e.url, description: e.description }))
    .filter((e) => e.slug);
}

function rankEntries(index, raw, limit) {
  let terms = [...new Set(words(raw))];
  const meaningful = terms.filter((t) => !STOP_WORDS.has(t));
  if (meaningful.length) terms = meaningful;
  terms = terms.slice(0, 12);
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
    if (!matched) continue;
    if (entry.titleNorm.includes(phrase)) score += 12;
    if (entry.descNorm.includes(phrase) || entry.textNorm.includes(phrase)) score += 10;
    score += matched * 3;
    if (matched === terms.length) score += 8;
    if (slugOf(entry.url)) score += 2;
    results.push({ entry, score, matched });
  }
  const required = terms.length <= 2 ? terms.length : Math.ceil(terms.length / 2);
  const exact = results.filter((r) => r.matched >= required).filter((r) => terms.every((t) => {
    if (!/^\d+$/.test(t)) return true;
    const e = r.entry;
    return words(e.title + ' ' + e.description + ' ' + e.text).includes(t);
  }));
  exact.sort((a, b) => b.score - a.score || a.entry.url.localeCompare(b.entry.url));
  return { terms, top: exact.slice(0, limit), total: exact.length };
}

function toolResult(text, structured, isError = false) {
  const result = { content: [{ type: 'text', text }] };
  if (structured) result.structuredContent = structured;
  if (isError) result.isError = true;
  return result;
}

async function callSearchEpisodes(args, origin) {
  if (typeof args.query !== 'string' || !args.query.trim()) {
    return toolResult('The "query" argument is required and must be a non-empty string.', null, true);
  }
  if (args.query.length > MAX_QUERY) {
    return toolResult('The "query" argument must be at most ' + MAX_QUERY + ' characters.', null, true);
  }
  let limit = 5;
  if (args.limit !== undefined) {
    if (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > MAX_MCP_RESULTS) {
      return toolResult('The "limit" argument must be an integer from 1 to ' + MAX_MCP_RESULTS + '.', null, true);
    }
    limit = args.limit;
  }
  const raw = args.query.replace(/\s+/g, ' ').trim();
  const index = await getIndex(origin);
  const { terms, top, total } = rankEntries(index, raw, limit);
  const results = top.map(({ entry }) => ({
    title: entry.title,
    url: entry.url,
    slug: slugOf(entry.url),
    description: entry.description,
    snippet: snippet(entry, terms).replace(/[<>]/g, ''),
  }));
  let text = results.length
    ? 'Found ' + total + ' matching page' + (total === 1 ? '' : 's') + ' for "' + raw + '"' + (total > results.length ? ' (showing ' + results.length + ')' : '') + ':\n\n'
    : 'No public pages on Unseen Faultlines match "' + raw + '".\n';
  for (const r of results) {
    text += '- ' + r.title + '\n  ' + r.url + (r.slug ? '\n  slug: ' + r.slug : '') + '\n  ' + r.snippet + '\n';
  }
  return toolResult(text.trimEnd() + '\n', { query: raw, total, results });
}

async function callGetEpisode(args, origin) {
  const episodes = await episodeList(origin);
  const listing = () => episodes.map((e) => '- ' + e.slug + ': ' + e.title).join('\n');
  if (args.slug === undefined || args.slug === null || args.slug === '') {
    return toolResult('Public Unseen Faultlines episodes:\n\n' + listing() + '\n', { episodes });
  }
  if (typeof args.slug !== 'string' || args.slug.length > 200) {
    return toolResult('The "slug" argument must be a string of at most 200 characters.', null, true);
  }
  let slug = args.slug.trim().replace(/^https?:\/\/unseenfaultlines\.com/i, '').replace(/^\/?episodes\//, '').replace(/\/(index\.(md|html))?$/, '');
  const episode = episodes.find((e) => e.slug === slug);
  if (!episode) {
    return toolResult('No public episode has the slug "' + slug + '". Public episodes:\n\n' + listing() + '\n', { episodes }, true);
  }
  const res = await fetch(origin + '/episodes/' + slug + '/index.md', { headers: { Accept: 'text/plain' } });
  if (!res.ok) return toolResult('The episode page is temporarily unavailable.', null, true);
  const markdown = await res.text();
  const youtube = (/\((https:\/\/www\.youtube\.com\/watch\?v=[^)]+)\)/.exec(markdown) || [])[1] || null;
  return toolResult(markdown, { slug, title: episode.title, url: episode.url, youtube, markdown });
}

function rpcError(id, code, message, status = 200) {
  return mcpResponse({ jsonrpc: '2.0', id: id ?? null, error: { code, message } }, status);
}

function mcpResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'mcp-protocol-version',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function originAllowed(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return u.protocol === 'https:' || u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

async function handleMcpMessage(msg, origin) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return rpcError(msg && msg.id, -32600, 'Invalid Request', 400);
  }
  const isNotification = msg.id === undefined || msg.id === null;
  if (isNotification) {
    // Notifications such as notifications/initialized need no response body.
    return new Response(null, { status: 202, headers: { 'Access-Control-Allow-Origin': '*' } });
  }
  const params = msg.params && typeof msg.params === 'object' ? msg.params : {};
  switch (msg.method) {
    case 'initialize': {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested) ? requested : SUPPORTED_PROTOCOLS[1];
      return mcpResponse({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'unseenfaultlines', title: 'Unseen Faultlines', version: MCP_VERSION, websiteUrl: SITE + '/' },
          instructions: 'Use search_episodes to find public Unseen Faultlines documentary episodes, then get_episode with a slug to read the summary, chapters, cited sources and YouTube link. This server is free and read-only.',
        },
      });
    }
    case 'ping':
      return mcpResponse({ jsonrpc: '2.0', id: msg.id, result: {} });
    case 'tools/list':
      return mcpResponse({ jsonrpc: '2.0', id: msg.id, result: { tools: TOOLS } });
    case 'tools/call': {
      const name = params.name;
      const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {};
      let result;
      try {
        if (name === 'search_episodes') result = await callSearchEpisodes(args, origin);
        else if (name === 'get_episode') result = await callGetEpisode(args, origin);
        else return rpcError(msg.id, -32602, 'Unknown tool: ' + String(name));
      } catch (err) {
        console.error('MCP tool failed:', String(err));
        result = toolResult('The request could not be completed right now. Please try again shortly.', null, true);
      }
      return mcpResponse({ jsonrpc: '2.0', id: msg.id, result });
    }
    default:
      return rpcError(msg.id, -32601, 'Method not found: ' + msg.method);
  }
}

async function mcpEndpoint(request, url) {
  if (!originAllowed(request)) {
    return rpcError(null, -32000, 'Origin not allowed', 403);
  }
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id',
        'Access-Control-Max-Age': '86400',
      },
    });
  }
  if (request.method === 'GET' || request.method === 'HEAD') {
    // No server-initiated SSE stream. Browsers asking for HTML get the documentation page.
    const accept = request.headers.get('Accept') || '';
    if (accept.includes('text/html')) return Response.redirect(SITE + '/agents/', 302);
    return new Response(request.method === 'HEAD' ? null : JSON.stringify({
      name: 'Unseen Faultlines MCP server',
      transport: 'streamable-http',
      endpoint: SITE + '/mcp',
      serverCard: SITE + '/mcp/server-card',
      documentation: SITE + '/agents/',
      note: 'Send JSON-RPC 2.0 requests with HTTP POST.',
    }, null, 2) + '\n', {
      status: 405,
      headers: { Allow: 'POST, OPTIONS', 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=3600' },
    });
  }
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST, OPTIONS', 'Access-Control-Allow-Origin': '*' } });
  }
  const version = request.headers.get('MCP-Protocol-Version');
  if (version && !SUPPORTED_PROTOCOLS.includes(version)) {
    return rpcError(null, -32600, 'Unsupported MCP-Protocol-Version: ' + version, 400);
  }
  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > MAX_BODY_BYTES) return rpcError(null, -32600, 'Request body too large', 413);
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return rpcError(null, -32600, 'Request body too large', 413);
  let msg;
  try {
    msg = JSON.parse(text);
  } catch {
    return rpcError(null, -32700, 'Parse error', 400);
  }
  if (Array.isArray(msg)) return rpcError(null, -32600, 'Batch requests are not supported', 400);
  return handleMcpMessage(msg, url.origin);
}

async function serveStatic(request, path, type, extra = {}) {
  const res = await fetch(new URL(path, request.url).toString(), { headers: { Accept: '*/*' } });
  if (!res.ok) return res;
  const headers = new Headers(res.headers);
  headers.set('Content-Type', type);
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Cache-Control', 'public, max-age=3600');
  headers.set('X-Content-Type-Options', 'nosniff');
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return new Response(request.method === 'HEAD' ? null : res.body, { status: 200, headers });
}

async function agentDiscovery(request, url) {
  const p = url.pathname;
  const get = request.method === 'GET' || request.method === 'HEAD';
  if (p === '/mcp' || p === '/mcp/') return mcpEndpoint(request, url);
  if (!get) return null;
  if (p === '/mcp/server-card' || p === '/mcp/server-card/') return jsonResponse(SERVER_CARD, 200, { 'Content-Type': 'application/mcp-server-card+json' });
  if (p === '/.well-known/api-catalog') {
    return serveStatic(request, '/.well-known/api-catalog', 'application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"', {
      Link: '<https://unseenfaultlines.com/.well-known/api-catalog>; rel="api-catalog"',
    });
  }
  if (p === '/.well-known/poppy.json') return serveStatic(request, p, 'application/json; charset=utf-8');
  if (p === '/openapi.json') return serveStatic(request, p, 'application/json; charset=utf-8');
  if (p === '/.well-known/ard.json') return serveStatic(request, '/.well-known/ai-catalog.json', 'application/ai-catalog+json');
  if (p === '/health' || p === '/health/') {
    let indexOk = true;
    try { await getIndex(url.origin); } catch { indexOk = false; }
    return jsonResponse({ status: indexOk ? 'ok' : 'degraded', site: SITE + '/', search: SITE + '/.well-known/search?q={query}', mcp: SITE + '/mcp' }, indexOk ? 200 : 503, { 'Cache-Control': 'public, max-age=60' });
  }
  if (p === '/.well-known/oauth-protected-resource' || p.startsWith('/.well-known/oauth-protected-resource/')) {
    // This site has no sign-in. Personal Agent Protocol clients expect a plain 404 here.
    return new Response(request.method === 'HEAD' ? null : 'Not found\n', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=3600' },
    });
  }
  return null;
}

async function handle(request) {
  const url = new URL(request.url);
  if (url.hostname !== HOST) return fetch(request);

  if (url.pathname === '/.well-known/search') return search(request, url);

  const discovered = await agentDiscovery(request, url);
  if (discovered) return discovered;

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

// Postbuild: generate a Markdown twin for every built HTML page and a search index.
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'parse5';

const SITE = 'https://unseenfaultlines.com';
const dist = path.resolve('dist');

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? walk(p) : [p];
});
const find = (n, tag) => {
  if (n.tagName === tag) return n;
  for (const c of n.childNodes || []) {
    const f = find(c, tag);
    if (f) return f;
  }
};
const attrs = (n) => Object.fromEntries((n.attrs || []).map((a) => [a.name, a.value]));
const classes = (n) => (attrs(n).class || '').split(/\s+/);
const abs = (href, base) => {
  try {
    const u = new URL(href, base);
    return ['http:', 'https:'].includes(u.protocol) ? u.href : '';
  } catch {
    return '';
  }
};

const skip = new Set(['script', 'style', 'noscript', 'svg', 'iframe', 'button', 'form', 'input', 'select', 'textarea', 'template', 'img']);
const skipClasses = new Set(['ep-num', 'episode-code', 'short-code', 'short-thumb', 'card-thumb', 'eyebrow', 'source-host']);

function ignored(n) {
  if (n.nodeName === '#comment') return true;
  if (!n.tagName) return false;
  const a = attrs(n);
  return skip.has(n.tagName) || 'hidden' in a || classes(n).some((c) => skipClasses.has(c));
}

const blocks = new Set(['p','div','section','article','header','footer','main','figure','figcaption','details','nav','aside','dl','dt','dd','pre','address']);
const clean = (s) => s.replace(/\s+/g, ' ').trim();
const escapeText = (s) => s.replace(/[\\*[\]<>]/g, (c) => c === '<' ? '&lt;' : c === '>' ? '&gt;' : '\\' + c);
const linkUrl = (u) => u.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/ /g, '%20');

function tidy(s) {
  return s.split('\n')
    .map((l) => l.trim())
    .map((l) => l.replace(/^[/·]\s+/, ''))
    .filter((l) => !/^[/·|—-]$/.test(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function render(n, base) {
  if (ignored(n)) return '';
  if (n.nodeName === '#text') return escapeText(n.value.replace(/\s+/g, ' '));
  const t = n.tagName;
  const a = attrs(n);
  const children = () => (n.childNodes || []).map((c) => render(c, base)).join('');

  if (t === 'details' && classes(n).includes('transcript')) {
    return '\n\n[Read the full transcript on the episode page](' + linkUrl(base + '#transcript-heading') + ')\n\n';
  }
  if (/^h[1-6]$/.test(t || '')) {
    const content = clean(children());
    return content ? '\n\n' + '#'.repeat(Number(t[1])) + ' ' + content + '\n\n' : '';
  }
  if (t === 'a') {
    const content = clean(children());
    const href = a.href ? abs(a.href, base) : '';
    if (!content) return '';
    const label = content.replace(/(^|[^\\])\[/g, '$1\\[').replace(/(^|[^\\])\]/g, '$1\\]');
    return href ? '[' + label + '](' + linkUrl(href) + ')' : content;
  }
  if (t === 'br') return '\n';
  if (t === 'hr') return '\n\n---\n\n';
  if (t === 'strong' || t === 'b') {
    const c = clean(children());
    return c ? '**' + c + '**' : '';
  }
  if (t === 'em' || t === 'i') {
    const c = clean(children());
    return c ? '*' + c + '*' : '';
  }
  if (t === 'summary') {
    const c = clean(children());
    return c ? '\n\n## ' + c + '\n\n' : '';
  }
  if (t === 'blockquote') {
    return '\n\n' + tidy(children()).split('\n').map((l) => (l ? '> ' + l : '>')).join('\n') + '\n\n';
  }
  if (t === 'ul' || t === 'ol') {
    let i = Number(a.start || 1);
    const rawItems = (n.childNodes || []).filter((c) => c.tagName === 'li').map((li) => {
      const marker = t === 'ol' ? (i++) + '. ' : '- ';
      return { marker, content: tidy((li.childNodes || []).map((x) => render(x, base)).join('')) };
    }).filter((x) => x.content);
    const items = rawItems.map(({ marker, content }) => {
      const parts = content.split('\n').map((l) => l.trim()).filter(Boolean);
      const complex = parts.length > 2 || parts.some((l) => /^(?:- |\d+\. |#{1,6} )/.test(l));
      const out = complex
        ? parts.map((l, idx) => (idx ? ' '.repeat(marker.length) : '') + l.replace(/^(#{1,6}) (.+)$/, '**$2**')).join('\n')
        : parts.join(' — ');
      return marker + out;
    });
    const multiline = items.some((x) => x.includes('\n'));
    return '\n\n' + items.join(multiline ? '\n\n' : '\n') + '\n\n';
  }
  if (t === 'table') {
    const rows = [];
    const collect = (x) => {
      if (x.tagName === 'tr') rows.push((x.childNodes || []).filter((c) => c.tagName === 'td' || c.tagName === 'th').map((c) => clean(render(c, base)).replace(/\|/g, '\\|')));
      else for (const c of x.childNodes || []) collect(c);
    };
    collect(n);
    if (!rows.length) return '';
    const width = Math.max(...rows.map((r) => r.length));
    const line = (r) => '| ' + Array.from({ length: width }, (_, i) => r[i] || '').join(' | ') + ' |';
    return '\n\n' + [line(rows[0]), line(Array(width).fill('---')), ...rows.slice(1).map(line)].join('\n') + '\n\n';
  }
  if (blocks.has(t)) return '\n\n' + children() + '\n\n';
  if (t === 'span' && (classes(n).includes('episode-nav-label') || classes(n).includes('resource-host'))) return children() + ' ';
  return children();
}

const index = [];
let count = 0;
for (const file of walk(dist).filter((f) => f.endsWith('.html')).sort()) {
  const rel = path.relative(dist, file).split(path.sep).join('/');
  const isIndex = rel === 'index.html' || rel.endsWith('/index.html');
  const pagePath = isIndex ? '/' + rel.slice(0, -'index.html'.length) : '/' + rel;
  const mdRel = rel.slice(0, -'.html'.length) + '.md';
  const base = SITE + pagePath;
  const doc = parse(fs.readFileSync(file, 'utf8'));
  const main = find(doc, 'main');
  if (!main) throw new Error('No <main> element in ' + rel);

  let description = '';
  const meta = (n) => {
    if (n.tagName === 'meta' && attrs(n).name === 'description') description = attrs(n).content || '';
    for (const c of n.childNodes || []) meta(c);
  };
  meta(doc);

  let body = tidy(render(main, base));
  const h1 = find(main, 'h1');
  const titleNode = find(doc, 'title');
  const textOf = (n) => {
    if (!n || ignored(n)) return '';
    if (n.nodeName === '#text') return n.value;
    return (n.childNodes || []).map(textOf).join('');
  };
  const title = clean(textOf(h1 || titleNode));
  // Start every document with its main title, even when the HTML shows metadata first.
  const heading = '# ' + escapeText(title);
  const existing = body.split('\n\n').find((part) => /^# /.test(part));
  if (existing) {
    const at = body.indexOf(existing);
    body = tidy(body.slice(0, at) + body.slice(at + existing.length));
  }
  body = (existing || heading) + '\n\n[Original page](' + linkUrl(base) + ')\n\n' + body;

  fs.writeFileSync(path.join(dist, mdRel), body + '\n');
  count++;

  if (rel !== '404.html') {
    let readable = clean(body
      .replace(/\[Original page\]\([^)]*\)/, '')
      .replace(/\[([^\]]*)\]\(https?:[^)]*\)/g, '$1')
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/^-\s+/gm, '')
      .replace(/\\([\\*[\]])/g, '$1')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
    // Keep the search index small enough for the free Workers CPU limit.
    const limit = rel === 'index.html' || rel === 'episodes/index.html' || rel === 'resource-map/index.html'
      ? 1500 : rel === 'resources/index.html' ? 12000 : 5000;
    if (readable.length > limit) {
      const cut = readable.lastIndexOf(' ', limit);
      readable = readable.slice(0, cut > 0 ? cut : limit);
    }
    index.push({ title, url: base, description, text: readable });
  }
}
fs.writeFileSync(path.join(dist, 'search-index.json'), JSON.stringify(index) + '\n');
console.log('Generated ' + count + ' Markdown pages and a search index with ' + index.length + ' entries.');

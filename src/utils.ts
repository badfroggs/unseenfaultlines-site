export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

export function youtubeWatchUrl(videoId: string, start?: number): string {
  const base = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  if (start && start > 0) return `${base}&t=${Math.floor(start)}s`;
  return base;
}

export function youtubeEmbedUrl(videoId: string, start?: number): string {
  const base = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}`;
  const params = new URLSearchParams({ rel: '0', modestbranding: '1' });
  if (start && start > 0) {
    params.set('start', String(Math.floor(start)));
    params.set('autoplay', '1');
  }
  return `${base}?${params.toString()}`;
}

export interface ParsedSource {
  label: string;
  url: string | null;
  host: string | null;
  suffix: string;
}

/**
 * Parse a source line. Supports:
 *  - "- Title (date): https://url"
 *  - "Title: https://url"
 *  - "https://url" (bare)
 *  - plain text with an embedded URL
 */
export function parseSource(line: string): ParsedSource {
  let text = line.trim();
  // Strip leading markdown list marker
  text = text.replace(/^[-*]\s+/, '');

  const urlMatch = text.match(/https?:\/\/[^\s)]+/);
  if (!urlMatch) {
    return { label: text, url: null, host: null, suffix: '' };
  }

  const url = urlMatch[0].replace(/[.,;]+$/, '');
  let host: string | null = null;
  try {
    host = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    host = null;
  }

  const before = text.slice(0, urlMatch.index).trim();
  const after = text.slice((urlMatch.index || 0) + urlMatch[0].length).trim();

  // Label is the text before the URL, trimmed of trailing colon/space.
  let label = before.replace(/[:\s]+$/, '').trim();
  if (!label) {
    // Bare URL: use the host as a readable label fallback.
    label = host || url;
  }

  return { label, url, host, suffix: after };
}

export function absoluteUrl(path: string, site: string): string {
  const base = site.replace(/\/$/, '');
  const p = path.startsWith('/') ? path : `/${path}`;
  return `${base}${p}`;
}

/**
 * Tidy a raw sources list from uf_site: drops hashtag lines, and when a line is only a URL,
 * uses the closest preceding text-only line as its label.
 */
export function normalizeSources(lines: string[]): string[] {
  const out: string[] = [];
  let pending = '';
  for (const raw of lines) {
    const line = raw.trim().replace(/^[-*]\s+/, '');
    if (!line || line.startsWith('#')) continue;
    const hasUrl = /https?:\/\//.test(line);
    if (!hasUrl) {
      if (pending) out.push(pending);
      pending = line;
      continue;
    }
    if (/^https?:\/\/\S+$/.test(line) && pending) {
      out.push(pending.replace(/[:\s]+$/, '') + ': ' + line);
      pending = '';
    } else {
      if (pending) out.push(pending);
      pending = '';
      out.push(line);
    }
  }
  if (pending) out.push(pending);
  return out;
}

export function shortLabel(label: string, max = 110): string {
  let t = label.replace(/\s+/g, ' ').trim();
  if (t.length > max) {
    const cut = t.slice(0, max);
    const dot = cut.lastIndexOf('. ');
    t = (dot > 40 ? cut.slice(0, dot) : cut.replace(/\s+\S*$/, '')) + '\u2026';
  }
  return t;
}

import { getPublicEpisodes, shortsFor, episodeLabel, shortCode } from './episodes';
import { socialLinks } from '../data/social';

const SITE = 'https://unseenfaultlines.com';

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Markdown link text must not contain square brackets. */
const linkText = (s: string) => clean(s).replace(/\[/g, '(').replace(/\]/g, ')');

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '');

const SUMMARY =
  'Unseen Faultlines is a faceless documentary YouTube channel that reads the public record on the systems Americans depend on: the power grid, levees, dams, insurance, and the quiet decisions that hold them together. Every claim is sourced and every source is linked. Every episode is free to watch.';

async function load() {
  const newestFirst = await getPublicEpisodes();
  const oldestFirst = [...newestFirst].reverse();
  return { newestFirst, oldestFirst };
}

function header(): string[] {
  return [
    '# Unseen Faultlines',
    '',
    `> ${SUMMARY}`,
    '',
    'This site, https://unseenfaultlines.com, is the home of the channel. It lists every public episode with its summary, chapter list and the primary sources cited in the video, plus a Resources page of those sources and a Resource Map.',
    '',
  ];
}

function pages(): string[] {
  return [
    '## Pages',
    '',
    `- [Home](${SITE}/): featured episode, latest episodes and about the project`,
    `- [All episodes](${SITE}/episodes/): every public episode, newest first`,
    `- [Resources](${SITE}/resources/): the primary sources cited across the episodes`,
    `- [Resource Map](${SITE}/resource-map/): a map view of the sources and places covered`,
    `- [Sitemap](${SITE}/sitemap.xml): machine-readable list of every page`,
    `- [Full episode guide for AI agents](${SITE}/llms-full.txt): summaries, chapters and sources for every episode`,
    '',
  ];
}

function channels(): string[] {
  return [
    '## Watch and follow',
    '',
    ...socialLinks.map((s) => `- [${s.name}](${s.href})`),
    '',
    '## Contact',
    '',
    'Viewers can reach the channel through its public YouTube channel and social profiles listed above.',
    '',
  ];
}

export async function buildLlmsTxt(): Promise<string> {
  const { oldestFirst } = await load();
  const lines = [...header(), ...pages(), '## Episodes (in release order)', ''];
  for (const ep of oldestFirst) {
    const d = ep.data;
    const date = day(d.published_at);
    lines.push(
      `- [${episodeLabel(ep.num)}: ${linkText(d.title)}](${SITE}/episodes/${d.slug}/)` +
        (date ? ` (published ${date})` : '') +
        (d.summary[0] ? `: ${clean(d.summary[0])}` : ''),
    );
  }
  lines.push('', ...channels());
  return lines.join('\n');
}

export async function buildLlmsFullTxt(): Promise<string> {
  const { oldestFirst } = await load();
  const lines = [...header(), ...pages()];
  lines.push('## Episodes (in release order)', '');
  for (const ep of oldestFirst) {
    const d = ep.data;
    const date = day(d.published_at);
    lines.push(`### ${episodeLabel(ep.num)}: ${clean(d.title)}`, '');
    lines.push(`- Page: ${SITE}/episodes/${d.slug}/`);
    lines.push(`- YouTube: https://www.youtube.com/watch?v=${d.video_id}`);
    if (date) lines.push(`- Published: ${date}`);
    lines.push('');
    for (const p of d.summary) lines.push(clean(p), '');
    if (d.chapters.length) {
      lines.push('Chapters:', '');
      for (const ch of d.chapters) lines.push(`- ${ch.label} ${clean(ch.title)}`);
      lines.push('');
    }
    if (d.sources.length) {
      lines.push('Sources:', '');
      for (const s of d.sources) lines.push(`- ${clean(s).replace(/^-\s*/, '')}`);
      lines.push('');
    }
    const shorts = shortsFor(d.key);
    if (shorts.length) {
      lines.push('Shorts from this episode:', '');
      shorts.forEach((sh, i) => {
        lines.push(`- ${shortCode(ep.num, i)}: ${clean(sh.title)} (https://www.youtube.com/shorts/${sh.id})`);
      });
      lines.push('');
    }
  }
  lines.push(...channels());
  return lines.join('\n');
}

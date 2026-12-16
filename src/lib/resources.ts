import data from '../data/resources.json';
import { normalizeSources, parseSource, shortLabel } from '../utils';
import type { Episode } from './episodes';

// Built from the sources every public episode actually links. Nothing is listed unless an episode cites it.
export type Doc = { label: string; url: string };
export type Entry = { name: string; host: string; group: string; about: string; docs: Doc[]; episodes: Map<string, string> };
export type Group = { id: string; title: string; blurb: string; items: Entry[] };

export function buildResourceGroups(episodes: Episode[]) {
  const hostTable = data.hosts as Record<string, { name: string; group: string; about: string }>;
  const byName = new Map<string, Entry>();
  const unknown = new Map<string, Entry>();
  const skipLabels = new Set(['Report PDF', 'Accessible PDF']);
  for (const ep of episodes) {
    for (const line of normalizeSources(ep.data.sources)) {
      const s = parseSource(line);
      if (!s.url || !s.host) continue;
      if (s.url.includes('#:~:text')) continue;
      const info = hostTable[s.host];
      const key = info ? info.name : s.host;
      const bucket = info ? byName : unknown;
      if (!bucket.has(key)) {
        bucket.set(key, { name: key, host: s.host, group: info ? info.group : 'other', about: info ? info.about : '', docs: [], episodes: new Map() });
      }
      const entry = bucket.get(key)!;
      entry.episodes.set(ep.data.slug, ep.data.title);
      const label = s.label === s.host ? '' : shortLabel(s.label);
      if (label && !skipLabels.has(s.label) && !entry.docs.some((d) => d.url === s.url)) entry.docs.push({ label, url: s.url });
    }
  }
  const all = [...byName.values(), ...unknown.values()];
  const groups: Group[] = [...data.groups, { id: 'other', title: 'Other sources', blurb: 'Other sites our episodes link.' }]
    .map((g) => ({ ...g, items: all.filter((e) => e.group === g.id).sort((a, b) => b.episodes.size - a.episodes.size || a.name.localeCompare(b.name)) }))
    .filter((g) => g.items.length > 0);
  const totalDocs = all.reduce((n, e) => n + e.docs.length, 0);
  return { all, groups, totalDocs, intro: data.intro as string };
}

import { getCollection, type CollectionEntry } from 'astro:content';
import shortsData from '../data/shorts.json';

export type Episode = CollectionEntry<'episodes'>;
export interface Short { id: string; title: string; published_at: string | null }

const time = (e: Episode) => (e.data.published_at ? new Date(e.data.published_at).getTime() : 0);

/** Public episodes, newest first, each with its public episode number (E1 = oldest public release). */
export async function getPublicEpisodes(): Promise<(Episode & { num: number })[]> {
  const asc = (await getCollection('episodes'))
    .filter((e) => e.data.privacy === 'public')
    .sort((a, b) => time(a) - time(b) || a.data.slug.localeCompare(b.data.slug));
  return asc.map((e, i) => Object.assign(e, { num: i + 1 })).reverse();
}

export function episodeLabel(num: number): string {
  return 'E' + String(num).padStart(4, '0');
}

/** Short code, e.g. E0001-S01: the episode code plus the Short's 2-digit place in that episode's list. */
export function shortCode(epNum: number, index: number): string {
  return episodeLabel(epNum) + '-S' + String(index + 1).padStart(2, '0');
}

/** This episode's public YouTube Shorts (from src/data/shorts.json, written by scripts/sync-shorts.py). */
export function shortsFor(key: string): Short[] {
  // Show only the Short's own title, never the "E17 Project Azorian - Short 1 - " file-style prefix (Butch, Jan 1 2027).
  return ((shortsData as Record<string, Short[]>)[key] ?? []).map((s) => ({
    ...s,
    title: s.title.replace(/^E\d+\s.*?\s-\sShort\s\d+\s-\s/, ''),
  }));
}

export const isDevSite = import.meta.env.PUBLIC_DEV_SITE === '1';

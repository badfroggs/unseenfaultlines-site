import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const episodes = defineCollection({
  loader: glob({ pattern: '*.json', base: './src/content/episodes' }),
  schema: z.object({
    key: z.string(),
    video_id: z.string(),
    title: z.string(),
    slug: z.string(),
    privacy: z.enum(['public', 'private', 'unlisted']),
    publish_at: z.string().nullable().optional(),
    published_at: z.string().nullable().optional(),
    duration_sec: z.number(),
    duration_iso: z.string(),
    summary: z.array(z.string()),
    chapters: z.array(z.object({
      t: z.number(),
      label: z.string(),
      title: z.string(),
    })),
    sources: z.array(z.string()),
    transcript: z.array(z.string()),
  }),
});

export const collections = { episodes };
